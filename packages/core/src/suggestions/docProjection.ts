import {
  Fragment,
  type Mark,
  type MarkType,
  type Node as ProseMirrorNode,
  type Schema,
} from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import {
  sanitizeSuggestionColor,
  type SuggestionAuthor,
  type SuggestionMarkdownMode,
  type SuggestionRecord,
  type SuggestionSpan,
} from "./types";

export const SUGGESTION_INSERT_MARK = "suggestion_insert" as const;
export const SUGGESTION_DELETE_MARK = "suggestion_delete" as const;

export function getSuggestionMarkTypes(schema: Schema): Readonly<{
  insertMark: MarkType | null;
  deleteMark: MarkType | null;
}> {
  return {
    insertMark: schema.marks[SUGGESTION_INSERT_MARK] ?? null,
    deleteMark: schema.marks[SUGGESTION_DELETE_MARK] ?? null,
  };
}

function readMarkAuthor(mark: Mark): SuggestionAuthor {
  const name = typeof mark.attrs.authorName === "string" && mark.attrs.authorName.trim()
    ? mark.attrs.authorName.trim()
    : "Reviewer";
  const id = typeof mark.attrs.authorId === "string" && mark.attrs.authorId.trim()
    ? mark.attrs.authorId.trim()
    : undefined;
  const color = sanitizeSuggestionColor(mark.attrs.authorColor) ?? undefined;
  return Object.freeze({
    ...(id ? { id } : {}),
    name,
    ...(color ? { color } : {}),
  });
}

/**
 * Scan a ProseMirror document and group all `suggestion_insert` and
 * `suggestion_delete` marks by suggestion `id` in document order.
 */
export function collectSuggestionsFromDoc(doc: ProseMirrorNode): readonly SuggestionRecord[] {
  const insertType = doc.type.schema.marks[SUGGESTION_INSERT_MARK];
  const deleteType = doc.type.schema.marks[SUGGESTION_DELETE_MARK];
  if (!insertType && !deleteType) {
    return Object.freeze([]);
  }

  type MutableGroup = {
    id: string;
    author: SuggestionAuthor;
    createdAt: number;
    spans: SuggestionSpan[];
    insertedParts: string[];
    deletedParts: string[];
    from: number;
    to: number;
  };

  const groups = new Map<string, MutableGroup>();
  const order: string[] = [];

  doc.descendants((node, pos) => {
    if (!node.isInline || node.marks.length === 0) return true;
    const insertMark = insertType ? insertType.isInSet(node.marks) : null;
    const deleteMark = deleteType ? deleteType.isInSet(node.marks) : null;
    const mark = insertMark ?? deleteMark;
    if (!mark) return true;

    const kind: "insert" | "delete" = insertMark ? "insert" : "delete";
    const id = typeof mark.attrs.id === "string" && mark.attrs.id.trim()
      ? mark.attrs.id.trim()
      : `sug_${pos}`;
    const spanFrom = pos;
    const spanTo = pos + node.nodeSize;
    const text = node.isText
      ? (node.text ?? "")
      : node.type.name === "mention"
        ? `@${String(node.attrs.handle || node.attrs.id || "")}`
        : node.type.name === "hard_break"
          ? "↵"
          : node.type.name === "image"
            ? "[image]"
            : typeof node.attrs.source === "string" && node.attrs.source
              ? node.attrs.source
              : "";

    let group = groups.get(id);
    if (!group) {
      const rawCreated = Number(mark.attrs.createdAt);
      group = {
        id,
        author: readMarkAuthor(mark),
        createdAt: Number.isFinite(rawCreated) && rawCreated > 0 ? rawCreated : 0,
        spans: [],
        insertedParts: [],
        deletedParts: [],
        from: spanFrom,
        to: spanTo,
      };
      groups.set(id, group);
      order.push(id);
    } else {
      group.from = Math.min(group.from, spanFrom);
      group.to = Math.max(group.to, spanTo);
    }

    const lastSpan = group.spans[group.spans.length - 1];
    const contiguous = Boolean(lastSpan && lastSpan.kind === kind && lastSpan.to === spanFrom);
    if (contiguous && lastSpan) {
      group.spans[group.spans.length - 1] = Object.freeze({
        from: lastSpan.from,
        to: spanTo,
        kind,
        text: lastSpan.text + text,
      });
    } else {
      group.spans.push(Object.freeze({ from: spanFrom, to: spanTo, kind, text }));
    }

    if (kind === "insert") {
      if (!contiguous && group.insertedParts.length > 0 && text) {
        group.insertedParts.push(" ");
      }
      group.insertedParts.push(text);
    } else {
      if (!contiguous && group.deletedParts.length > 0 && text) {
        group.deletedParts.push(" ");
      }
      group.deletedParts.push(text);
    }

    return false;
  });

  if (order.length === 0) {
    return Object.freeze([]);
  }

  return Object.freeze(
    order.map((id) => {
      const g = groups.get(id)!;
      const insertedText = g.insertedParts.join("");
      const deletedText = g.deletedParts.join("");
      const hasInsert = g.spans.some((s) => s.kind === "insert");
      const hasDelete = g.spans.some((s) => s.kind === "delete");
      const kind = hasInsert && hasDelete ? "replace" : hasInsert ? "insert" : "delete";
      return Object.freeze({
        id: g.id,
        kind,
        author: g.author,
        createdAt: g.createdAt,
        insertedText,
        deletedText,
        from: g.from,
        to: g.to,
        spans: Object.freeze(g.spans),
      });
    }),
  );
}

