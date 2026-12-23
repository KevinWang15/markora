import { Selection as ProseMirrorSelection } from "prosemirror-state";
import { Fragment, Slice, type Mark, type MarkType, type Node as ProseMirrorNode } from "prosemirror-model";
import {
  Decoration,
  DecorationSet,
  Plugin,
  PluginKey,
  TextSelection,
  defineMarkdownEditorExtension,
  type EditorState,
  type EditorView,
  type MarkdownEditorExtensionRuntime,
  type Transaction,
} from "../extension-api";
import type { MarkdownEditor } from "../editorApi";
import { MARKORA_VERSION } from "../extensionVersion";
import {
  getMarkdownEditorTransactionOrigin,
  setMarkdownEditorSilentViewTransaction,
  setMarkdownEditorTransactionOrigin,
} from "../transactionOrigin";
import {
  SUGGESTION_DELETE_MARK,
  SUGGESTION_INSERT_MARK,
  buildAcceptSuggestionsTransaction,
  buildRejectSuggestionsTransaction,
  collectSuggestionsFromDoc,
  getSuggestionMarkTypes,
  projectDocWithoutSuggestions,
} from "./docProjection";
import {
  createSuggestionsPanel,
  type SuggestionsPanelHandle,
  type SuggestionsPanelOptions,
} from "./panel";
import { createDefaultSuggestionPopoverRenderer } from "./popover";
import {
  createSuggestionId,
  normalizeSuggestionAuthor,
  sanitizeSuggestionColor,
  type SuggestEditOptions,
  type SuggestionAuthor,
  type SuggestionKind,
  type SuggestionMarkdownMode,
  type SuggestionMode,
  type SuggestionPopoverRect,
  type SuggestionRecord,
  type SuggestionSpan,
  type SuggestionsCommands,
  type SuggestionsExtensionOptions,
  type SuggestionsPopoverRenderer,
  type SuggestionsState,
  type SuggestionsStateSnapshot,
} from "./types";

export {
  SUGGESTION_DELETE_MARK,
  SUGGESTION_INSERT_MARK,
  collectSuggestionsFromDoc,
  createSuggestionId,
  createSuggestionsPanel,
  projectDocWithoutSuggestions,
  sanitizeSuggestionColor,
  type SuggestEditOptions,
  type SuggestionAuthor,
  type SuggestionKind,
  type SuggestionMarkdownMode,
  type SuggestionMode,
  type SuggestionPopoverRect,
  type SuggestionRecord,
  type SuggestionSpan,
  type SuggestionsCommands,
  type SuggestionsExtensionOptions,
  type SuggestionsPanelHandle,
  type SuggestionsPanelOptions,
  type SuggestionsPopoverRenderer,
  type SuggestionsState,
  type SuggestionsStateSnapshot,
};

export type SuggestionsExtension = ReturnType<typeof createSuggestionsExtension>;

type SuggestionsMetaAction =
  | Readonly<{ type: "set-mode"; mode: SuggestionMode }>
  | Readonly<{ type: "set-active"; id: string | null }>
  | Readonly<{ type: "set-hovered"; id: string | null }>
  | Readonly<{ type: "tracked-edit" }>
  | Readonly<{ type: "decision" }>;

type SuggestionsPluginState = Readonly<{
  mode: SuggestionMode;
  suggestions: readonly SuggestionRecord[];
  activeSuggestionId: string | null;
  hoveredSuggestionId: string | null;
  decorations: DecorationSet;
}>;

const suggestionsPluginKey = new PluginKey<SuggestionsPluginState>("markora-suggestions");

function sameAuthor(mark: Mark, author: SuggestionAuthor): boolean {
  const mId = typeof mark.attrs.authorId === "string" ? mark.attrs.authorId.trim() : "";
  if (author.id && mId) return author.id === mId;
  const mName = typeof mark.attrs.authorName === "string" ? mark.attrs.authorName.trim() : "";
  return mName.toLowerCase() === author.name.trim().toLowerCase();
}

function createMarkAttrs(id: string, author: SuggestionAuthor, createdAt: number) {
  return {
    id,
    authorId: author.id ?? null,
    authorName: author.name,
    authorColor: sanitizeSuggestionColor(author.color),
    createdAt,
  };
}

function findAdjacentMarkMeta(
  doc: ProseMirrorNode,
  pos: number,
  markType: MarkType | null,
  author: SuggestionAuthor,
  side: "before" | "after",
): Readonly<{ id: string; createdAt: number }> | null {
  if (!markType) return null;
  const $pos = doc.resolve(Math.max(0, Math.min(doc.content.size, pos)));
  const node = side === "before" ? $pos.nodeBefore : $pos.nodeAfter;
  if (!node || !node.isInline) return null;
  const mark = markType.isInSet(node.marks);
  if (!mark || !sameAuthor(mark, author)) return null;
  const id = typeof mark.attrs.id === "string" && mark.attrs.id.trim() ? mark.attrs.id.trim() : null;
  if (!id) return null;
  const rawCreated = Number(mark.attrs.createdAt);
  return {
    id,
    createdAt: Number.isFinite(rawCreated) && rawCreated > 0 ? rawCreated : Date.now(),
  };
}

function buildHighlightDecorations(
  doc: ProseMirrorNode,
  suggestions: readonly SuggestionRecord[],
  activeId: string | null,
  hoveredId: string | null,
): DecorationSet {
  if (!activeId && !hoveredId) return DecorationSet.empty;
  const decos: Decoration[] = [];
  for (const s of suggestions) {
    const isActive = s.id === activeId;
    const isHovered = s.id === hoveredId;
    if (!isActive && !isHovered) continue;
    const cls = [
      isActive ? "mdw-suggestion--active" : "",
      isHovered ? "mdw-suggestion--hovered" : "",
    ].filter(Boolean).join(" ");
    for (const span of s.spans) {
      if (span.to > span.from && span.to <= doc.content.size) {
        decos.push(Decoration.inline(span.from, span.to, { class: cls }));
      }
    }
  }
  return decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

function sameSuggestionsList(
  a: readonly SuggestionRecord[],
  b: readonly SuggestionRecord[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.id !== y.id
      || x.kind !== y.kind
      || x.from !== y.from
      || x.to !== y.to
      || x.insertedText !== y.insertedText
      || x.deletedText !== y.deletedText
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Apply a tracked deletion across `[from, to]`:
 * - Any inline span already carrying `suggestion_insert` by the same author is
 *   directly removed (editing your own unaccepted suggestion).
 * - Original text spans receive `suggestion_delete` with `suggestionId`.
 * - Existing `suggestion_delete` spans are preserved untouched.
 *
 * Returns the mapped position at the start and end of the affected range in `tr.doc`.
 */
function applyTrackedRangeDeletion(
  tr: Transaction,
  doc: ProseMirrorNode,
  from: number,
  to: number,
  insertMark: MarkType,
  deleteMark: MarkType,
  author: SuggestionAuthor,
  suggestionId: string,
  createdAt: number,
): Readonly<{ startPos: number; endPos: number; mutated: boolean }> {
  type Segment = { from: number; to: number; action: "hard-delete" | "mark-delete" | "skip" };
  const segments: Segment[] = [];

  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true;
    const segFrom = Math.max(from, pos);
    const segTo = Math.min(to, pos + node.nodeSize);
    if (segTo <= segFrom) return false;

    const existingIns = insertMark.isInSet(node.marks);
    const existingDel = deleteMark.isInSet(node.marks);

    if (existingIns && sameAuthor(existingIns, author)) {
      segments.push({ from: segFrom, to: segTo, action: "hard-delete" });
    } else if (existingIns || existingDel) {
      // Never convert a foreign author's unaccepted insertion into a `suggestion_delete`
      // (doing so would silently commit unaccepted text into canonical Markdown!).
      segments.push({ from: segFrom, to: segTo, action: "skip" });
    } else {
      segments.push({ from: segFrom, to: segTo, action: "mark-delete" });
    }
    return false;
  });

  if (segments.length === 0) {
    return { startPos: from, endPos: to, mutated: false };
  }

  const delMark = deleteMark.create(createMarkAttrs(suggestionId, author, createdAt));
  let mutated = false;

  // Walk in reverse order so hard deletes never shift earlier offsets.
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i]!;
    if (seg.action === "hard-delete") {
      tr.delete(seg.from, seg.to);
      mutated = true;
    } else if (seg.action === "mark-delete") {
      tr.addMark(seg.from, seg.to, delMark);
      mutated = true;
    }
  }

  const mappedStart = tr.mapping.map(from, -1);
  const mappedEnd = tr.mapping.map(to, 1);
  return { startPos: mappedStart, endPos: mappedEnd, mutated };
}

