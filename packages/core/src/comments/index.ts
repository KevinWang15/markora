import type { Node as ProseMirrorNode } from "prosemirror-model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import {
  defineMarkdownEditorExtension,
  type MarkdownEditorExtensionRuntime,
} from "../extension-api";
import {
  codeBlockHighlightsPluginKey,
  type CodeBlockHighlightRange,
} from "../codeBlockHighlights";
import type { MarkdownEditor } from "../editorApi";
import { MARKORA_VERSION } from "../extensionVersion";
import {
  getMarkdownEditorTransactionOrigin,
  isMarkdownEditorSilentViewTransaction,
  setMarkdownEditorSilentViewTransaction,
  setMarkdownEditorTransactionOrigin,
} from "../transactionOrigin";
import {
  DEFAULT_QUOTE_CONTEXT_CHARS,
  buildDocTextIndex,
  computeHighlightSegments,
  extractCommentQuote,
  isHighlightColorPreset,
  reanchorQuoteInDoc,
  resolveOverlapPolicy,
  sanitizeHighlightColor,
  trimRangeWhitespace,
} from "./anchor";
import { createCommentActions, type CommentActions } from "./actions";
import type { CommentsPanelFilter, CommentsPanelHandle, CommentsPanelOptions } from "./panel";
import { resolveAnnotatableSelection, sameSelectionSnapshot } from "./selection";
import { createDefaultSelectionActionRenderer } from "./selectionPopover";
import {
  extractMentionsFromText,
  type MentionItem,
  type MentionSource,
} from "../mentions/types";
import type {
  RenderRichCommentOptions,
  RichCommentMentionClickEvent,
} from "./richText";
import type {
  AddCommentReplyInput,
  CommentAuthor,
  CommentHighlightClickEvent,
  CommentHighlightDeleteReason,
  CommentHighlightHoverEvent,
  CommentMentionedEvent,
  CommentMessage,
  CommentQuote,
  CommentSelectionActionOptions,
  CommentSelectionActionRenderer,
  CommentSelectionRect,
  CommentSelectionSnapshot,
  CommentThread,
  CommentThreadStatus,
  CommentsCommands,
  CommentsExtensionOptions,
  CommentsState,
  CommentsStateSnapshot,
  CreateCommentThreadInput,
  HighlightColor,
  HighlightColorPreset,
  HighlightSegment,
  OverlappingHighlightPolicy,
  SerializedCommentThread,
} from "./types";

export {
  DEFAULT_QUOTE_CONTEXT_CHARS,
  buildDocTextIndex,
  computeHighlightSegments,
  extractCommentQuote,
  isHighlightColorPreset,
  normalizeQuoteText,
  rangesOverlap,
  reanchorQuoteInDoc,
  resolveOverlapPolicy,
  sanitizeHighlightColor,
  trimRangeWhitespace,
} from "./anchor";
export type { CommentMarkdownOptions } from "./markdown";
export type { CommentActionOptions, CommentMutation } from "./actions";
export type { CommentPanelMutation } from "./panel";
export { createCommentsPanel } from "./panel";
export { renderRichCommentBody } from "./richText";
export { HIGHLIGHT_COLOR_PRESETS } from "./types";

export type {
  AddCommentReplyInput,
  CommentAuthor,
  CommentHighlightClickEvent,
  CommentHighlightDeleteReason,
  CommentHighlightHoverEvent,
  CommentMentionedEvent,
  CommentMessage,
  CommentQuote,
  CommentSelectionActionOptions,
  CommentSelectionActionRenderer,
  CommentSelectionRect,
  CommentSelectionSnapshot,
  CommentThread,
  CommentThreadStatus,
  CommentsCommands,
  CommentsExtensionOptions,
  CommentsPanelFilter,
  CommentsPanelHandle,
  CommentsPanelOptions,
  CommentsState,
  CommentsStateSnapshot,
  CreateCommentThreadInput,
  HighlightColor,
  HighlightColorPreset,
  HighlightSegment,
  MentionItem,
  MentionSource,
  OverlappingHighlightPolicy,
  RenderRichCommentOptions,
  RichCommentMentionClickEvent,
  SerializedCommentThread,
};

let idCounter = 0;