function docHasAnySuggestionMarks(doc: ProseMirrorNode, insertType: MarkType | null, deleteType: MarkType | null): boolean {
  let found = false;
  doc.descendants((node) => {
    if (found) return false;
    if (node.isInline && node.marks.length > 0) {
      if ((insertType && insertType.isInSet(node.marks)) || (deleteType && deleteType.isInSet(node.marks))) {
        found = true;
        return false;
      }
    }
    return true;
  });
  return found;
}

/**
 * Project a ProseMirror document for clean Markdown serialization without
 * mutating editor state:
 * - `"original"`: drops unaccepted `suggestion_insert` nodes and unwraps `suggestion_delete`.
 * - `"accepted"`: drops unaccepted `suggestion_delete` nodes and unwraps `suggestion_insert`.
 */
export function projectDocWithoutSuggestions(
  doc: ProseMirrorNode,
  mode: SuggestionMarkdownMode = "original",
): ProseMirrorNode {
  const schema = doc.type.schema;
  const insertType = schema.marks[SUGGESTION_INSERT_MARK] ?? null;
  const deleteType = schema.marks[SUGGESTION_DELETE_MARK] ?? null;
  if (!insertType && !deleteType) {
    return doc;
  }
  if (!docHasAnySuggestionMarks(doc, insertType, deleteType)) {
    return doc;
  }

  const dropMark = mode === "original" ? insertType : deleteType;
  const stripMark = mode === "original" ? deleteType : insertType;

  const transformFragment = (fragment: Fragment): Fragment => {
    const out: ProseMirrorNode[] = [];
    let changed = false;

    for (let i = 0; i < fragment.childCount; i += 1) {
      const child = fragment.child(i);
      if (child.isInline) {
        if (dropMark && dropMark.isInSet(child.marks)) {
          changed = true;
          continue;
        }
        if (stripMark && stripMark.isInSet(child.marks)) {
          changed = true;
          out.push(child.mark(stripMark.removeFromSet(child.marks)));
          continue;
        }
        out.push(child);
        continue;
      }

      if (child.childCount > 0) {
        const nextContent = transformFragment(child.content);
        if (nextContent !== child.content) {
          changed = true;
          out.push(child.copy(nextContent));
          continue;
        }
      }
      out.push(child);
    }

    return changed ? Fragment.fromArray(out) : fragment;
  };

  const projected = transformFragment(doc.content);
  return projected === doc.content ? doc : doc.copy(projected);
}

type MarkOp = Readonly<{
  from: number;
  to: number;
  kind: "insert" | "delete";
}>;

function collectOps(doc: ProseMirrorNode, targetId: string | null): readonly MarkOp[] {
  const insertType = doc.type.schema.marks[SUGGESTION_INSERT_MARK];
  const deleteType = doc.type.schema.marks[SUGGESTION_DELETE_MARK];
  if (!insertType && !deleteType) return [];

  const ops: MarkOp[] = [];
  doc.descendants((node, pos) => {
    if (!node.isInline || node.marks.length === 0) return true;
    const ins = insertType ? insertType.isInSet(node.marks) : null;
    const del = deleteType ? deleteType.isInSet(node.marks) : null;
    const mark = ins ?? del;
    if (!mark) return true;

    const id = typeof mark.attrs.id === "string" && mark.attrs.id.trim()
      ? mark.attrs.id.trim()
      : `sug_${pos}`;
    if (targetId !== null && id !== targetId) return true;

    const from = pos;
    const to = pos + node.nodeSize;
    const kind: "insert" | "delete" = ins ? "insert" : "delete";
    const last = ops[ops.length - 1];
    if (last && last.kind === kind && last.to === from) {
      ops[ops.length - 1] = { from: last.from, to, kind };
    } else {
      ops.push({ from, to, kind });
    }
    return false;
  });
  return ops;
}

/**
 * Build a single atomic, undoable ProseMirror transaction that accepts either
 * one suggestion (`targetId`) or all pending suggestions (`targetId === null`).
 */
export function buildAcceptSuggestionsTransaction(
  state: EditorState,
  targetId: string | null,
): Transaction | null {
  const { insertMark, deleteMark } = getSuggestionMarkTypes(state.schema);
  const ops = collectOps(state.doc, targetId);
  if (ops.length === 0) return null;

  const tr = state.tr;
  // Walk in reverse document order so deletions never invalidate earlier positions.
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    const op = ops[i]!;
    if (op.kind === "insert" && insertMark) {
      tr.removeMark(op.from, op.to, insertMark);
    } else if (op.kind === "delete" && deleteMark) {
      tr.delete(op.from, op.to);
    }
  }
  return tr;
}

/**
 * Build a single atomic, undoable ProseMirror transaction that rejects either
 * one suggestion (`targetId`) or all pending suggestions (`targetId === null`).
 */
export function buildRejectSuggestionsTransaction(
  state: EditorState,
  targetId: string | null,
): Transaction | null {
  const { insertMark, deleteMark } = getSuggestionMarkTypes(state.schema);
  const ops = collectOps(state.doc, targetId);
  if (ops.length === 0) return null;

  const tr = state.tr;
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    const op = ops[i]!;
    if (op.kind === "insert" && insertMark) {
      tr.delete(op.from, op.to);
    } else if (op.kind === "delete" && deleteMark) {
      tr.removeMark(op.from, op.to, deleteMark);
    }
  }
  return tr;
}