type PendingCompositionSnapshot = {
  baseDoc: ProseMirrorNode;
  baseFrom: number;
  baseTo: number;
  liveFrom: number;
  liveTo: number;
  hadDocChange: boolean;
  ended: boolean;
  endedData: string | null;
  finalizeTimer: ReturnType<typeof setTimeout> | null;
};

/**
 * Transform an overwritten pre-composition `Slice` so original inline nodes
 * receive `suggestion_delete`, same-author unaccepted insertions are dropped,
 * and foreign insertions or existing deletions are preserved untouched.
 */
function transformSliceForTrackedDeletion(
  slice: Slice,
  insertMark: MarkType,
  deleteMark: MarkType,
  author: SuggestionAuthor,
  suggestionId: string,
  createdAt: number,
): Readonly<{ slice: Slice; hasContent: boolean }> {
  const delMark = deleteMark.create(createMarkAttrs(suggestionId, author, createdAt));
  let hasContent = false;

  const transformFragment = (fragment: Fragment): Fragment => {
    const out: ProseMirrorNode[] = [];
    for (let i = 0; i < fragment.childCount; i += 1) {
      const child = fragment.child(i);
      if (child.isInline) {
        const existingIns = insertMark.isInSet(child.marks);
        const existingDel = deleteMark.isInSet(child.marks);
        if (existingIns && sameAuthor(existingIns, author)) {
          continue;
        }
        hasContent = true;
        if (existingIns || existingDel) {
          out.push(child);
        } else {
          out.push(child.mark(delMark.addToSet(child.marks)));
        }
        continue;
      }
      if (child.childCount > 0) {
        out.push(child.copy(transformFragment(child.content)));
      } else {
        out.push(child);
      }
    }
    return Fragment.fromArray(out);
  };

  const nextContent = transformFragment(slice.content);
  return {
    slice: new Slice(nextContent, slice.openStart, slice.openEnd),
    hasContent,
  };
}

function resolveLiveSelectionRange(view: EditorView): Readonly<{ from: number; to: number }> {
  const stateSel = view.state.selection;
  if (!view.hasFocus()) {
    return { from: stateSel.from, to: stateSel.to };
  }
  const root = view.dom.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
  const domSel = typeof root.getSelection === "function"
    ? root.getSelection()
    : view.dom.ownerDocument.getSelection();
  if (
    !domSel
    || domSel.rangeCount === 0
    || !domSel.anchorNode
    || !domSel.focusNode
    || !view.dom.contains(domSel.anchorNode)
    || !view.dom.contains(domSel.focusNode)
  ) {
    return { from: stateSel.from, to: stateSel.to };
  }
  try {
    const a = view.posAtDOM(domSel.anchorNode, domSel.anchorOffset);
    const b = view.posAtDOM(domSel.focusNode, domSel.focusOffset);
    const max = view.state.doc.content.size;
    return {
      from: Math.max(0, Math.min(max, Math.min(a, b))),
      to: Math.max(0, Math.min(max, Math.max(a, b))),
    };
  } catch {
    return { from: stateSel.from, to: stateSel.to };
  }
}

function isInsideCodeBlock(state: EditorState, pos: number): boolean {
  const $pos = state.doc.resolve(Math.max(0, Math.min(state.doc.content.size, pos)));
  return Boolean($pos.parent.type.spec.code);
}

function isValidInlineInsertPos(doc: ProseMirrorNode, pos: number, insertMark: MarkType): boolean {
  if (pos < 0 || pos > doc.content.size) return false;
  const $pos = doc.resolve(pos);
  return (
    $pos.parent.inlineContent
    && !$pos.parent.type.spec.code
    && $pos.parent.type.allowsMarkType(insertMark)
  );
}

/**
 * Resolve a schema-valid inline insertion position (preventing RangeErrors on
 * `AllSelection`, block `NodeSelection`, `CellSelection`, or selections ending
 * inside a `code_block`).
 */
function resolveInlineInsertPos(
  doc: ProseMirrorNode,
  preferredPos: number,
  insertMark: MarkType,
  searchFrom?: number,
  searchTo?: number,
): number | null {
  const clamped = Math.max(0, Math.min(doc.content.size, preferredPos));
  if (isValidInlineInsertPos(doc, clamped, insertMark)) {
    return clamped;
  }

  // Search backward/inside `[searchFrom, searchTo]` for the last valid inline textblock.
  const from = Math.max(0, Math.min(doc.content.size, searchFrom ?? 0));
  const to = Math.max(from, Math.min(doc.content.size, searchTo ?? doc.content.size));
  let candidate: number | null = null;
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock && node.inlineContent && !node.type.spec.code && node.type.allowsMarkType(insertMark)) {
      const contentStart = pos + 1;
      const contentEnd = pos + node.nodeSize - 1;
      candidate = Math.max(contentStart, Math.min(contentEnd, clamped));
      return false;
    }
    return true;
  });
  return candidate;
}

function stepBackwardWordOrLine(doc: ProseMirrorNode, pos: number, wholeLine: boolean): number | null {
  const $pos = doc.resolve(pos);
  if ($pos.parentOffset <= 0) return null;
  const blockStart = pos - $pos.parentOffset;
  if (wholeLine) return blockStart;
  const before = $pos.parent.textBetween(0, $pos.parentOffset, "\n", "\ufffc");
  let idx = before.length;
  while (idx > 0 && /\s/.test(before[idx - 1]!)) idx -= 1;
  while (idx > 0 && !/\s/.test(before[idx - 1]!)) idx -= 1;
  const delta = before.length - idx;
  return delta > 0 ? Math.max(blockStart, pos - delta) : stepBackwardChar(doc, pos);
}

function stepForwardWord(doc: ProseMirrorNode, pos: number): number | null {
  const $pos = doc.resolve(pos);
  if ($pos.parentOffset >= $pos.parent.content.size) return null;
  const blockEnd = pos + ($pos.parent.content.size - $pos.parentOffset);
  const after = $pos.parent.textBetween($pos.parentOffset, $pos.parent.content.size, "\n", "\ufffc");
  let idx = 0;
  while (idx < after.length && /\s/.test(after[idx]!)) idx += 1;
  while (idx < after.length && !/\s/.test(after[idx]!)) idx += 1;
  return idx > 0 ? Math.min(blockEnd, pos + idx) : stepForwardChar(doc, pos);
}