/** Generate a unique, collision-resistant comment/thread identifier. */
export function createCommentId(prefix = "cmt"): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return `${prefix}_${cryptoObj.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeValidId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  // Reject empty IDs or IDs containing whitespace (data-mdw-highlight-ids is space-delimited).
  if (!trimmed || /\s/.test(trimmed)) return null;
  return trimmed;
}

/** Convert a live `CommentThread` into a portable JSON snapshot for persistence. */
export function serializeCommentThread(thread: CommentThread): SerializedCommentThread {
  return Object.freeze({
    id: thread.id,
    quote: Object.freeze({
      text: thread.quote.text,
      textBefore: thread.quote.textBefore,
      textAfter: thread.quote.textAfter,
    }),
    ...(thread.offsetHint !== undefined ? { offsetHint: thread.offsetHint } : {}),
    ...(!thread.orphaned && thread.to > thread.from ? { from: thread.from, to: thread.to } : {}),
    color: thread.color,
    status: thread.status,
    comments: Object.freeze(thread.comments.map((msg) => Object.freeze({
      id: msg.id,
      author: Object.freeze({ ...msg.author }),
      body: msg.body,
      createdAt: msg.createdAt,
      ...(msg.updatedAt !== undefined ? { updatedAt: msg.updatedAt } : {}),
    }))),
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    ...(thread.metadata ? { metadata: Object.freeze({ ...thread.metadata }) } : {}),
  });
}

type CommentsPluginState = Readonly<{
  threads: readonly CommentThread[];
  activeThreadId: string | null;
  hoveredThreadId: string | null;
  showResolved: boolean;
  policy: OverlappingHighlightPolicy;
  segments: readonly HighlightSegment[];
  decorations: DecorationSet;
}>;

type CommentsMetaAction =
  | { type: "set-threads"; threads: readonly CommentThread[]; activeThreadId?: string | null }
  | { type: "set-active"; threadId: string | null; showResolved?: boolean }
  | { type: "set-hovered"; threadId: string | null }
  | { type: "set-show-resolved"; show: boolean }
  | { type: "set-policy"; policy: OverlappingHighlightPolicy };

const commentsPluginKey = new PluginKey<CommentsPluginState>("markoraComments");
const LEAF_TEXT = (node: ProseMirrorNode) => (node.type.name === "hard_break" ? "\n" : "");
const READ_ONLY_VIEW_COMMANDS: readonly (keyof CommentsCommands & string)[] = Object.freeze([
  "setActiveThread",
  "setHoveredThread",
  "scrollToThread",
  "setShowResolved",
  "setOverlappingPolicy",
  "loadThreads",
  "replaceThreads",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeAuthor(author: CommentAuthor | undefined, fallback: CommentAuthor): CommentAuthor {
  const src = author ?? fallback;
  const name = typeof src.name === "string" && src.name.trim() ? src.name.trim() : "Anonymous";
  return Object.freeze({
    name,
    ...(typeof src.id === "string" && src.id.trim() ? { id: src.id.trim() } : {}),
    ...(typeof src.color === "string" && src.color.trim() ? { color: src.color.trim() } : {}),
    ...(typeof src.avatar === "string" && src.avatar.trim() ? { avatar: src.avatar.trim() } : {}),
  });
}

function sortThreads(threads: readonly CommentThread[]): readonly CommentThread[] {
  return Object.freeze(
    [...threads].sort((a, b) => {
      if (a.orphaned !== b.orphaned) return a.orphaned ? 1 : -1;
      if (a.from !== b.from) return a.from - b.from;
      if (a.to !== b.to) return a.to - b.to;
      return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
    }),
  );
}

function sameQuote(a: CommentQuote, b: CommentQuote): boolean {
  return a.text === b.text && a.textBefore === b.textBefore && a.textAfter === b.textAfter;
}

function selectionIntersectsThread(from: number, to: number, thread: CommentThread): boolean {
  if (thread.orphaned || thread.to <= thread.from) return false;
  if (from === to) {
    return from >= thread.from && from <= thread.to;
  }
  return from < thread.to && to > thread.from;
}

function buildDecorations(doc: ProseMirrorNode, segments: readonly HighlightSegment[]): DecorationSet {
  if (segments.length === 0) {
    return DecorationSet.empty;
  }

  const decos: Decoration[] = [];
  for (const seg of segments) {
    const from = Math.max(0, Math.min(doc.content.size, seg.from));
    const to = Math.max(from, Math.min(doc.content.size, seg.to));
    if (to <= from) continue;

    const attrs: Record<string, string> = {
      class: "mdw-highlight",
      "data-mdw-highlight-ids": seg.ids.join(" "),
      "data-mdw-highlight-primary": seg.primaryId,
      "data-mdw-highlight-count": seg.count >= 3 ? "3+" : String(seg.count),
      "data-mdw-highlight-active": seg.active ? "true" : "false",
      "data-mdw-highlight-hovered": seg.hovered ? "true" : "false",
      "data-mdw-highlight-has-comments": seg.hasComments ? "true" : "false",
    };

    if (isHighlightColorPreset(seg.color)) {
      attrs["data-mdw-highlight-color"] = seg.color;
    } else {
      attrs["data-mdw-highlight-color"] = "custom";
      attrs.style = `--mdw-highlight-custom: ${sanitizeHighlightColor(seg.color, "#facc15")};`;
    }

    decos.push(Decoration.inline(from, to, attrs));
  }

  return DecorationSet.create(doc, decos);
}

function createPluginState(
  doc: ProseMirrorNode,
  threads: readonly CommentThread[],
  activeThreadId: string | null,
  hoveredThreadId: string | null,
  showResolved: boolean,
  policy: OverlappingHighlightPolicy,
  alreadySorted = false,
): CommentsPluginState {
  const sorted = alreadySorted ? threads : sortThreads(threads);
  const validActive = activeThreadId && sorted.some((t) => t.id === activeThreadId)
    ? activeThreadId
    : null;
  const validHovered = hoveredThreadId && sorted.some((t) => t.id === hoveredThreadId)
    ? hoveredThreadId
    : null;
  const segments = computeHighlightSegments(sorted, {
    activeThreadId: validActive,
    hoveredThreadId: validHovered,
    showResolved,
  });
  const decorations = buildDecorations(doc, segments);

  return Object.freeze({
    threads: sorted,
    activeThreadId: validActive,
    hoveredThreadId: validHovered,
    showResolved,
    policy,
    segments,
    decorations,
  });
}

function hydrateSerializedThreads(
  doc: ProseMirrorNode,
  serialized: readonly SerializedCommentThread[],
  defaultColor: HighlightColor,
): readonly CommentThread[] {
  if (!Array.isArray(serialized) || serialized.length === 0) {
    return Object.freeze([]);
  }

  const index = buildDocTextIndex(doc);
  const seenIds = new Set<string>();
  const now = Date.now();
  const hydrated: CommentThread[] = [];

  for (const item of serialized) {
    if (!item || typeof item !== "object") continue;
    const id = normalizeValidId(item.id);
    if (!id || seenIds.has(id)) {
      continue;
    }
    if (!item.quote || typeof item.quote.text !== "string") {
      continue;
    }
    seenIds.add(id);

    const quote: CommentQuote = Object.freeze({
      text: item.quote.text,
      textBefore: typeof item.quote.textBefore === "string" ? item.quote.textBefore : "",
      textAfter: typeof item.quote.textAfter === "string" ? item.quote.textAfter : "",
    });
    const validOffsetHint = typeof item.offsetHint === "number" && Number.isFinite(item.offsetHint)
      ? item.offsetHint
      : undefined;
    const reanchored = reanchorQuoteInDoc(doc, quote, {
      offsetHint: validOffsetHint,
      index,
    });

    const comments: CommentMessage[] = [];
    if (Array.isArray(item.comments)) {
      for (const msg of item.comments) {
        if (!msg || typeof msg.body !== "string") continue;
        comments.push(Object.freeze({
          id: normalizeValidId(msg.id) ?? createCommentId("msg"),
          author: normalizeAuthor(msg.author, { name: "Anonymous" }),
          body: msg.body,
          createdAt: typeof msg.createdAt === "number" && Number.isFinite(msg.createdAt)
            ? msg.createdAt
            : now,
          ...(typeof msg.updatedAt === "number" && Number.isFinite(msg.updatedAt)
            ? { updatedAt: msg.updatedAt }
            : {}),
        }));
      }
    }

    const createdAt = typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
      ? item.createdAt
      : now;
    const updatedAt = typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)
      ? item.updatedAt
      : createdAt;

    hydrated.push(Object.freeze({
      id,
      from: reanchored ? reanchored.from : 0,
      to: reanchored ? reanchored.to : 0,
      quote,
      ...(reanchored
        ? { offsetHint: reanchored.offsetHint }
        : validOffsetHint !== undefined
          ? { offsetHint: validOffsetHint }
          : {}),
      orphaned: !reanchored,
      color: sanitizeHighlightColor(item.color, defaultColor),
      status: item.status === "resolved" ? "resolved" : "open",
      comments: Object.freeze(comments),
      createdAt,
      updatedAt,
      ...(isPlainObject(item.metadata) ? { metadata: Object.freeze({ ...item.metadata }) } : {}),
    }));
  }

  return sortThreads(hydrated);
}

type ReplacedSpanInfo = Readonly<{
  oldFrom: number;
  oldTo: number;
  newFrom: number;
  newTo: number;
}>;

/**
 * Inspect transaction step maps to detect non-empty replaced spans (e.g.
 * CodeMirror `forwardUpdate`, partial `reconcileMarkdown`, or block wrap/unwrap)
 * and whether the transaction added any new content.
 */
function inspectTransactionChanges(
  tr: Transaction,
  oldDoc: ProseMirrorNode,
): Readonly<{
  fullReanchor: boolean;
  hasInsertion: boolean;
  replacedSpans: readonly ReplacedSpanInfo[];
}> {
  const origin = getMarkdownEditorTransactionOrigin(tr);
  let fullReanchor = origin === "external" || origin === "reset";
  let hasInsertion = false;
  const replacedSpans: ReplacedSpanInfo[] = [];

  for (let i = 0; i < tr.mapping.maps.length; i += 1) {
    const stepMap = tr.mapping.maps[i]!;
    stepMap.forEach((oldStart, oldEnd, newStart, newEnd) => {
      if (newEnd > newStart) {
        hasInsertion = true;
      }
      if (oldStart === 0 && oldEnd === oldDoc.content.size && oldDoc.content.size > 0) {
        fullReanchor = true;
      }
      if (oldEnd > oldStart && newEnd > newStart) {
        const rest = tr.mapping.slice(i + 1);
        replacedSpans.push({
          oldFrom: oldStart,
          oldTo: oldEnd,
          newFrom: rest.map(newStart, -1),
          newTo: rest.map(newEnd, 1),
        });
      }
    });
  }

  return { fullReanchor, hasInsertion, replacedSpans };
}

function remapThreadsForTransaction(
  threads: readonly CommentThread[],
  tr: Transaction,
  oldDoc: ProseMirrorNode,
  newDoc: ProseMirrorNode,
): readonly CommentThread[] {
  if (threads.length === 0) return threads;

  const { fullReanchor, hasInsertion, replacedSpans } = inspectTransactionChanges(tr, oldDoc);
  let movedBlocks: Map<ProseMirrorNode, number> | undefined;
  let sharedIndex: ReturnType<typeof buildDocTextIndex> | null = null;
  const getIndex = () => {
    if (!sharedIndex) sharedIndex = buildDocTextIndex(newDoc);
    return sharedIndex;
  };

  let changed = false;
  const next = threads.map((thread) => {
    if (fullReanchor) {
      const match = reanchorQuoteInDoc(newDoc, thread.quote, {
        offsetHint: thread.offsetHint,
        index: getIndex(),
      });
      if (match) {
        if (
          !thread.orphaned
          && thread.from === match.from
          && thread.to === match.to
          && thread.offsetHint === match.offsetHint
        ) {
          return thread;
        }
        changed = true;
        return Object.freeze({
          ...thread,
          from: match.from,
          to: match.to,
          offsetHint: match.offsetHint,
          orphaned: false,
        });
      }
      if (thread.orphaned && thread.from === 0 && thread.to === 0) {
        return thread;
      }
      changed = true;
      return Object.freeze({ ...thread, from: 0, to: 0, orphaned: true });
    }

    if (thread.orphaned) {
      // Only try resurrecting orphaned threads when content was actually inserted
      // (avoids scanning the full doc on unrelated cursor/deletion edits).
      if (!hasInsertion) return thread;
      const restored = reanchorQuoteInDoc(newDoc, thread.quote, {
        offsetHint: thread.offsetHint,
        index: getIndex(),
      });
      if (!restored) return thread;
      changed = true;
      return Object.freeze({
        ...thread,
        from: restored.from,
        to: restored.to,
        offsetHint: restored.offsetHint,
        orphaned: false,
      });
    }

    let mappedFrom = Math.max(0, Math.min(newDoc.content.size, tr.mapping.map(thread.from, 1)));
    let mappedTo = Math.max(0, Math.min(newDoc.content.size, tr.mapping.map(thread.to, -1)));

    // Moving a block (including undo) is a delete + insert. Step maps
    // collapse its ranges, but the exact immutable node survives. Never
    // transfer a highlight just because another block has the same text.
    let moved = false;
    if (hasInsertion && mappedTo <= mappedFrom && thread.from < thread.to) {
      const start = oldDoc.resolve(thread.from);
      if (start.depth && thread.to <= start.end(1)) {
        if (!movedBlocks) {
          const positions = new Map<ProseMirrorNode, number>();
          newDoc.forEach((block, pos) => positions.set(block, positions.has(block) ? -1 : pos));
          movedBlocks = positions;
        }
        const at = movedBlocks.get(start.node(1));
        if (at !== undefined && at >= 0) {
          const delta = at - start.before(1);
          mappedFrom = thread.from + delta;
          mappedTo = thread.to + delta;
          moved = true;
        }
      }
    }

    const mappedLiveText = mappedTo > mappedFrom
      ? newDoc.textBetween(mappedFrom, mappedTo, "\n", LEAF_TEXT)
      : "";

    if (mappedTo <= mappedFrom || !mappedLiveText.trim()) {
      // Before marking orphaned, check if a non-empty ReplaceStep replaced a region
      // spanning this highlight (e.g. CodeMirror forwardUpdate or partial reconcile).
      // Re-anchoring strictly within that replaced span preserves intact highlights
      // without jumping a genuinely deleted duplicate word into another paragraph!
      const coveringSpan = replacedSpans.find(
        (span) => span.oldFrom <= thread.from && span.oldTo >= thread.to && span.newTo > span.newFrom,
      );
      if (coveringSpan) {
        const localMatch = reanchorQuoteInDoc(newDoc, thread.quote, {
          offsetHint: thread.offsetHint,
          range: { from: coveringSpan.newFrom, to: coveringSpan.newTo },
        });
        if (localMatch) {
          if (
            localMatch.from === thread.from
            && localMatch.to === thread.to
            && localMatch.offsetHint === thread.offsetHint
          ) {
            return thread;
          }
          changed = true;
          return Object.freeze({
            ...thread,
            from: localMatch.from,
            to: localMatch.to,
            offsetHint: localMatch.offsetHint,
            orphaned: false,
          });
        }
      }

      changed = true;
      return Object.freeze({
        ...thread,
        from: mappedFrom,
        to: mappedFrom,
        orphaned: true,
      });
    }

    let nextQuote = thread.quote;
    let nextOffsetHint = thread.offsetHint;
    if (moved || mappedLiveText !== thread.quote.text) {
      const refreshed = extractCommentQuote(newDoc, mappedFrom, mappedTo, {
        contextChars: DEFAULT_QUOTE_CONTEXT_CHARS,
      });
      if (refreshed) {
        if (!sameQuote(refreshed.quote, thread.quote)) {
          nextQuote = refreshed.quote;
        }
        nextOffsetHint = refreshed.offsetHint;
      }
    }

    if (
      mappedFrom === thread.from
      && mappedTo === thread.to
      && nextQuote === thread.quote
      && nextOffsetHint === thread.offsetHint
    ) {
      return thread;
    }

    changed = true;
    return Object.freeze({
      ...thread,
      from: mappedFrom,
      to: mappedTo,
      quote: nextQuote,
      offsetHint: nextOffsetHint,
      orphaned: false,
    });
  });

  return changed ? sortThreads(next) : threads;
}

function clearBrowserSelection(view: EditorView) {
  const root = view.dom.getRootNode() as Document | (ShadowRoot & {
    getSelection?: () => Selection | null;
  });
  const sel = typeof root.getSelection === "function"
    ? root.getSelection()
    : view.dom.ownerDocument.getSelection();
  if (!sel || sel.isCollapsed) return;
  try {
    sel.removeAllRanges();
  } catch {
    // ignore
  }
}

function sameThreadList(a: readonly CommentThread[], b: readonly CommentThread[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export type CommentsExtension = ReturnType<typeof createCommentsExtension>;

/**
 * Create the opt-in Google Docs–style highlight & comment extension for Markora.
 *
 * Works in both editing mode (`editable: true`) and read-only mode
 * (`editable: false`), never pollutes serialized Markdown, supports all four
 * `@notelix/web-marker` overlap policies, renders clean sweep-line overlap
 * layers across ProseMirror and active CodeMirror code blocks, and re-anchors
 * highlights across reloads/reconciliations using portable text quotes.
 */
export function createCommentsExtension(options: CommentsExtensionOptions = {}) {
  if (!isPlainObject(options)) {
    throw new TypeError("Comments extension options must be a plain object.");
  }

  const defaultColor = sanitizeHighlightColor(options.defaultColor, "yellow");
  const initialPolicy: OverlappingHighlightPolicy = options.overlappingHighlight ?? "allow";
  const initialShowResolved = options.showResolved === true;
  const trimWhitespace = options.trimWhitespace !== false;
  const allowInReadOnly = options.allowInReadOnly !== false;

  const resolveCurrentUser = (): CommentAuthor => {
    if (typeof options.currentUser === "function") {
      return normalizeAuthor(options.currentUser(), { name: "Anonymous" });
    }
    return normalizeAuthor(options.currentUser, { name: "Anonymous" });
  };

  return defineMarkdownEditorExtension({
    name: "markora-comments",
    version: MARKORA_VERSION,
    compatibility: { extensionApi: "^1.5.0", markora: "^0.1.0" },
    createStorage: () => createCommentActions(options),
    createRuntime({ getState, ids, storage: actions }) {
      let attachedView: EditorView | null = null;
      let attachedEditor: MarkdownEditor | null = null;
      let latestSerialized: readonly SerializedCommentThread[] = Array.isArray(options.initialThreads)
        ? [...options.initialThreads]
        : [];
      let latestShowResolved = initialShowResolved;
      let latestPolicy: OverlappingHighlightPolicy = initialPolicy;
      let lastNotifiedThreads: readonly CommentThread[] = Object.freeze([]);
      let lastNotifiedActiveId: string | null = null;
      let lastNotifiedHoveredId: string | null = null;
      let lastNotifiedShowResolved = initialShowResolved;
      let latestSelection: CommentSelectionSnapshot | null = null;
      let selectionDismissedKey: string | null = null;
      let activeThreadDismissedId: string | null = null;
      let renderActionCleanup: (() => void) | null = null;
      const subscribers = new Set<(snapshot: CommentsStateSnapshot) => void>();

      const measureThreadRect = (
        view: EditorView,
        thread: CommentThread,
      ): CommentSelectionRect | null => {
        if (thread.orphaned || thread.to <= thread.from) return null;
        const candidates = view.dom.querySelectorAll<HTMLElement>(
          ".mdw-highlight[data-mdw-highlight-ids]",
        );
        const rects: DOMRect[] = [];
        for (const el of Array.from(candidates)) {
          const idsList = (el.dataset.mdwHighlightIds ?? "").split(/\s+/);
          if (!idsList.includes(thread.id)) continue;
          const clientRects = typeof el.getClientRects === "function"
            ? Array.from(el.getClientRects())
            : [];
          for (const r of clientRects) {
            if (r.width > 0 || r.height > 0) rects.push(r);
          }
          if (clientRects.length === 0) {
            const r = el.getBoundingClientRect();
            if (r.width > 0 || r.height > 0) rects.push(r);
          }
        }
        if (rects.length > 0) {
          const first = rects[0]!;
          let left = first.left;
          let top = first.top;
          let right = first.right;
          let bottom = first.bottom;
          const lineTolerance = Math.max(8, first.height * 0.6);
          for (let i = 1; i < rects.length; i += 1) {
            const r = rects[i]!;
            if (Math.abs(r.top - first.top) <= lineTolerance) {
              left = Math.min(left, r.left);
              top = Math.min(top, r.top);
              right = Math.max(right, r.right);
              bottom = Math.max(bottom, r.bottom);
            }
          }
          return Object.freeze({ left, top, right, bottom });
        }
        try {
          const max = view.state.doc.content.size;
          const start = view.coordsAtPos(Math.max(0, Math.min(max, thread.from)));
          const end = view.coordsAtPos(Math.max(0, Math.min(max, thread.to)));
          return Object.freeze({
            left: Math.min(start.left, end.left),
            top: Math.min(start.top, end.top),
            right: Math.max(start.right, end.right),
            bottom: Math.max(start.bottom, end.bottom),
          });
        } catch {
          const box = view.dom.getBoundingClientRect();
          return Object.freeze({
            left: box.left,
            top: box.top,
            right: box.right,
            bottom: box.bottom,
          });
        }
      };

      const getPluginState = (editorState?: EditorState): CommentsPluginState => {
        const st = editorState ?? attachedView?.state ?? getState();
        return commentsPluginKey.getState(st) ?? createPluginState(
          st.doc,
          [],
          null,
          null,
          latestShowResolved,
          latestPolicy,
        );
      };

      const buildSnapshot = (pluginState = getPluginState()): CommentsStateSnapshot =>
        Object.freeze({
          threads: pluginState.threads,
          activeThreadId: pluginState.activeThreadId,
          hoveredThreadId: pluginState.hoveredThreadId,
          showResolved: pluginState.showResolved,
          selection: latestSelection,
        });

      const notifySubscribers = (pluginState?: CommentsPluginState) => {
        if (subscribers.size === 0) return;
        const snapshot = buildSnapshot(pluginState);
        for (const listener of [...subscribers]) {
          try {
            listener(snapshot);
          } catch {
            // Keep subscriber errors isolated.
          }
        }
      };

      const syncNotifications = (ps: CommentsPluginState, forceSubscribers = false) => {
        const threadsChanged = !sameThreadList(lastNotifiedThreads, ps.threads);
        const activeChanged = lastNotifiedActiveId !== ps.activeThreadId;
        const hoveredChanged = lastNotifiedHoveredId !== ps.hoveredThreadId;
        const showResolvedChanged = lastNotifiedShowResolved !== ps.showResolved;

        lastNotifiedThreads = ps.threads;
        lastNotifiedActiveId = ps.activeThreadId;
        lastNotifiedHoveredId = ps.hoveredThreadId;
        lastNotifiedShowResolved = ps.showResolved;
        latestShowResolved = ps.showResolved;
        latestPolicy = ps.policy;

        if (threadsChanged) {
          latestSerialized = ps.threads.map(serializeCommentThread);
          options.onThreadsChange?.(ps.threads);
        }
        if (activeChanged) {
          const active = ps.activeThreadId
            ? ps.threads.find((t) => t.id === ps.activeThreadId) ?? null
            : null;
          options.onActiveThreadChange?.(ps.activeThreadId, active);
        }
        if (threadsChanged || activeChanged || hoveredChanged || showResolvedChanged || forceSubscribers) {
          notifySubscribers(ps);
        }
        if (threadsChanged || activeChanged || showResolvedChanged) {
          updateSelectionOverlay();
        }
      };

      const canAnnotate = (): boolean => {
        const view = attachedView;
        if (!view || view.isDestroyed) return false;
        return (view.editable || allowInReadOnly) && (options.canAnnotate?.() ?? true);
      };

      const dispatchMeta = (action: CommentsMetaAction): boolean => {
        const view = attachedView;
        if (!view || view.isDestroyed) return false;
        const tr = view.state.tr.setMeta(commentsPluginKey, action);
        tr.setMeta("addToHistory", false);
        setMarkdownEditorTransactionOrigin(tr, "extension:markora-comments");
        setMarkdownEditorSilentViewTransaction(tr);
        view.dispatch(tr);
        syncNotifications(getPluginState(view.state));
        return true;
      };

      const selectionActionRenderer: CommentSelectionActionRenderer | null =
        options.renderSelectionAction
          ? options.renderSelectionAction
          : options.selectionAction === false
            ? null
            : createDefaultSelectionActionRenderer({
                actions,
                actionOptions: isPlainObject(options.selectionAction)
                  ? options.selectionAction
                  : undefined,
                portalRoot: options.portalRoot,
                useInlineComposer: typeof options.onRequestCreateComment !== "function",
                mentions: options.mentions,
              });

      const createFromSelection = (
        selection: CommentSelectionSnapshot | null, body: string, color = defaultColor, accepted?: () => void,
      ) => {
        if (!selection) return false;
        const { from, to } = selection;
        return actions.mutate(state, { type: "createThread", selection, body, color },
          () => commands.createThread({ from, to, body, color, activate: true }),
          () => {
            if (!attachedView) return;
            if (latestSelection?.from === from && latestSelection.to === to) {
              selectionDismissedKey = `${from}:${to}`;
              clearBrowserSelection(attachedView);
              latestSelection = null;
              notifySubscribers();
            }
            accepted?.();
          });
      };

      const updateSelectionOverlay = () => {
        if (!attachedEditor || !attachedView || attachedView.isDestroyed) return;
        if (!selectionActionRenderer) return;
        const annotatable = canAnnotate();
        const selKey = latestSelection ? `${latestSelection.from}:${latestSelection.to}` : null;
        const visibleSelection =
          annotatable && latestSelection && selKey !== selectionDismissedKey
            ? latestSelection
            : null;

        const ps = getPluginState(attachedView.state);
        const rawActiveThread =
          annotatable && !visibleSelection && ps.activeThreadId
            ? ps.threads.find((t) => t.id === ps.activeThreadId) ?? null
            : null;
        const visibleActiveThread =
          rawActiveThread
          && !rawActiveThread.orphaned
          && (rawActiveThread.status === "open" || ps.showResolved)
          && rawActiveThread.id !== activeThreadDismissedId
            ? rawActiveThread
            : null;
        const visibleActiveRect = visibleActiveThread
          ? measureThreadRect(attachedView, visibleActiveThread)
          : null;

        const nextCleanup = selectionActionRenderer({
          selection: visibleSelection,
          activeThread: visibleActiveThread,
          activeThreadRect: visibleActiveRect,
          editor: attachedEditor,
          editable: attachedView.editable,
          createHighlight: (color, target) => createFromSelection(target ?? visibleSelection, "", color),
          createComment: (body, color, target, accepted) =>
            !!body.trim() && createFromSelection(target ?? visibleSelection, body, color, accepted),
          requestComment: (target) => {
            const sel = target ?? visibleSelection;
            if (!sel) return;
            selectionDismissedKey = `${sel.from}:${sel.to}`;
            options.onRequestCreateComment?.(sel);
          },
          setThreadColor: (threadId, color) => actions.mutate(state,
            { type: "setColor", threadId, color }, () => commands.setThreadColor(threadId, color)),
          replyToThread: (threadId, body, accepted) => !!body.trim() && actions.mutate(state,
            { type: "reply", threadId, body }, () => commands.addReply(threadId, { body }), accepted),
          deleteThread: (threadId) => actions.mutate(state,
            { type: "deleteThread", threadId }, () => commands.deleteThread(threadId)),
          dismiss: () => {
            if (latestSelection) {
              selectionDismissedKey = `${latestSelection.from}:${latestSelection.to}`;
            }
            if (visibleActiveThread) {
              activeThreadDismissedId = visibleActiveThread.id;
            }
          },
        });

        if (typeof nextCleanup === "function") {
          renderActionCleanup = nextCleanup;
        }
      };

      const commands: CommentsCommands = {
        createThread(input: CreateCommentThreadInput = {}) {
          if (!canAnnotate() || !attachedView) return false;
          const doc = attachedView.state.doc;
          const current = getPluginState(attachedView.state);

          let rawFrom = input.from;
          let rawTo = input.to;
          if (rawFrom === undefined || rawTo === undefined) {
            const sel = resolveAnnotatableSelection(attachedView, { trimWhitespace });
            if (!sel) return false;
            rawFrom = sel.from;
            rawTo = sel.to;
          }

          let from = Math.max(0, Math.min(doc.content.size, Math.min(rawFrom, rawTo)));
          let to = Math.max(from, Math.min(doc.content.size, Math.max(rawFrom, rawTo)));
          if (to <= from) return false;

          if (trimWhitespace) {
            const trimmed = trimRangeWhitespace(doc, from, to);
            if (!trimmed) return false;
            from = trimmed.from;
            to = trimmed.to;
          }

          const overlap = resolveOverlapPolicy(current.threads, from, to, current.policy);
          if (!overlap.accepted) {
            return false;
          }
          from = overlap.from;
          to = overlap.to;

          const extracted = extractCommentQuote(doc, from, to);
          if (!extracted) return false;

          const now = Date.now();
          let threadId: string;
          if (input.id !== undefined) {
            const valid = normalizeValidId(input.id);
            if (!valid) {
              throw new TypeError("Comment thread ID must be a non-empty string without whitespace.");
            }
            threadId = valid;
          } else {
            threadId = createCommentId("thread");
          }

          const deletedIdSet = new Set(overlap.deletedThreads.map((t) => t.id));
          const remaining = current.threads.filter(
            (t) => t.id !== threadId && !deletedIdSet.has(t.id),
          );

          // In "merge" mode, preserve comment messages from merged threads in chronological order.
          const mergedComments: CommentMessage[] = current.policy === "merge"
            ? overlap.deletedThreads
                .flatMap((t) => [...t.comments])
                .sort((a, b) => a.createdAt - b.createdAt)
            : [];

          const initialBody = typeof input.body === "string" ? input.body : "";
          let initialComment: CommentMessage | null = null;
          if (initialBody.trim()) {
            initialComment = Object.freeze({
              id: createCommentId("msg"),
              author: normalizeAuthor(input.author, resolveCurrentUser()),
              body: initialBody,
              createdAt: now,
            });
            mergedComments.push(initialComment);
          }

          const created: CommentThread = Object.freeze({
            id: threadId,
            from,
            to,
            quote: extracted.quote,
            offsetHint: extracted.offsetHint,
            orphaned: false,
            color: sanitizeHighlightColor(input.color, defaultColor),
            status: "open",
            comments: Object.freeze(mergedComments),
            createdAt: now,
            updatedAt: now,
            ...(isPlainObject(input.metadata) ? { metadata: Object.freeze({ ...input.metadata }) } : {}),
          });

          const nextActive = input.activate === false ? current.activeThreadId : threadId;
          // Suppress immediately re-opening the active-highlight popover for the thread
          // that was just created (clicking/activating the highlight afterward opens it).
          if (nextActive === threadId) {
            activeThreadDismissedId = threadId;
          }
          dispatchMeta({
            type: "set-threads",
            threads: [...remaining, created],
            activeThreadId: nextActive,
          });

          if (initialComment && options.onMentioned) {
            const handles = extractMentionsFromText(initialComment.body);
            if (handles.length > 0) {
              options.onMentioned(Object.freeze({
                threadId,
                commentId: initialComment.id,
                handles,
                body: initialComment.body,
                author: initialComment.author,
              }));
            }
          }

          if (overlap.deletedThreads.length > 0 && options.onHighlightDeleted) {
            const reason: CommentHighlightDeleteReason =
              current.policy === "merge" ? "overlap-merge" : "overlap-delete";
            for (const deleted of overlap.deletedThreads) {
              options.onHighlightDeleted(deleted, reason);
            }
          }

          return true;
        },

        addReply(threadId: string, input: AddCommentReplyInput) {
          if (!canAnnotate() || !attachedView) return false;
          const body = typeof input?.body === "string" ? input.body : "";
          if (!body.trim()) return false;
          const current = getPluginState(attachedView.state);
          const idx = current.threads.findIndex((t) => t.id === threadId);
          if (idx < 0) return false;
          const target = current.threads[idx]!;
          const now = Date.now();
          const msg: CommentMessage = Object.freeze({
            id: normalizeValidId(input.id) ?? createCommentId("msg"),
            author: normalizeAuthor(input.author, resolveCurrentUser()),
            body,
            createdAt: now,
          });
          const updated: CommentThread = Object.freeze({
            ...target,
            comments: Object.freeze([...target.comments, msg]),
            updatedAt: now,
          });
          const nextThreads = [...current.threads];
          nextThreads[idx] = updated;
          const ok = dispatchMeta({ type: "set-threads", threads: nextThreads });
          if (ok && options.onMentioned) {
            const handles = extractMentionsFromText(msg.body);
            if (handles.length > 0) {
              options.onMentioned(Object.freeze({
                threadId,
                commentId: msg.id,
                handles,
                body: msg.body,
                author: msg.author,
              }));
            }
          }
          return ok;
        },

        editComment(threadId: string, commentId: string, body: string) {
          if (!canAnnotate() || !attachedView) return false;
          if (typeof body !== "string" || !body.trim()) return false;
          const current = getPluginState(attachedView.state);
          const idx = current.threads.findIndex((t) => t.id === threadId);
          if (idx < 0) return false;
          const target = current.threads[idx]!;
          const msgIdx = target.comments.findIndex((m) => m.id === commentId);
          if (msgIdx < 0) return false;
          const prevMsg = target.comments[msgIdx]!;
          if (prevMsg.body === body) return false;

          const now = Date.now();
          const nextComments = [...target.comments];
          nextComments[msgIdx] = Object.freeze({ ...prevMsg, body, updatedAt: now });
          const nextThreads = [...current.threads];
          nextThreads[idx] = Object.freeze({
            ...target,
            comments: Object.freeze(nextComments),
            updatedAt: now,
          });
          const ok = dispatchMeta({ type: "set-threads", threads: nextThreads });
          if (ok && options.onMentioned) {
            const prevSet = new Set(extractMentionsFromText(prevMsg.body).map((h) => h.toLowerCase()));
            const added = extractMentionsFromText(body).filter((h) => !prevSet.has(h.toLowerCase()));
            if (added.length > 0) {
              options.onMentioned(Object.freeze({
                threadId,
                commentId,
                handles: Object.freeze(added),
                body,
                author: prevMsg.author,
              }));
            }
          }
          return ok;
        },

        deleteComment(threadId: string, commentId: string) {
          if (!canAnnotate() || !attachedView) return false;
          const current = getPluginState(attachedView.state);
          const idx = current.threads.findIndex((t) => t.id === threadId);
          if (idx < 0) return false;
          const target = current.threads[idx]!;
          if (!target.comments.some((m) => m.id === commentId)) return false;

          const nextComments = target.comments.filter((m) => m.id !== commentId);
          const nextThreads = [...current.threads];
          nextThreads[idx] = Object.freeze({
            ...target,
            comments: Object.freeze(nextComments),
            updatedAt: Date.now(),
          });
          return dispatchMeta({ type: "set-threads", threads: nextThreads });
        },

        setThreadColor(threadId: string, color: HighlightColor) {
          if (!canAnnotate() || !attachedView) return false;
          const current = getPluginState(attachedView.state);
          const idx = current.threads.findIndex((t) => t.id === threadId);
          if (idx < 0) return false;
          const target = current.threads[idx]!;
          const nextColor = sanitizeHighlightColor(color, target.color);
          if (nextColor === target.color) return false;

          const nextThreads = [...current.threads];
          nextThreads[idx] = Object.freeze({ ...target, color: nextColor, updatedAt: Date.now() });
          return dispatchMeta({ type: "set-threads", threads: nextThreads });
        },

        setThreadStatus(threadId: string, status: CommentThreadStatus) {
          if (!canAnnotate() || !attachedView) return false;
          if (status !== "open" && status !== "resolved") return false;
          const current = getPluginState(attachedView.state);
          const idx = current.threads.findIndex((t) => t.id === threadId);
          if (idx < 0) return false;
          const target = current.threads[idx]!;
          if (target.status === status) return false;

          const nextThreads = [...current.threads];
          nextThreads[idx] = Object.freeze({ ...target, status, updatedAt: Date.now() });
          const nextActive = status === "resolved" && !current.showResolved && current.activeThreadId === threadId
            ? null
            : current.activeThreadId;
          return dispatchMeta({
            type: "set-threads",
            threads: nextThreads,
            activeThreadId: nextActive,
          });
        },

        resolveThread(threadId: string) {
          return commands.setThreadStatus(threadId, "resolved");
        },

        reopenThread(threadId: string) {
          return commands.setThreadStatus(threadId, "open");
        },

        deleteThread(threadId: string) {
          if (!canAnnotate() || !attachedView) return false;
          const current = getPluginState(attachedView.state);
          const target = current.threads.find((t) => t.id === threadId);
          if (!target) return false;
          const nextThreads = current.threads.filter((t) => t.id !== threadId);
          const nextActive = current.activeThreadId === threadId ? null : current.activeThreadId;
          const ok = dispatchMeta({
            type: "set-threads",
            threads: nextThreads,
            activeThreadId: nextActive,
          });
          if (ok) {
            options.onHighlightDeleted?.(target, "user");
          }
          return ok;
        },

        setActiveThread(threadId: string | null) {
          if (!attachedView || attachedView.isDestroyed) return false;
          const current = getPluginState(attachedView.state);
          if (threadId !== null && !current.threads.some((t) => t.id === threadId)) {
            return false;
          }
          activeThreadDismissedId = null;
          if (current.activeThreadId === threadId) {
            updateSelectionOverlay();
            return true;
          }
          return dispatchMeta({ type: "set-active", threadId });
        },

        setHoveredThread(threadId: string | null) {
          if (!attachedView || attachedView.isDestroyed) return false;
          const current = getPluginState(attachedView.state);
          if (threadId !== null && !current.threads.some((t) => t.id === threadId)) {
            return false;
          }
          if (current.hoveredThreadId === threadId) return true;
          return dispatchMeta({ type: "set-hovered", threadId });
        },

        scrollToThread(threadId: string) {
          if (!attachedView || attachedView.isDestroyed) return false;
          const current = getPluginState(attachedView.state);
          const target = current.threads.find((t) => t.id === threadId);
          if (!target || target.orphaned || target.to <= target.from) return false;

          const needsShowResolved = target.status === "resolved" && !current.showResolved;
          activeThreadDismissedId = null;
          if (needsShowResolved || current.activeThreadId !== threadId) {
            dispatchMeta({
              type: "set-active",
              threadId,
              ...(needsShowResolved ? { showResolved: true } : {}),
            });
          } else {
            updateSelectionOverlay();
          }

          // Match by dataset without CSS.escape (works in jsdom and all browsers).
          const findHighlightDom = () => {
            if (!attachedView) return null;
            const candidates = attachedView.dom.querySelectorAll<HTMLElement>(
              ".mdw-highlight[data-mdw-highlight-ids]",
            );
            for (const el of Array.from(candidates)) {
              const idsList = (el.dataset.mdwHighlightIds ?? "").split(/\s+/);
              if (idsList.includes(threadId)) return el;
            }
            return null;
          };

          let el = findHighlightDom();
          if (!el && attachedView.state.doc.content.size >= target.from) {
            try {
              const $pos = attachedView.state.doc.resolve(target.from);
              const sel = TextSelection.near($pos);
              const tr = attachedView.state.tr.setSelection(sel).scrollIntoView();
              tr.setMeta("addToHistory", false);
              setMarkdownEditorTransactionOrigin(tr, "extension:markora-comments");
              setMarkdownEditorSilentViewTransaction(tr);
              attachedView.dispatch(tr);
              el = findHighlightDom();
            } catch {
              // ignore
            }
          }

          if (el && typeof el.scrollIntoView === "function") {
            el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
          }
          return true;
        },

        setShowResolved(show: boolean) {
          if (!attachedView || attachedView.isDestroyed) return false;
          const next = Boolean(show);
          if (getPluginState(attachedView.state).showResolved === next) return true;
          return dispatchMeta({ type: "set-show-resolved", show: next });
        },

        setOverlappingPolicy(policy: OverlappingHighlightPolicy) {
          if (
            policy !== "allow"
            && policy !== "dontCreateNewHighlight"
            && policy !== "deleteOverlappedHighlight"
            && policy !== "merge"
          ) {
            throw new TypeError(`Invalid overlappingHighlight policy "${String(policy)}".`);
          }
          if (!attachedView || attachedView.isDestroyed) return false;
          if (getPluginState(attachedView.state).policy === policy) return true;
          return dispatchMeta({ type: "set-policy", policy });
        },

        loadThreads(serialized: readonly SerializedCommentThread[]) {
          if (!attachedView || attachedView.isDestroyed) return false;
          if (!Array.isArray(serialized)) {
            throw new TypeError("loadThreads expects an array of serialized comment threads.");
          }
          const hydrated = hydrateSerializedThreads(attachedView.state.doc, serialized, defaultColor);
          latestSerialized = hydrated.map(serializeCommentThread);
          return dispatchMeta({ type: "set-threads", threads: hydrated });
        },

        replaceThreads(threads: readonly CommentThread[]) {
          if (!attachedView || attachedView.isDestroyed) return false;
          if (!Array.isArray(threads)) return false;
          return dispatchMeta({ type: "set-threads", threads: sortThreads(threads) });
        },

        clearThreads() {
          if (!canAnnotate() || !attachedView) return false;
          const current = getPluginState(attachedView.state);
          if (current.threads.length === 0) return false;
          const deleted = current.threads;
          const ok = dispatchMeta({ type: "set-threads", threads: [], activeThreadId: null });
          if (ok && options.onHighlightDeleted) {
            for (const thread of deleted) {
              options.onHighlightDeleted(thread, "clear");
            }
          }
          return ok;
        },
      };

      const state: CommentsState = {
        canAnnotate,
        getThreads(filter) {
          const all = getPluginState().threads;
          const status = filter?.status ?? "all";
          const includeOrphaned = filter?.includeOrphaned !== false;
          if (status === "all" && includeOrphaned) {
            return all;
          }
          return Object.freeze(all.filter((t) => (
            (status === "all" || t.status === status)
            && (includeOrphaned || !t.orphaned)
          )));
        },
        getThread(threadId: string) {
          return getPluginState().threads.find((t) => t.id === threadId) ?? null;
        },
        getThreadsAt(pos: number) {
          const all = getPluginState().threads;
          return Object.freeze(all.filter((t) => !t.orphaned && t.from <= pos && t.to > pos));
        },
        getThreadsInRange(from: number, to: number) {
          const all = getPluginState().threads;
          return Object.freeze(all.filter((t) => !t.orphaned && t.from < to && from < t.to));
        },
        getActiveThreadId() {
          return getPluginState().activeThreadId;
        },
        getActiveThread() {
          const ps = getPluginState();
          return ps.activeThreadId
            ? ps.threads.find((t) => t.id === ps.activeThreadId) ?? null
            : null;
        },
        getHoveredThreadId() {
          return getPluginState().hoveredThreadId;
        },
        getShowResolved() {
          return getPluginState().showResolved;
        },
        getOverlappingPolicy() {
          return getPluginState().policy;
        },
        getSelection() {
          return latestSelection;
        },
        getSegments() {
          return getPluginState().segments;
        },
        serializeThreads() {
          return Object.freeze(getPluginState().threads.map(serializeCommentThread));
        },
        subscribe(listener) {
          subscribers.add(listener);
          return () => {
            subscribers.delete(listener);
          };
        },
      };

      const commentsPlugin = new Plugin<CommentsPluginState>({
        key: commentsPluginKey,
        state: {
          init(_config, editorState) {
            const hydrated = hydrateSerializedThreads(editorState.doc, latestSerialized, defaultColor);
            latestSerialized = hydrated.map(serializeCommentThread);
            return createPluginState(
              editorState.doc,
              hydrated,
              null,
              null,
              latestShowResolved,
              latestPolicy,
            );
          },
          apply(tr, prev, oldState, newState) {
            const meta = tr.getMeta(commentsPluginKey) as CommentsMetaAction | undefined;
            let threads = prev.threads;
            let activeThreadId = prev.activeThreadId;
            let hoveredThreadId = prev.hoveredThreadId;
            let showResolved = prev.showResolved;
            let policy = prev.policy;
            let changed = false;

            if (tr.docChanged) {
              const remapped = remapThreadsForTransaction(threads, tr, oldState.doc, newState.doc);
              if (remapped !== threads) {
                threads = remapped;
                changed = true;
              }
            }

            if (meta) {
              if (meta.type === "set-threads") {
                threads = meta.threads;
                if (meta.activeThreadId !== undefined) {
                  activeThreadId = meta.activeThreadId;
                }
                changed = true;
              } else if (meta.type === "set-active") {
                activeThreadId = meta.threadId;
                if (meta.showResolved !== undefined) {
                  showResolved = meta.showResolved;
                }
                changed = true;
              } else if (meta.type === "set-hovered") {
                hoveredThreadId = meta.threadId;
                changed = true;
              } else if (meta.type === "set-show-resolved") {
                showResolved = meta.show;
                changed = true;
              } else if (meta.type === "set-policy") {
                policy = meta.policy;
                changed = true;
              }
            } else if (
              tr.selectionSet
              && activeThreadId !== null
              && !isMarkdownEditorSilentViewTransaction(tr)
            ) {
              const origin = getMarkdownEditorTransactionOrigin(tr);
              const isExternalOrExtension =
                Boolean(tr.getMeta("y-sync$"))
                || origin === "external"
                || origin === "reset"
                || Boolean(origin?.startsWith("extension:"));
              if (!isExternalOrExtension) {
                const active = threads.find((t) => t.id === activeThreadId);
                if (
                  !active
                  || !selectionIntersectsThread(newState.selection.from, newState.selection.to, active)
                ) {
                  activeThreadId = null;
                  changed = true;
                }
              }
            }

            if (!changed) {
              return prev;
            }

            if (
              threads === prev.threads
              && activeThreadId === prev.activeThreadId
              && hoveredThreadId === prev.hoveredThreadId
              && showResolved === prev.showResolved
              && !tr.docChanged
            ) {
              return Object.freeze({
                ...prev,
                policy,
              });
            }

            return createPluginState(
              newState.doc,
              threads,
              activeThreadId,
              hoveredThreadId,
              showResolved,
              policy,
              threads === prev.threads,
            );
          },
        },
        props: {
          decorations(editorState) {
            return commentsPluginKey.getState(editorState)?.decorations ?? DecorationSet.empty;
          },
        },
      });

      const codeBlockBridgePlugin = new Plugin<readonly CodeBlockHighlightRange[]>({
        key: codeBlockHighlightsPluginKey,
        state: {
          init(_config, editorState) {
            return commentsPluginKey.getState(editorState)?.segments ?? Object.freeze([]);
          },
          apply(_tr, prev, _oldState, newState) {
            const segments = commentsPluginKey.getState(newState)?.segments ?? Object.freeze([]);
            return segments === prev ? prev : segments;
          },
        },
      });

      return {
        commands,
        // Always permit view/navigation/sync commands in read-only mode so read-only
        // viewers (`allowInReadOnly: false`) can still inspect highlights and receive Yjs sync.
        readOnlyCommands: allowInReadOnly ? true : READ_ONLY_VIEW_COMMANDS,
        state,
        plugins: [
          { id: "comments", create: () => commentsPlugin },
          { id: "code-block-highlights", after: [ids.qualify("comments")], create: () => codeBlockBridgePlugin },
        ],
        setup({ editor, view, lifecycle }) {
          attachedEditor = editor;
          attachedView = view;
          lifecycle.addCleanup(actions.subscribe(updateSelectionOverlay));

          const initialState = getPluginState(view.state);
          lastNotifiedThreads = initialState.threads;
          lastNotifiedActiveId = initialState.activeThreadId;
          lastNotifiedHoveredId = initialState.hoveredThreadId;
          lastNotifiedShowResolved = initialState.showResolved;

          const ownerDocument = view.dom.ownerDocument;
          const ownerWindow = ownerDocument.defaultView;
          let rafHandle: number | null = null;
          let lastOverlaySelection: CommentSelectionSnapshot | null = null;
          let lastActiveCheckSelection: CommentSelectionSnapshot | null = null;
          let lastOverlayCanAnnotate = canAnnotate();

          const refreshSelection = () => {
            if (lifecycle.signal.aborted || view.isDestroyed) return;
            const annotatable = canAnnotate();
            const next = annotatable
              ? resolveAnnotatableSelection(view, { trimWhitespace })
              : null;
            if (!next) {
              selectionDismissedKey = null;
            } else {
              const key = `${next.from}:${next.to}`;
              if (selectionDismissedKey && selectionDismissedKey !== key) {
                selectionDismissedKey = null;
              }
            }
            // In read-only mode ProseMirror never dispatches `tr.selectionSet`, so clear
            // `activeThreadId` when the user drags a DOM text selection outside the active thread.
            if (!view.editable) {
              const ps = getPluginState(view.state);
              const selectionForActive = next ?? (
                !annotatable && ps.activeThreadId !== null
                  ? resolveAnnotatableSelection(view, { trimWhitespace })
                  : null
              );
              if (
                ps.activeThreadId !== null
                && selectionForActive
                && !sameSelectionSnapshot(lastActiveCheckSelection, selectionForActive)
              ) {
                const active = ps.threads.find((t) => t.id === ps.activeThreadId);
                if (!active || !selectionIntersectsThread(selectionForActive.from, selectionForActive.to, active)) {
                  dispatchMeta({ type: "set-active", threadId: null });
                }
              }
              lastActiveCheckSelection = selectionForActive;
            } else {
              lastActiveCheckSelection = null;
            }

            const selectionChanged = !sameSelectionSnapshot(latestSelection, next);
            latestSelection = next;
            if (selectionChanged) {
              notifySubscribers();
            }
            const hasActiveThread = Boolean(getPluginState(view.state).activeThreadId);
            if (
              selectionChanged
              || annotatable !== lastOverlayCanAnnotate
              || !sameSelectionSnapshot(lastOverlaySelection, next)
              || hasActiveThread
            ) {
              lastOverlaySelection = next;
              lastOverlayCanAnnotate = annotatable;
              updateSelectionOverlay();
            }
          };

          const scheduleSelectionRefresh = () => {
            if (lifecycle.signal.aborted || view.isDestroyed) return;
            if (rafHandle !== null) return;
            if (ownerWindow && typeof ownerWindow.requestAnimationFrame === "function") {
              rafHandle = ownerWindow.requestAnimationFrame(() => {
                rafHandle = null;
                refreshSelection();
              });
            } else {
              queueMicrotask(refreshSelection);
            }
          };

          const handleScroll = (event: Event) => {
            const target = event.target as Element | null;
            if (
              target
              && typeof target.closest === "function"
              && target.closest(".mdw-comment-popover, .mdw-comments-panel")
            ) {
              return;
            }
            if (latestSelection || getPluginState(view.state).activeThreadId) {
              scheduleSelectionRefresh();
            }
          };

          const findHighlightEl = (target: EventTarget | null): HTMLElement | null => {
            if (!target || typeof (target as Element).closest !== "function") return null;
            const el = (target as Element).closest<HTMLElement>(".mdw-highlight[data-mdw-highlight-ids]");
            return el && view.dom.contains(el) ? el : null;
          };

          const parseIds = (el: HTMLElement): string[] => (
            (el.dataset.mdwHighlightIds ?? "")
              .split(/\s+/)
              .map((s) => s.trim())
              .filter(Boolean)
          );

          const handleClick = (event: MouseEvent) => {
            if (event.button !== 0 || view.isDestroyed) return;
            const root = view.dom.getRootNode() as Document | (ShadowRoot & {
              getSelection?: () => Selection | null;
            });
            const domSel = typeof root.getSelection === "function"
              ? root.getSelection()
              : ownerDocument.getSelection();
            if (
              domSel
              && domSel.rangeCount > 0
              && !domSel.isCollapsed
              && domSel.toString().trim().length > 0
            ) {
              return;
            }

            const el = findHighlightEl(event.target);
            if (!el) {
              if (getPluginState(view.state).activeThreadId !== null) {
                activeThreadDismissedId = null;
                dispatchMeta({ type: "set-active", threadId: null });
              }
              return;
            }
            const idsList = parseIds(el);
            if (idsList.length === 0) return;

            const ps = getPluginState(view.state);
            const coveringThreads = idsList
              .map((id) => ps.threads.find((t) => t.id === id))
              .filter((t): t is CommentThread => Boolean(t));
            if (coveringThreads.length === 0) return;

            // Smart overlap cycling: clicking an overlapped highlight when one of
            // its threads is already active cycles to the next overlapping thread.
            let chosen = coveringThreads[0]!;
            if (ps.activeThreadId && coveringThreads.length > 1) {
              const currentIdx = coveringThreads.findIndex((t) => t.id === ps.activeThreadId);
              if (currentIdx >= 0) {
                chosen = coveringThreads[(currentIdx + 1) % coveringThreads.length]!;
              }
            }

            activeThreadDismissedId = null;
            if (ps.activeThreadId === chosen.id) {
              updateSelectionOverlay();
            } else {
              dispatchMeta({ type: "set-active", threadId: chosen.id });
            }
            options.onHighlightClick?.(Object.freeze({
              id: chosen.id,
              ids: Object.freeze(coveringThreads.map((t) => t.id)),
              thread: chosen,
              threads: Object.freeze(coveringThreads),
              nativeEvent: event,
            }));
          };

          const handlePointerOver = (event: MouseEvent) => {
            if (view.isDestroyed) return;
            const el = findHighlightEl(event.target);
            const ps = getPluginState(view.state);
            if (!el) {
              if (ps.hoveredThreadId !== null) {
                dispatchMeta({ type: "set-hovered", threadId: null });
                options.onHighlightHover?.(Object.freeze({
                  id: null,
                  ids: Object.freeze([]),
                  thread: null,
                  hovering: false,
                  nativeEvent: event,
                }));
              }
              return;
            }
            const idsList = parseIds(el);
            const primary = idsList[0] ?? null;
            if (primary === ps.hoveredThreadId) return;
            dispatchMeta({ type: "set-hovered", threadId: primary });
            const thread = primary ? ps.threads.find((t) => t.id === primary) ?? null : null;
            options.onHighlightHover?.(Object.freeze({
              id: primary,
              ids: Object.freeze(idsList),
              thread,
              hovering: Boolean(primary),
              nativeEvent: event,
            }));
          };

          const handlePointerLeave = (event: MouseEvent) => {
            if (view.isDestroyed) return;
            const ps = getPluginState(view.state);
            if (ps.hoveredThreadId !== null) {
              dispatchMeta({ type: "set-hovered", threadId: null });
              options.onHighlightHover?.(Object.freeze({
                id: null,
                ids: Object.freeze([]),
                thread: null,
                hovering: false,
                nativeEvent: event,
              }));
            }
          };

          // Single deduplicated state sync for ProseMirror doc edits, reconciles, and resets.
          const stopEditorState = editor.subscribe("state", () => {
            if (lifecycle.signal.aborted || view.isDestroyed) return;
            syncNotifications(getPluginState(view.state));
            scheduleSelectionRefresh();
          });

          ownerDocument.addEventListener("selectionchange", scheduleSelectionRefresh);
          view.dom.addEventListener("pointerup", scheduleSelectionRefresh);
          view.dom.addEventListener("keyup", scheduleSelectionRefresh);
          view.dom.addEventListener("click", handleClick);
          view.dom.addEventListener("mouseover", handlePointerOver);
          view.dom.addEventListener("mouseleave", handlePointerLeave);
          ownerWindow?.addEventListener("scroll", handleScroll, true);
          ownerWindow?.addEventListener("resize", scheduleSelectionRefresh);

          lifecycle.addCleanup(() => {
            if (rafHandle !== null && ownerWindow && typeof ownerWindow.cancelAnimationFrame === "function") {
              ownerWindow.cancelAnimationFrame(rafHandle);
              rafHandle = null;
            }
            stopEditorState();
            ownerDocument.removeEventListener("selectionchange", scheduleSelectionRefresh);
            view.dom.removeEventListener("pointerup", scheduleSelectionRefresh);
            view.dom.removeEventListener("keyup", scheduleSelectionRefresh);
            view.dom.removeEventListener("click", handleClick);
            view.dom.removeEventListener("mouseover", handlePointerOver);
            view.dom.removeEventListener("mouseleave", handlePointerLeave);
            ownerWindow?.removeEventListener("scroll", handleScroll, true);
            ownerWindow?.removeEventListener("resize", scheduleSelectionRefresh);
            renderActionCleanup?.();
            renderActionCleanup = null;
            subscribers.clear();
            attachedView = null;
            attachedEditor = null;
          });
        },
      } satisfies MarkdownEditorExtensionRuntime<
        CommentActions,
        CommentsCommands,
        CommentsState
      >;
    },
  });
}