function stepBackwardChar(doc: ProseMirrorNode, pos: number): number | null {
  const $pos = doc.resolve(pos);
  if ($pos.parentOffset <= 0) return null;
  const nodeBefore = $pos.nodeBefore;
  if (!nodeBefore) return null;
  if (!nodeBefore.isText || !nodeBefore.text) {
    return pos - nodeBefore.nodeSize;
  }
  const text = nodeBefore.text;
  const lastCode = text.charCodeAt(text.length - 1);
  // Keep UTF-16 surrogate pairs intact (emoji / astral code points).
  if (text.length >= 2 && lastCode >= 0xdc00 && lastCode <= 0xdfff) {
    const prevCode = text.charCodeAt(text.length - 2);
    if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
      return pos - 2;
    }
  }
  return pos - 1;
}

function stepForwardChar(doc: ProseMirrorNode, pos: number): number | null {
  const $pos = doc.resolve(pos);
  if ($pos.parentOffset >= $pos.parent.content.size) return null;
  const nodeAfter = $pos.nodeAfter;
  if (!nodeAfter) return null;
  if (!nodeAfter.isText || !nodeAfter.text) {
    return pos + nodeAfter.nodeSize;
  }
  const text = nodeAfter.text;
  const firstCode = text.charCodeAt(0);
  if (text.length >= 2 && firstCode >= 0xd800 && firstCode <= 0xdbff) {
    const nextCode = text.charCodeAt(1);
    if (nextCode >= 0xdc00 && nextCode <= 0xdfff) {
      return pos + 2;
    }
  }
  return pos + 1;
}

/**
 * Create the opt-in Google Docs–style Inline Suggestions / Tracked Changes
 * extension (`markora/suggestions`).
 *
 * Uses native ProseMirror `suggestion_insert` and `suggestion_delete` marks so
 * Undo/Redo and Yjs CRDT collaboration work natively, while projecting them
 * cleanly via `markdown.serializer.transformDoc` so `editor.getMarkdown()`
 * stays clean canonical Markdown until changes are accepted.
 */
export function createSuggestionsExtension(options: SuggestionsExtensionOptions = {}) {
  if (!options || typeof options !== "object") {
    throw new TypeError("Suggestions extension options must be an object.");
  }

  const initialMode: SuggestionMode = options.initialMode === "suggesting" ? "suggesting" : "editing";
  const markdownMode: SuggestionMarkdownMode = options.markdownMode === "accepted" ? "accepted" : "original";

  const resolveCurrentUser = (): SuggestionAuthor => {
    if (typeof options.currentUser === "function") {
      return normalizeSuggestionAuthor(options.currentUser(), { name: "Reviewer" });
    }
    return normalizeSuggestionAuthor(options.currentUser, { name: "Reviewer" });
  };

  return defineMarkdownEditorExtension({
    name: "markora-suggestions",
    version: MARKORA_VERSION,
    compatibility: { extensionApi: "^1.5.0", markora: "^0.1.0" },
    schema: {
      marks: [
        {
          name: SUGGESTION_INSERT_MARK,
          spec: {
            inclusive: false,
            excludes: SUGGESTION_DELETE_MARK,
            attrs: {
              id: { default: "" },
              authorId: { default: null },
              authorName: { default: "Reviewer" },
              authorColor: { default: null },
              createdAt: { default: 0 },
            },
            parseDOM: [
              {
                tag: "ins[data-mdw-suggestion-id]",
                priority: 60,
                getAttrs(dom) {
                  const el = dom as HTMLElement;
                  const id = (el.dataset.mdwSuggestionId ?? "").trim();
                  if (!id) return false;
                  return {
                    id,
                    authorId: el.dataset.mdwSuggestionAuthorId || null,
                    authorName: el.dataset.mdwSuggestionAuthor || "Reviewer",
                    authorColor: sanitizeSuggestionColor(el.dataset.mdwSuggestionColor),
                    createdAt: Number(el.dataset.mdwSuggestionCreated) || 0,
                  };
                },
              },
            ],
            toDOM(mark) {
              const color = sanitizeSuggestionColor(mark.attrs.authorColor);
              const attrs: Record<string, string> = {
                class: "mdw-suggestion mdw-suggestion--insert",
                "data-mdw-suggestion-id": String(mark.attrs.id || ""),
                "data-mdw-suggestion-kind": "insert",
                "data-mdw-suggestion-author": String(mark.attrs.authorName || "Reviewer"),
                "data-mdw-suggestion-created": String(mark.attrs.createdAt || 0),
                title: `Suggested insertion by ${String(mark.attrs.authorName || "Reviewer")}`,
              };
              if (mark.attrs.authorId) {
                attrs["data-mdw-suggestion-author-id"] = String(mark.attrs.authorId);
              }
              if (color) {
                attrs["data-mdw-suggestion-color"] = color;
              }
              return ["ins", attrs, 0];
            },
          },
        },
        {
          name: SUGGESTION_DELETE_MARK,
          spec: {
            inclusive: false,
            excludes: SUGGESTION_INSERT_MARK,
            attrs: {
              id: { default: "" },
              authorId: { default: null },
              authorName: { default: "Reviewer" },
              authorColor: { default: null },
              createdAt: { default: 0 },
            },
            parseDOM: [
              {
                tag: "del[data-mdw-suggestion-id]",
                priority: 60,
                getAttrs(dom) {
                  const el = dom as HTMLElement;
                  const id = (el.dataset.mdwSuggestionId ?? "").trim();
                  if (!id) return false;
                  return {
                    id,
                    authorId: el.dataset.mdwSuggestionAuthorId || null,
                    authorName: el.dataset.mdwSuggestionAuthor || "Reviewer",
                    authorColor: sanitizeSuggestionColor(el.dataset.mdwSuggestionColor),
                    createdAt: Number(el.dataset.mdwSuggestionCreated) || 0,
                  };
                },
              },
            ],
            toDOM(mark) {
              const color = sanitizeSuggestionColor(mark.attrs.authorColor);
              const attrs: Record<string, string> = {
                class: "mdw-suggestion mdw-suggestion--delete",
                "data-mdw-suggestion-id": String(mark.attrs.id || ""),
                "data-mdw-suggestion-kind": "delete",
                "data-mdw-suggestion-author": String(mark.attrs.authorName || "Reviewer"),
                "data-mdw-suggestion-created": String(mark.attrs.createdAt || 0),
                title: `Suggested deletion by ${String(mark.attrs.authorName || "Reviewer")}`,
              };
              if (mark.attrs.authorId) {
                attrs["data-mdw-suggestion-author-id"] = String(mark.attrs.authorId);
              }
              if (color) {
                attrs["data-mdw-suggestion-color"] = color;
              }
              return ["del", attrs, 0];
            },
          },
        },
      ],
    },
    markdown: {
      serializer: {
        marks: {
          [SUGGESTION_INSERT_MARK]: { open: "", close: "", mixable: true },
          [SUGGESTION_DELETE_MARK]: { open: "", close: "", mixable: true },
        },
        transformDoc(doc) {
          return projectDocWithoutSuggestions(doc, markdownMode);
        },
      },
    },
    createRuntime({ codec, getState, schema }) {
      let attachedView: EditorView | null = null;
      let attachedEditor: MarkdownEditor | null = null;
      let latestMode: SuggestionMode = initialMode;
      let pendingComposition: PendingCompositionSnapshot | null = null;
      let popoverCleanup: (() => void) | null = null;

      const clearPendingComposition = () => {
        if (pendingComposition?.finalizeTimer) {
          clearTimeout(pendingComposition.finalizeTimer);
        }
        pendingComposition = null;
      };

      /**
       * Reconcile a finished CJK/IME composition strictly AFTER `compositionend`
       * has settled (`view.composing === false`), preserving the OS IME session
       * completely undisturbed during composition while restoring any overwritten
       * original text as `<del>` paired with the committed `<ins>`.
       */
      const finalizeComposition = (view: EditorView) => {
        const snap = pendingComposition;
        if (!snap) return;
        clearPendingComposition();

        if (view.isDestroyed || !view.editable) return;
        const ps = getPluginState(view.state);
        if (ps.mode !== "suggesting") return;
        if (!snap.hadDocChange) return;

        const { insertMark, deleteMark } = getSuggestionMarkTypes(schema);
        if (!insertMark || !deleteMark) return;

        const docSize = view.state.doc.content.size;
        const liveFrom = Math.max(0, Math.min(docSize, snap.liveFrom));
        const liveTo = Math.max(liveFrom, Math.min(docSize, snap.liveTo));
        const hadOriginalSelection = snap.baseTo > snap.baseFrom;

        // Handle Esc-canceled composition over a selection without turning
        // canceled text into a spurious deletion/replacement.
        if (snap.endedData === "") {
          if (hadOriginalSelection && liveTo === liveFrom) {
            const origSlice = snap.baseDoc.slice(snap.baseFrom, snap.baseTo);
            const restoreTr = view.state.tr.replace(liveFrom, liveFrom, origSlice);
            restoreTr.setMeta(suggestionsPluginKey, { type: "tracked-edit" } satisfies SuggestionsMetaAction);
            view.dispatch(restoreTr);
            syncNotifications(getPluginState(view.state));
            return;
          }
          if (
            hadOriginalSelection
            && liveTo > liveFrom
            && view.state.doc.textBetween(liveFrom, liveTo, "\n")
              === snap.baseDoc.textBetween(snap.baseFrom, snap.baseTo, "\n")
          ) {
            return;
          }
        }

        if (liveTo <= liveFrom && !hadOriginalSelection) {
          return;
        }

        const author = resolveCurrentUser();
        const adjacent = !hadOriginalSelection
          ? (
              findAdjacentMarkMeta(view.state.doc, liveFrom, insertMark, author, "before")
              ?? findAdjacentMarkMeta(view.state.doc, liveFrom, deleteMark, author, "before")
              ?? findAdjacentMarkMeta(view.state.doc, liveTo, deleteMark, author, "after")
            )
          : null;
        const suggestionId = adjacent?.id ?? createSuggestionId();
        const createdAt = adjacent?.createdAt ?? Date.now();
        const insMark = insertMark.create(createMarkAttrs(suggestionId, author, createdAt));

        const tr = view.state.tr;
        let mutated = false;

        // 1. Mark newly committed IME inline content with `suggestion_insert`,
        //    replacing any inherited `suggestion_delete` or foreign `suggestion_insert`
        //    so newly typed text inside an existing `<del>` never leaks into original Markdown.
        if (liveTo > liveFrom) {
          view.state.doc.nodesBetween(liveFrom, liveTo, (node, pos) => {
            if (!node.isInline) return true;
            const sFrom = Math.max(liveFrom, pos);
            const sTo = Math.min(liveTo, pos + node.nodeSize);
            if (sTo <= sFrom || !isValidInlineInsertPos(view.state.doc, sFrom, insertMark)) return false;
            const existingIns = insertMark.isInSet(node.marks);
            const existingDel = deleteMark.isInSet(node.marks);
            if (existingIns && sameAuthor(existingIns, author) && !hadOriginalSelection) {
              return false;
            }
            if (existingDel) {
              tr.removeMark(sFrom, sTo, deleteMark);
            }
            if (existingIns) {
              tr.removeMark(sFrom, sTo, insertMark);
            }
            tr.addMark(sFrom, sTo, insMark);
            mutated = true;
            return false;
          });
        }

        // 2. Re-insert overwritten original text immediately before the insertion
        //    wrapped in `suggestion_delete` under the same replacement `id`.
        if (hadOriginalSelection) {
          const origSlice = snap.baseDoc.slice(snap.baseFrom, snap.baseTo);
          const transformed = transformSliceForTrackedDeletion(
            origSlice,
            insertMark,
            deleteMark,
            author,
            suggestionId,
            createdAt,
          );
          if (transformed.hasContent) {
            tr.replace(liveFrom, liveFrom, transformed.slice);
            mutated = true;
          }
        }

        if (!mutated) return;

        const caretAfter = Math.max(0, Math.min(tr.doc.content.size, tr.mapping.map(liveTo, 1)));
        tr.setSelection(ProseMirrorSelection.near(tr.doc.resolve(caretAfter), 1));
        tr.setMeta(suggestionsPluginKey, { type: "tracked-edit" } satisfies SuggestionsMetaAction);
        view.dispatch(tr.scrollIntoView());
        syncNotifications(getPluginState(view.state));
      };
      let lastNotifiedMode: SuggestionMode = initialMode;
      let lastNotifiedList: readonly SuggestionRecord[] = Object.freeze([]);
      let lastNotifiedActiveId: string | null = null;
      let lastNotifiedHoveredId: string | null = null;
      const subscribers = new Set<(snapshot: SuggestionsStateSnapshot) => void>();

      const popoverRenderer: SuggestionsPopoverRenderer | null =
        options.renderPopover
          ? options.renderPopover
          : options.popover === false
            ? null
            : createDefaultSuggestionPopoverRenderer({ portalRoot: options.portalRoot });

      const getPluginState = (editorState?: EditorState): SuggestionsPluginState => {
        const st = editorState ?? attachedView?.state ?? getState();
        return suggestionsPluginKey.getState(st) ?? Object.freeze({
          mode: initialMode,
          suggestions: collectSuggestionsFromDoc(st.doc),
          activeSuggestionId: null,
          hoveredSuggestionId: null,
          decorations: DecorationSet.empty,
        });
      };

      const buildSnapshot = (ps = getPluginState()): SuggestionsStateSnapshot =>
        Object.freeze({
          mode: ps.mode,
          suggestions: ps.suggestions,
          activeSuggestionId: ps.activeSuggestionId,
          hoveredSuggestionId: ps.hoveredSuggestionId,
        });

      const notifySubscribers = (ps: SuggestionsPluginState) => {
        if (subscribers.size === 0) return;
        const snapshot = buildSnapshot(ps);
        for (const listener of [...subscribers]) {
          try {
            listener(snapshot);
          } catch {
            // Isolate subscriber failures.
          }
        }
      };

      const measureSuggestionRect = (
        view: EditorView,
        suggestion: SuggestionRecord,
      ): SuggestionPopoverRect | null => {
        const el = Array.from(
          view.dom.querySelectorAll<HTMLElement>(".mdw-suggestion[data-mdw-suggestion-id]"),
        ).find((node) => node.dataset.mdwSuggestionId === suggestion.id);
        if (el) {
          const r = el.getBoundingClientRect();
          return Object.freeze({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        }
        try {
          const start = view.coordsAtPos(Math.min(view.state.doc.content.size, suggestion.from));
          const end = view.coordsAtPos(Math.min(view.state.doc.content.size, suggestion.to));
          return Object.freeze({
            left: Math.min(start.left, end.left),
            top: Math.min(start.top, end.top),
            right: Math.max(start.right, end.right),
            bottom: Math.max(start.bottom, end.bottom),
          });
        } catch {
          const box = view.dom.getBoundingClientRect();
          return Object.freeze({ left: box.left, top: box.top, right: box.right, bottom: box.bottom });
        }
      };

      const syncPopover = (ps: SuggestionsPluginState) => {
        if (!popoverRenderer || !attachedEditor || !attachedView || attachedView.isDestroyed) return;
        const active = ps.activeSuggestionId
          ? ps.suggestions.find((s) => s.id === ps.activeSuggestionId) ?? null
          : null;
        const rect = active ? measureSuggestionRect(attachedView, active) : null;
        const cleanup = popoverRenderer({
          suggestion: active,
          rect,
          editor: attachedEditor,
          editable: attachedView.editable,
          accept: (id) => commands.acceptSuggestion(id),
          reject: (id) => commands.rejectSuggestion(id),
          dismiss: () => {
            commands.setActiveSuggestion(null);
          },
        });
        if (typeof cleanup === "function") {
          popoverCleanup = cleanup;
        }
      };

      const syncNotifications = (ps: SuggestionsPluginState) => {
        const modeChanged = ps.mode !== lastNotifiedMode;
        const listChanged = !sameSuggestionsList(lastNotifiedList, ps.suggestions);
        const activeChanged = ps.activeSuggestionId !== lastNotifiedActiveId;
        const hoveredChanged = ps.hoveredSuggestionId !== lastNotifiedHoveredId;

        lastNotifiedMode = ps.mode;
        latestMode = ps.mode;
        lastNotifiedList = ps.suggestions;
        lastNotifiedActiveId = ps.activeSuggestionId;
        lastNotifiedHoveredId = ps.hoveredSuggestionId;

        if (modeChanged) {
          options.onModeChange?.(ps.mode);
        }
        if (listChanged) {
          options.onSuggestionsChange?.(ps.suggestions);
        }
        if (activeChanged || listChanged) {
          syncPopover(ps);
        }
        if (modeChanged || listChanged || activeChanged || hoveredChanged) {
          notifySubscribers(ps);
        }
      };

      const dispatchSilentMeta = (action: SuggestionsMetaAction): boolean => {
        const view = attachedView;
        if (!view || view.isDestroyed) return false;
        const tr = view.state.tr.setMeta(suggestionsPluginKey, action);
        tr.setMeta("addToHistory", false);
        setMarkdownEditorTransactionOrigin(tr, "extension:markora-suggestions");
        setMarkdownEditorSilentViewTransaction(tr);
        view.dispatch(tr);
        syncNotifications(getPluginState(view.state));
        return true;
      };

      const performTrackedTextInput = (
        view: EditorView,
        from: number,
        to: number,
        text: string,
        opts?: SuggestEditOptions,
      ): boolean => {
        if (!view.editable || !text) return false;
        const { insertMark, deleteMark } = getSuggestionMarkTypes(schema);
        if (!insertMark || !deleteMark) return false;

        const author = normalizeSuggestionAuthor(opts?.author, resolveCurrentUser());
        const tr = view.state.tr;

        const adjacent = !opts?.id?.trim() && from === to
          ? (
              findAdjacentMarkMeta(view.state.doc, from, insertMark, author, "before")
              ?? findAdjacentMarkMeta(view.state.doc, from, deleteMark, author, "before")
              ?? findAdjacentMarkMeta(view.state.doc, from, deleteMark, author, "after")
            )
          : null;
        const suggestionId = opts?.id?.trim() || adjacent?.id || createSuggestionId();
        const createdAt = opts?.createdAt ?? adjacent?.createdAt ?? Date.now();

        let preferredInsertPos = from;
        let searchFrom = from;
        let searchTo = to;
        if (to > from) {
          const delResult = applyTrackedRangeDeletion(
            tr,
            view.state.doc,
            from,
            to,
            insertMark,
            deleteMark,
            author,
            suggestionId,
            createdAt,
          );
          preferredInsertPos = delResult.endPos;
          searchFrom = delResult.startPos;
          searchTo = delResult.endPos;
        }

        const insertPos = resolveInlineInsertPos(tr.doc, preferredInsertPos, insertMark, searchFrom, searchTo);
        if (insertPos === null) {
          if (tr.docChanged) {
            tr.setSelection(ProseMirrorSelection.near(tr.doc.resolve(Math.max(0, Math.min(tr.doc.content.size, preferredInsertPos)))));
            tr.setMeta(suggestionsPluginKey, { type: "tracked-edit" } satisfies SuggestionsMetaAction);
            view.dispatch(tr.scrollIntoView());
            syncNotifications(getPluginState(view.state));
            return true;
          }
          return false;
        }

        // Preserve non-suggestion inline marks (bold, italic, code, link) at insertion site.
        const $insert = tr.doc.resolve(insertPos);
        const baseMarks = (view.state.storedMarks ?? $insert.marks()).filter(
          (m) => m.type !== insertMark && m.type !== deleteMark,
        );
        const insMark = insertMark.create(createMarkAttrs(suggestionId, author, createdAt));
        const marks = [...baseMarks, insMark];

        // Avoid placing raw `\n` inside a text node (split multi-line text with hard_break or spaces).
        const normalizedLines = text.replace(/\r\n?/g, "\n").split("\n");
        const hardBreakType = schema.nodes.hard_break;
        const canBreak = Boolean(hardBreakType && $insert.parent.type.contentMatch.matchType(hardBreakType));
        const nodesToInsert: ProseMirrorNode[] = [];
        normalizedLines.forEach((line, idx) => {
          if (idx > 0) {
            if (canBreak && hardBreakType) {
              nodesToInsert.push(hardBreakType.create(null, null, [insMark]));
            } else {
              nodesToInsert.push(schema.text(" ", marks));
            }
          }
          if (line.length > 0) {
            nodesToInsert.push(schema.text(line, marks));
          }
        });
        if (nodesToInsert.length === 0) return false;

        let cursorPos = insertPos;
        for (const node of nodesToInsert) {
          tr.insert(cursorPos, node);
          cursorPos += node.nodeSize;
        }
        tr.setSelection(TextSelection.create(tr.doc, cursorPos));
        tr.setMeta(suggestionsPluginKey, { type: "tracked-edit" } satisfies SuggestionsMetaAction);
        view.dispatch(tr.scrollIntoView());
        syncNotifications(getPluginState(view.state));
        return true;
      };

      const performTrackedDeleteRange = (
        view: EditorView,
        from: number,
        to: number,
        caretAt: "start" | "end",
        opts?: SuggestEditOptions,
      ): boolean => {
        if (!view.editable || to <= from) return false;
        const { insertMark, deleteMark } = getSuggestionMarkTypes(schema);
        if (!insertMark || !deleteMark) return false;

        const author = normalizeSuggestionAuthor(opts?.author, resolveCurrentUser());
        const adjacent = !opts?.id?.trim()
          ? (
              findAdjacentMarkMeta(view.state.doc, to, deleteMark, author, "after")
              ?? findAdjacentMarkMeta(view.state.doc, from, deleteMark, author, "before")
            )
          : null;
        const suggestionId = opts?.id?.trim() || adjacent?.id || createSuggestionId();
        const createdAt = opts?.createdAt ?? adjacent?.createdAt ?? Date.now();

        const tr = view.state.tr;
        const result = applyTrackedRangeDeletion(
          tr,
          view.state.doc,
          from,
          to,
          insertMark,
          deleteMark,
          author,
          suggestionId,
          createdAt,
        );

        const nextPos = caretAt === "start" ? result.startPos : result.endPos;
        const clamped = Math.max(0, Math.min(tr.doc.content.size, nextPos));
        tr.setSelection(ProseMirrorSelection.near(tr.doc.resolve(clamped), caretAt === "start" ? -1 : 1));
        tr.setMeta(suggestionsPluginKey, { type: "tracked-edit" } satisfies SuggestionsMetaAction);
        view.dispatch(tr.scrollIntoView());
        syncNotifications(getPluginState(view.state));
        return true;
      };

      const commands: SuggestionsCommands = {
        setMode(mode: SuggestionMode) {
          if (attachedView && pendingComposition?.ended) finalizeComposition(attachedView);
          const nextMode: SuggestionMode = mode === "suggesting" ? "suggesting" : "editing";
          return dispatchSilentMeta({ type: "set-mode", mode: nextMode });
        },
        toggleMode() {
          if (attachedView && pendingComposition?.ended) finalizeComposition(attachedView);
          const current = getPluginState().mode;
          return dispatchSilentMeta({
            type: "set-mode",
            mode: current === "suggesting" ? "editing" : "suggesting",
          });
        },
        suggestInsert(text: string, opts) {
          const view = attachedView;
          if (!view || view.isDestroyed || !view.editable || !text) return false;
          if (pendingComposition?.ended) finalizeComposition(view);
          const pos = opts?.pos ?? view.state.selection.from;
          const clamped = Math.max(0, Math.min(view.state.doc.content.size, pos));
          return performTrackedTextInput(view, clamped, clamped, text, opts);
        },
        suggestDelete(from: number, to: number, opts) {
          const view = attachedView;
          if (!view || view.isDestroyed || !view.editable) return false;
          if (pendingComposition?.ended) finalizeComposition(view);
          const a = Math.max(0, Math.min(view.state.doc.content.size, Math.min(from, to)));
          const b = Math.max(a, Math.min(view.state.doc.content.size, Math.max(from, to)));
          return performTrackedDeleteRange(view, a, b, "start", opts);
        },
        suggestReplace(from: number, to: number, text: string, opts) {
          const view = attachedView;
          if (!view || view.isDestroyed || !view.editable || !text) return false;
          if (pendingComposition?.ended) finalizeComposition(view);
          const a = Math.max(0, Math.min(view.state.doc.content.size, Math.min(from, to)));
          const b = Math.max(a, Math.min(view.state.doc.content.size, Math.max(from, to)));
          return performTrackedTextInput(view, a, b, text, opts);
        },
        acceptSuggestion(id: string) {
          const view = attachedView;
          if (!view || view.isDestroyed || !view.editable) return false;
          if (pendingComposition?.ended) finalizeComposition(view);
          const before = getPluginState(view.state).suggestions.find((s) => s.id === id) ?? null;
          const tr = buildAcceptSuggestionsTransaction(view.state, id);
          if (!tr) return false;
          tr.setMeta(suggestionsPluginKey, { type: "decision" } satisfies SuggestionsMetaAction);
          view.dispatch(tr);
          syncNotifications(getPluginState(view.state));
          if (before) options.onSuggestionAccept?.(before);
          return true;
        },
        rejectSuggestion(id: string) {
          const view = attachedView;
          if (!view || view.isDestroyed || !view.editable) return false;
          if (pendingComposition?.ended) finalizeComposition(view);
          const before = getPluginState(view.state).suggestions.find((s) => s.id === id) ?? null;
          const tr = buildRejectSuggestionsTransaction(view.state, id);
          if (!tr) return false;
          tr.setMeta(suggestionsPluginKey, { type: "decision" } satisfies SuggestionsMetaAction);
          view.dispatch(tr);
          syncNotifications(getPluginState(view.state));
          if (before) options.onSuggestionReject?.(before);
          return true;
        },
        acceptAll() {
          const view = attachedView;
          if (!view || view.isDestroyed || !view.editable) return false;
          if (pendingComposition?.ended) finalizeComposition(view);
          const before = getPluginState(view.state).suggestions;
          const tr = buildAcceptSuggestionsTransaction(view.state, null);
          if (!tr) return false;
          tr.setMeta(suggestionsPluginKey, { type: "decision" } satisfies SuggestionsMetaAction);
          view.dispatch(tr);
          syncNotifications(getPluginState(view.state));
          for (const s of before) options.onSuggestionAccept?.(s);
          return true;
        },
        rejectAll() {
          const view = attachedView;
          if (!view || view.isDestroyed || !view.editable) return false;
          if (pendingComposition?.ended) finalizeComposition(view);
          const before = getPluginState(view.state).suggestions;
          const tr = buildRejectSuggestionsTransaction(view.state, null);
          if (!tr) return false;
          tr.setMeta(suggestionsPluginKey, { type: "decision" } satisfies SuggestionsMetaAction);
          view.dispatch(tr);
          syncNotifications(getPluginState(view.state));
          for (const s of before) options.onSuggestionReject?.(s);
          return true;
        },
        setActiveSuggestion(id: string | null) {
          return dispatchSilentMeta({ type: "set-active", id });
        },
        setHoveredSuggestion(id: string | null) {
          return dispatchSilentMeta({ type: "set-hovered", id });
        },
        scrollToSuggestion(id: string) {
          const view = attachedView;
          if (!view || view.isDestroyed) return false;
          const target = getPluginState(view.state).suggestions.find((s) => s.id === id);
          if (!target) return false;
          dispatchSilentMeta({ type: "set-active", id });
          const el = Array.from(
            view.dom.querySelectorAll<HTMLElement>(".mdw-suggestion[data-mdw-suggestion-id]"),
          ).find((node) => node.dataset.mdwSuggestionId === id);
          el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
          return true;
        },
      };

      const state: SuggestionsState = {
        getMode: () => getPluginState().mode,
        isSuggesting: () => getPluginState().mode === "suggesting",
        getSuggestions: () => getPluginState().suggestions,
        getSuggestion: (id: string) => getPluginState().suggestions.find((s) => s.id === id) ?? null,
        getActiveSuggestionId: () => getPluginState().activeSuggestionId,
        getHoveredSuggestionId: () => getPluginState().hoveredSuggestionId,
        getMarkdown(mode: SuggestionMarkdownMode = markdownMode) {
          const doc = (attachedView?.state ?? getState()).doc;
          return codec.serialize(projectDocWithoutSuggestions(doc, mode));
        },
        subscribe(listener) {
          subscribers.add(listener);
          return () => {
            subscribers.delete(listener);
          };
        },
      };

      const suggestionsPlugin = new Plugin<SuggestionsPluginState>({
        key: suggestionsPluginKey,
        state: {
          init(_config, editorState) {
            const suggestions = collectSuggestionsFromDoc(editorState.doc);
            return Object.freeze({
              mode: latestMode,
              suggestions,
              activeSuggestionId: null,
              hoveredSuggestionId: null,
              decorations: DecorationSet.empty,
            });
          },
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(suggestionsPluginKey) as SuggestionsMetaAction | undefined;
            let mode = prev.mode;
            let suggestions = prev.suggestions;
            let activeSuggestionId = prev.activeSuggestionId;
            let hoveredSuggestionId = prev.hoveredSuggestionId;
            let changed = false;

            if (tr.docChanged) {
              if (pendingComposition && !meta) {
                const origin = getMarkdownEditorTransactionOrigin(tr);
                if (origin === "external" || origin === "reset" || tr.getMeta("history$")) {
                  clearPendingComposition();
                } else {
                  const maxSize = newState.doc.content.size;
                  const isRemote = Boolean(
                    tr.getMeta("y-sync$") || origin?.startsWith("extension:markora-collab"),
                  );
                  let mappedFrom = Math.max(0, Math.min(maxSize, tr.mapping.map(pendingComposition.liveFrom, -1)));
                  let mappedTo = Math.max(
                    mappedFrom,
                    Math.min(maxSize, tr.mapping.map(pendingComposition.liveTo, 1)),
                  );
                  if (!isRemote) {
                    // On a collapsed caret composition, anchor directly to the first
                    // actual inserted step range if the browser shifted the caret at
                    // composition start.
                    if (!pendingComposition.hadDocChange && pendingComposition.baseFrom === pendingComposition.baseTo) {
                      let firstFrom = Number.POSITIVE_INFINITY;
                      let firstTo = -1;
                      for (let i = 0; i < tr.mapping.maps.length; i += 1) {
                        const stepMap = tr.mapping.maps[i]!;
                        const rest = tr.mapping.slice(i + 1);
                        stepMap.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
                          if (newEnd <= newStart) return;
                          const sFrom = Math.max(0, Math.min(maxSize, rest.map(newStart, -1)));
                          const sTo = Math.max(sFrom, Math.min(maxSize, rest.map(newEnd, 1)));
                          if (sTo > sFrom) {
                            firstFrom = Math.min(firstFrom, sFrom);
                            firstTo = Math.max(firstTo, sTo);
                          }
                        });
                      }
                      if (firstTo > firstFrom && Number.isFinite(firstFrom)) {
                        mappedFrom = firstFrom;
                        mappedTo = firstTo;
                      }
                    }
                    pendingComposition.hadDocChange = true;
                  }
                  pendingComposition.liveFrom = mappedFrom;
                  pendingComposition.liveTo = mappedTo;
                }
              }
              const nextList = collectSuggestionsFromDoc(newState.doc);
              if (!sameSuggestionsList(prev.suggestions, nextList)) {
                suggestions = nextList;
                changed = true;
              } else if (prev.activeSuggestionId || prev.hoveredSuggestionId) {
                changed = true;
              }
            }

            if (meta) {
              if (meta.type === "set-mode" && meta.mode !== mode) {
                mode = meta.mode;
                changed = true;
              } else if (meta.type === "set-active" && meta.id !== activeSuggestionId) {
                activeSuggestionId = meta.id;
                changed = true;
              } else if (meta.type === "set-hovered" && meta.id !== hoveredSuggestionId) {
                hoveredSuggestionId = meta.id;
                changed = true;
              }
            }

            if (activeSuggestionId && !suggestions.some((s) => s.id === activeSuggestionId)) {
              activeSuggestionId = null;
              changed = true;
            }
            if (hoveredSuggestionId && !suggestions.some((s) => s.id === hoveredSuggestionId)) {
              hoveredSuggestionId = null;
              changed = true;
            }

            if (!changed) return prev;

            return Object.freeze({
              mode,
              suggestions,
              activeSuggestionId,
              hoveredSuggestionId,
              decorations: buildHighlightDecorations(
                newState.doc,
                suggestions,
                activeSuggestionId,
                hoveredSuggestionId,
              ),
            });
          },
        },
        // Safety net for untracked non-IME insertions in Suggesting mode.
        // Active IME compositions are handled strictly post-`compositionend`
        // by `finalizeComposition` so the OS IME DOM node is never mutated mid-composition.
        appendTransaction(transactions, _oldState, newState) {
          const ps = suggestionsPluginKey.getState(newState);
          if (!ps || ps.mode !== "suggesting") return null;
          if (!attachedView || !attachedView.editable) return null;
          if (pendingComposition !== null || attachedView.composing) return null;

          const { insertMark, deleteMark } = getSuggestionMarkTypes(schema);
          if (!insertMark || !deleteMark) return null;

          const untrackedDocTrs = transactions.filter((tr) => {
            if (!tr.docChanged) return false;
            if (tr.getMeta(suggestionsPluginKey)) return false;
            if (tr.getMeta("history$") || tr.getMeta("y-sync$")) return false;
            const origin = getMarkdownEditorTransactionOrigin(tr);
            if (origin === "external" || origin === "reset" || origin?.startsWith("extension:markora-collab")) {
              return false;
            }
            return true;
          });

          if (untrackedDocTrs.length === 0) return null;

          const author = resolveCurrentUser();
          let markTr: Transaction | null = null;
          let sharedMeta: Readonly<{ id: string; createdAt: number }> | null = null;

          for (const tr of untrackedDocTrs) {
            for (let i = 0; i < tr.mapping.maps.length; i += 1) {
              const stepMap = tr.mapping.maps[i]!;
              const rest = tr.mapping.slice(i + 1);
              stepMap.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
                if (newEnd <= newStart) return;
                const mappedFrom = Math.max(0, Math.min(newState.doc.content.size, rest.map(newStart, -1)));
                const mappedTo = Math.max(mappedFrom, Math.min(newState.doc.content.size, rest.map(newEnd, 1)));
                if (mappedTo <= mappedFrom) return;
                if (isInsideCodeBlock(newState, mappedFrom)) return;

                newState.doc.nodesBetween(mappedFrom, mappedTo, (node, pos) => {
                  if (!node.isInline) return true;
                  if (insertMark.isInSet(node.marks) || deleteMark.isInSet(node.marks)) return false;
                  const sFrom = Math.max(mappedFrom, pos);
                  const sTo = Math.min(mappedTo, pos + node.nodeSize);
                  if (sTo <= sFrom) return false;
                  if (!isValidInlineInsertPos(newState.doc, sFrom, insertMark)) return false;
                  sharedMeta ??=
                    findAdjacentMarkMeta(newState.doc, mappedFrom, insertMark, author, "before")
                    ?? { id: createSuggestionId(), createdAt: Date.now() };
                  markTr ??= newState.tr;
                  markTr.addMark(
                    sFrom,
                    sTo,
                    insertMark.create(createMarkAttrs(sharedMeta.id, author, sharedMeta.createdAt)),
                  );
                  return false;
                });
              });
            }
          }

          const resultTr = markTr as Transaction | null;
          if (resultTr) {
            resultTr.setMeta(suggestionsPluginKey, { type: "tracked-edit" } satisfies SuggestionsMetaAction);
          }
          return resultTr;
        },
        props: {
          decorations(editorState) {
            return suggestionsPluginKey.getState(editorState)?.decorations ?? DecorationSet.empty;
          },
          handleTextInput(view, from, to, text) {
            const ps = suggestionsPluginKey.getState(view.state);
            if (!ps || ps.mode !== "suggesting" || !view.editable || view.composing) return false;
            if (pendingComposition?.ended) finalizeComposition(view);
            if (isInsideCodeBlock(view.state, from) && isInsideCodeBlock(view.state, to)) return false;
            return performTrackedTextInput(view, from, to, text);
          },
          handleKeyDown(view, event) {
            const ps = suggestionsPluginKey.getState(view.state);
            if (!ps || ps.mode !== "suggesting" || !view.editable || view.composing || event.isComposing) {
              return false;
            }
            if (pendingComposition?.ended) finalizeComposition(view);
            const { selection } = view.state;
            if (isInsideCodeBlock(view.state, selection.from) && isInsideCodeBlock(view.state, selection.to)) {
              return false;
            }

            // Prevent Enter over a non-empty selection from hard-deleting original text.
            if (event.key === "Enter" && !selection.empty && !event.ctrlKey && !event.metaKey && !event.altKey) {
              event.preventDefault();
              return performTrackedDeleteRange(view, selection.from, selection.to, "end");
            }

            if (event.key !== "Backspace" && event.key !== "Delete") return false;

            if (!selection.empty) {
              event.preventDefault();
              return performTrackedDeleteRange(
                view,
                selection.from,
                selection.to,
                event.key === "Backspace" ? "start" : "end",
              );
            }

            const { deleteMark } = getSuggestionMarkTypes(schema);
            if (event.key === "Backspace") {
              const prevPos = (event.ctrlKey || event.metaKey || event.altKey)
                ? stepBackwardWordOrLine(view.state.doc, selection.from, event.metaKey)
                : stepBackwardChar(view.state.doc, selection.from);
              if (prevPos === null) {
                event.preventDefault();
                return true;
              }
              if (!event.ctrlKey && !event.metaKey && !event.altKey) {
                const $cur = view.state.doc.resolve(selection.from);
                if ($cur.nodeBefore && deleteMark && deleteMark.isInSet($cur.nodeBefore.marks)) {
                  event.preventDefault();
                  view.dispatch(
                    view.state.tr
                      .setSelection(TextSelection.create(view.state.doc, prevPos))
                      .setMeta(suggestionsPluginKey, { type: "tracked-edit" } satisfies SuggestionsMetaAction),
                  );
                  return true;
                }
              }
              event.preventDefault();
              return performTrackedDeleteRange(view, prevPos, selection.from, "start");
            }

            const nextPos = (event.ctrlKey || event.metaKey || event.altKey)
              ? stepForwardWord(view.state.doc, selection.from)
              : stepForwardChar(view.state.doc, selection.from);
            if (nextPos === null) {
              event.preventDefault();
              return true;
            }
            if (!event.ctrlKey && !event.metaKey && !event.altKey) {
              const $cur = view.state.doc.resolve(selection.from);
              if ($cur.nodeAfter && deleteMark && deleteMark.isInSet($cur.nodeAfter.marks)) {
                event.preventDefault();
                view.dispatch(
                  view.state.tr
                    .setSelection(TextSelection.create(view.state.doc, nextPos))
                    .setMeta(suggestionsPluginKey, { type: "tracked-edit" } satisfies SuggestionsMetaAction),
                );
                return true;
              }
            }
            event.preventDefault();
            return performTrackedDeleteRange(view, selection.from, nextPos, "end");
          },
          handlePaste(view, event) {
            const ps = suggestionsPluginKey.getState(view.state);
            if (!ps || ps.mode !== "suggesting" || !view.editable) return false;
            if (pendingComposition?.ended) finalizeComposition(view);
            const { selection } = view.state;
            if (isInsideCodeBlock(view.state, selection.from) && isInsideCodeBlock(view.state, selection.to)) {
              return false;
            }
            const text = event.clipboardData?.getData("text/plain");
            if (!text) return false;
            event.preventDefault();
            return performTrackedTextInput(view, selection.from, selection.to, text);
          },
          handleDOMEvents: {
            compositionstart(view) {
              if (view.isDestroyed || !view.editable) return false;
              // Flush any previous back-to-back composition before snapshotting the new one.
              if (pendingComposition?.ended) {
                finalizeComposition(view);
              }
              const ps = getPluginState(view.state);
              if (ps.mode !== "suggesting") {
                clearPendingComposition();
                return false;
              }
              const sel = resolveLiveSelectionRange(view);
              if (isInsideCodeBlock(view.state, sel.from) && isInsideCodeBlock(view.state, sel.to)) {
                clearPendingComposition();
                return false;
              }
              clearPendingComposition();
              pendingComposition = {
                baseDoc: view.state.doc,
                baseFrom: sel.from,
                baseTo: sel.to,
                liveFrom: sel.from,
                liveTo: sel.to,
                hadDocChange: false,
                ended: false,
                endedData: null,
                finalizeTimer: null,
              };
              // Return false so ProseMirror's native compositionstart runs undisturbed.
              return false;
            },
            compositionend(view, event) {
              if (view.isDestroyed || !pendingComposition) return false;
              const compEvent = event as CompositionEvent;
              pendingComposition.ended = true;
              pendingComposition.endedData = typeof compEvent.data === "string" ? compEvent.data : "";
              if (pendingComposition.finalizeTimer) {
                clearTimeout(pendingComposition.finalizeTimer);
              }
              // Wait strictly past prosemirror-view's 20ms `scheduleComposeEnd` so the
              // browser and ProseMirror DOMObserver have completely finished flushing.
              pendingComposition.finalizeTimer = setTimeout(() => {
                if (!view.isDestroyed && !view.composing) {
                  finalizeComposition(view);
                }
              }, 30);
              return false;
            },
            cut(view, event) {
              const ps = suggestionsPluginKey.getState(view.state);
              if (!ps || ps.mode !== "suggesting" || !view.editable) return false;
              if (pendingComposition?.ended) finalizeComposition(view);
              const { selection } = view.state;
              if (selection.empty || isInsideCodeBlock(view.state, selection.from)) return false;
              const text = view.state.doc.textBetween(selection.from, selection.to, "\n");
              event.clipboardData?.setData("text/plain", text);
              event.preventDefault();
              return performTrackedDeleteRange(view, selection.from, selection.to, "start");
            },
          },
        },
        view(initialView) {
          let lastEditable = initialView.editable;
          return {
            update(currentView) {
              if (currentView.editable !== lastEditable) {
                lastEditable = currentView.editable;
                const ps = getPluginState(currentView.state);
                syncPopover(ps);
                notifySubscribers(ps);
              }
            },
          };
        },
      });

      return {
        commands,
        readOnlyCommands: ["setActiveSuggestion", "setHoveredSuggestion", "scrollToSuggestion"],
        state,
        plugins: [{ id: "suggestions", create: () => suggestionsPlugin }],
        setup({ editor, view, lifecycle }) {
          attachedEditor = editor;
          attachedView = view;

          const initial = getPluginState(view.state);
          lastNotifiedMode = initial.mode;
          lastNotifiedList = initial.suggestions;
          lastNotifiedActiveId = initial.activeSuggestionId;
          lastNotifiedHoveredId = initial.hoveredSuggestionId;

          const stopEditorState = editor.subscribe("state", () => {
            if (lifecycle.signal.aborted || view.isDestroyed) return;
            syncNotifications(getPluginState(view.state));
          });

          const handleDomClick = (event: MouseEvent) => {
            if (event.button !== 0 || view.isDestroyed) return;
            const root = view.dom.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
            const domSel = typeof root.getSelection === "function"
              ? root.getSelection()
              : view.dom.ownerDocument.getSelection();
            if (domSel && domSel.rangeCount > 0 && !domSel.isCollapsed && domSel.toString().trim().length > 0) {
              return;
            }
            const target = event.target as Element | null;
            const el = target?.closest?.<HTMLElement>(".mdw-suggestion[data-mdw-suggestion-id]");
            if (!el || !view.dom.contains(el)) return;
            const id = (el.dataset.mdwSuggestionId ?? "").trim();
            if (!id) return;
            dispatchSilentMeta({ type: "set-active", id });
          };
          view.dom.addEventListener("click", handleDomClick);

          const ownerWin = view.dom.ownerDocument.defaultView;
          const handleReposition = () => {
            if (!lifecycle.signal.aborted && !view.isDestroyed) {
              const ps = getPluginState(view.state);
              if (ps.activeSuggestionId) {
                syncPopover(ps);
              }
            }
          };
          ownerWin?.addEventListener("scroll", handleReposition, true);
          ownerWin?.addEventListener("resize", handleReposition);

          lifecycle.addCleanup(() => {
            clearPendingComposition();
            stopEditorState();
            view.dom.removeEventListener("click", handleDomClick);
            ownerWin?.removeEventListener("scroll", handleReposition, true);
            ownerWin?.removeEventListener("resize", handleReposition);
            popoverCleanup?.();
            popoverCleanup = null;
            subscribers.clear();
            attachedView = null;
            attachedEditor = null;
          });
        },
      } satisfies MarkdownEditorExtensionRuntime<
        undefined,
        SuggestionsCommands,
        SuggestionsState
      >;
    },
  });
}
