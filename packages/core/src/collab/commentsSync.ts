import * as Y from "yjs";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "y-prosemirror";
import type { MarkdownEditor } from "../editorApi";
import type { MarkdownEditorExtension } from "../extension-api";
import {
  buildDocTextIndex,
  reanchorQuoteInDoc,
  sanitizeHighlightColor,
} from "../comments/anchor";
import type {
  CommentAuthor,
  CommentMessage,
  CommentQuote,
  CommentThread,
  CommentsCommands,
  CommentsState,
} from "../comments/types";

export type YjsCommentsSyncOptions = Readonly<{
  /** Shared `Y.Map` name inside `doc`. Default: `"markora-comments"`. */
  mapName?: string;
  /** Shared `Y.XmlFragment` name used by `createCollabExtension`. Default: `"prosemirror"`. */
  field?: string;
}>;

export type YjsCommentsSyncHandle = Readonly<{
  /** Disconnect Yjs listeners cleanly without destroying the shared `Y.Doc`. */
  destroy(): void;
}>;

const DEFAULT_MAP_NAME = "markora-comments";
const DEFAULT_FIELD_NAME = "prosemirror";
const SYNC_ORIGIN = Symbol("markora-yjs-comments-sync");

function sameAuthor(a: CommentAuthor, b: CommentAuthor): boolean {
  return (
    a.name === b.name
    && a.id === b.id
    && a.color === b.color
    && a.avatar === b.avatar
  );
}

function sameMessage(a: CommentMessage, b: CommentMessage): boolean {
  return (
    a.id === b.id
    && a.body === b.body
    && a.createdAt === b.createdAt
    && a.updatedAt === b.updatedAt
    && sameAuthor(a.author, b.author)
  );
}

function sameQuote(a: CommentQuote, b: CommentQuote): boolean {
  return a.text === b.text && a.textBefore === b.textBefore && a.textAfter === b.textAfter;
}

/** Compare only the fields persisted in Yjs (ignoring transient local from/to/orphaned shifts). */
function sameThreadSyncPayload(a: CommentThread, b: CommentThread): boolean {
  if (
    a.id !== b.id
    || a.status !== b.status
    || a.color !== b.color
    || !sameQuote(a.quote, b.quote)
    || a.comments.length !== b.comments.length
  ) {
    return false;
  }
  for (let i = 0; i < a.comments.length; i += 1) {
    if (!sameMessage(a.comments[i]!, b.comments[i]!)) {
      return false;
    }
  }
  return true;
}

function sameThreadLocalView(a: CommentThread, b: CommentThread): boolean {
  return (
    sameThreadSyncPayload(a, b)
    && a.orphaned === b.orphaned
    && a.from === b.from
    && a.to === b.to
  );
}

function sameListBy(
  left: readonly CommentThread[],
  right: readonly CommentThread[],
  eq: (a: CommentThread, b: CommentThread) => boolean,
): boolean {
  if (left.length !== right.length) return false;
  const byId = new Map<string, CommentThread>();
  for (const t of left) byId.set(t.id, t);
  for (const t of right) {
    const other = byId.get(t.id);
    if (!other || !eq(other, t)) return false;
  }
  return true;
}

function normalizeMessage(raw: unknown): CommentMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== "string" || !rec.id || typeof rec.body !== "string") return null;
  const rawAuthor = (rec.author && typeof rec.author === "object"
    ? rec.author
    : {}) as Record<string, unknown>;
  const author: CommentAuthor = Object.freeze({
    name: typeof rawAuthor.name === "string" && rawAuthor.name.trim()
      ? rawAuthor.name.trim()
      : "Anonymous",
    ...(typeof rawAuthor.id === "string" && rawAuthor.id.trim() ? { id: rawAuthor.id.trim() } : {}),
    ...(typeof rawAuthor.color === "string" && rawAuthor.color.trim() ? { color: rawAuthor.color.trim() } : {}),
    ...(typeof rawAuthor.avatar === "string" && rawAuthor.avatar.trim() ? { avatar: rawAuthor.avatar.trim() } : {}),
  });
  return Object.freeze({
    id: rec.id,
    author,
    body: rec.body,
    createdAt: typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt)
      ? rec.createdAt
      : Date.now(),
    ...(typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt)
      ? { updatedAt: rec.updatedAt }
      : {}),
  });
}

function encodeRelativePos(
  doc: Y.Doc,
  editor: MarkdownEditor,
  fragment: Y.XmlFragment,
  pos: number,
  assoc: 0 | -1,
): Record<string, unknown> | null {
  try {
    const syncState = ySyncPluginKey.getState(editor.view.state) as
      | { binding?: { mapping: Map<Y.AbstractType<unknown>, unknown> } }
      | undefined;
    if (!syncState?.binding) return null;
    const rel = absolutePositionToRelativePosition(
      pos,
      fragment,
      syncState.binding.mapping as never,
    );
    if (!rel) return null;
    // `y-prosemirror` emits right-biased `assoc = 0`. For the end of a highlight
    // (`relTo`), re-anchor with left-biased `assoc = -1` so typing immediately
    // after the highlight never expands it across newly typed text.
    if (assoc < 0) {
      const abs = Y.createAbsolutePositionFromRelativePosition(rel, doc);
      if (abs) {
        const leftBiased = Y.createRelativePositionFromTypeIndex(abs.type, abs.index, -1);
        return Y.relativePositionToJSON(leftBiased) as Record<string, unknown>;
      }
    }
    return Y.relativePositionToJSON(rel) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function decodeRelativePos(
  doc: Y.Doc,
  editor: MarkdownEditor,
  fragment: Y.XmlFragment,
  raw: unknown,
): number | null {
  if (!raw || typeof raw !== "object") return null;
  try {
    const syncState = ySyncPluginKey.getState(editor.view.state) as
      | { binding?: { mapping: Map<Y.AbstractType<unknown>, unknown> } }
      | undefined;
    if (!syncState?.binding) return null;
    const rel = Y.createRelativePositionFromJSON(raw);
    const abs = relativePositionToAbsolutePosition(
      doc,
      fragment,
      rel,
      syncState.binding.mapping as never,
    );
    if (typeof abs === "number" && Number.isInteger(abs) && abs >= 0) {
      return Math.min(editor.view.state.doc.content.size, abs);
    }
  } catch {
    return null;
  }
  return null;
}

/** Stable, JSON-compatible endpoints for externally stored annotations. */
export type YjsRange = Readonly<{ from: Record<string, unknown>; to: Record<string, unknown> }>;

export function encodeYjsRange(
  doc: Y.Doc, editor: MarkdownEditor, range: { from: number; to: number }, field = DEFAULT_FIELD_NAME,
): YjsRange | null {
  if (editor.isDestroyed || range.from < 0 || range.to <= range.from || range.to > editor.view.state.doc.content.size) return null;
  const fragment = doc.getXmlFragment(field);
  const from = encodeRelativePos(doc, editor, fragment, range.from, 0);
  const to = encodeRelativePos(doc, editor, fragment, range.to, -1);
  return from && to ? { from, to } : null;
}

export function resolveYjsRange(
  doc: Y.Doc, editor: MarkdownEditor, range: YjsRange, field = DEFAULT_FIELD_NAME,
): { from: number; to: number } | null {
  if (editor.isDestroyed) return null;
  const fragment = doc.getXmlFragment(field);
  const from = decodeRelativePos(doc, editor, fragment, range.from);
  const to = decodeRelativePos(doc, editor, fragment, range.to);
  return from !== null && to !== null && from < to ? { from, to } : null;
}

/**
 * Synchronize `markora/comments` threads and anchors live across collaborators
 * via a shared `Y.Doc`.
 *
 * Uses delta-driven per-thread nested `Y.Map`s + a nested `messages` `Y.Map`
 * so concurrent threads and concurrent replies merge without data loss, and
 * stores both left/right-biased `Y.RelativePosition` anchors and portable
 * `CommentQuote` fallbacks. Works seamlessly in both editing and read-only modes.
 */
export function createYjsCommentsSync(
  doc: Y.Doc,
  editor: MarkdownEditor,
  comments: MarkdownEditorExtension<CommentsCommands, CommentsState, unknown>,
  options: YjsCommentsSyncOptions = {},
): YjsCommentsSyncHandle {
  const mapName = options.mapName ?? DEFAULT_MAP_NAME;
  const fieldName = options.field ?? DEFAULT_FIELD_NAME;
  const yThreads = doc.getMap<Y.Map<unknown>>(mapName);
  const fragment = doc.getXmlFragment(fieldName);
  const api = editor.extensions.get(comments);

  let destroyed = false;
  let applyingFromYjs = false;
  let writingToYjs = false;
  let pullScheduled = false;
  let remoteYjsTransactionDepth = 0;
  let lastSyncedThreads: readonly CommentThread[] = Object.freeze([]);

  const isRemoteDocTransaction = (tr: Y.Transaction): boolean =>
    tr.origin !== SYNC_ORIGIN && tr.origin !== ySyncPluginKey;

  const handleBeforeDocTransaction = (tr: Y.Transaction) => {
    if (isRemoteDocTransaction(tr)) {
      remoteYjsTransactionDepth += 1;
    }
  };

  const handleAfterDocTransaction = (tr: Y.Transaction) => {
    if (isRemoteDocTransaction(tr) && remoteYjsTransactionDepth > 0) {
      remoteYjsTransactionDepth -= 1;
    }
  };

  doc.on("beforeTransaction", handleBeforeDocTransaction);
  doc.on("afterTransaction", handleAfterDocTransaction);

  const readYjsThreads = (): readonly CommentThread[] => {
    if (editor.isDestroyed || editor.view.isDestroyed) {
      return Object.freeze([]);
    }
    const pmDoc = editor.view.state.doc;
    let sharedIndex: ReturnType<typeof buildDocTextIndex> | null = null;
    const getIndex = () => {
      if (!sharedIndex) sharedIndex = buildDocTextIndex(pmDoc);
      return sharedIndex;
    };

    const result: CommentThread[] = [];
    yThreads.forEach((entry, id) => {
      if (!(entry instanceof Y.Map)) return;
      const rawQuote = entry.get("quote") as Partial<CommentQuote> | undefined;
      if (!rawQuote || typeof rawQuote.text !== "string") return;

      const quote: CommentQuote = Object.freeze({
        text: rawQuote.text,
        textBefore: typeof rawQuote.textBefore === "string" ? rawQuote.textBefore : "",
        textAfter: typeof rawQuote.textAfter === "string" ? rawQuote.textAfter : "",
      });
      const rawOffset = entry.get("offsetHint");
      const offsetHint = typeof rawOffset === "number" && Number.isFinite(rawOffset)
        ? rawOffset
        : undefined;

      // Prefer Y.RelativePosition when bound; fall back to portable text-quote matching.
      const relFrom = decodeRelativePos(doc, editor, fragment, entry.get("relFrom"));
      const relTo = decodeRelativePos(doc, editor, fragment, entry.get("relTo"));

      let from = 0;
      let to = 0;
      let orphaned = true;
      let resolvedOffsetHint = offsetHint;

      if (relFrom !== null && relTo !== null && relTo > relFrom) {
        const slice = pmDoc.textBetween(relFrom, relTo, "\n");
        if (slice.trim().length > 0) {
          from = relFrom;
          to = relTo;
          orphaned = false;
        }
      }

      if (orphaned) {
        const match = reanchorQuoteInDoc(pmDoc, quote, {
          offsetHint,
          index: getIndex(),
        });
        if (match) {
          from = match.from;
          to = match.to;
          resolvedOffsetHint = match.offsetHint;
          orphaned = false;
        }
      }

      const rawMessages = entry.get("messages");
      const messages: CommentMessage[] = [];
      if (rawMessages instanceof Y.Map) {
        rawMessages.forEach((val) => {
          const msg = normalizeMessage(val);
          if (msg) messages.push(msg);
        });
      } else if (Array.isArray(rawMessages)) {
        for (const val of rawMessages) {
          const msg = normalizeMessage(val);
          if (msg) messages.push(msg);
        }
      }
      messages.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

      const rawCreated = entry.get("createdAt");
      const createdAt = typeof rawCreated === "number" && Number.isFinite(rawCreated)
        ? rawCreated
        : Date.now();
      const rawUpdated = entry.get("updatedAt");
      const updatedAt = typeof rawUpdated === "number" && Number.isFinite(rawUpdated)
        ? rawUpdated
        : createdAt;
      const rawMeta = entry.get("metadata");

      result.push(Object.freeze({
        id,
        from,
        to,
        quote,
        ...(resolvedOffsetHint !== undefined ? { offsetHint: resolvedOffsetHint } : {}),
        orphaned,
        color: sanitizeHighlightColor(entry.get("color"), "yellow"),
        status: entry.get("status") === "resolved" ? "resolved" : "open",
        comments: Object.freeze(messages),
        createdAt,
        updatedAt,
        ...(rawMeta && typeof rawMeta === "object" && !Array.isArray(rawMeta)
          ? { metadata: Object.freeze({ ...(rawMeta as Record<string, unknown>) }) }
          : {}),
      }));
    });

    return Object.freeze(result);
  };

  const pullFromYjs = () => {
    if (destroyed || writingToYjs || editor.isDestroyed || editor.view.isDestroyed) return;
    const remote = readYjsThreads();
    const local = api.state.getThreads({ status: "all", includeOrphaned: true });
    if (sameListBy(local, remote, sameThreadLocalView)) {
      lastSyncedThreads = local;
      return;
    }
    applyingFromYjs = true;
    try {
      api.commands.replaceThreads(remote);
      lastSyncedThreads = api.state.getThreads({ status: "all", includeOrphaned: true });
    } finally {
      applyingFromYjs = false;
    }
  };

  /**
   * Apply ONLY the explicit local delta (`prevThreads -> nextThreads`) into `yThreads`
   * so unpulled concurrent remote threads or replies in `yThreads` are NEVER deleted
   * or clobbered during combined fragment + comments Yjs updates.
   */
  const pushDeltaToYjs = (
    prevThreads: readonly CommentThread[],
    nextThreads: readonly CommentThread[],
  ) => {
    if (destroyed || applyingFromYjs || editor.isDestroyed || editor.view.isDestroyed) return;

    const prevById = new Map<string, CommentThread>();
    for (const t of prevThreads) prevById.set(t.id, t);
    const nextById = new Map<string, CommentThread>();
    for (const t of nextThreads) nextById.set(t.id, t);

    writingToYjs = true;
    try {
      doc.transact(() => {
        // 1. Delete only threads that actually existed in `prevThreads` and were removed locally.
        for (const prevId of prevById.keys()) {
          if (!nextById.has(prevId) && yThreads.has(prevId)) {
            yThreads.delete(prevId);
          }
        }

        // 2. Insert new threads and patch only changed fields/messages on existing threads.
        for (const thread of nextThreads) {
          const prev = prevById.get(thread.id);
          if (prev && sameThreadSyncPayload(prev, thread)) {
            continue;
          }

          let yEntry = yThreads.get(thread.id);
          const isNew = !(yEntry instanceof Y.Map);
          if (!yEntry || !(yEntry instanceof Y.Map)) {
            yEntry = new Y.Map<unknown>();
            yThreads.set(thread.id, yEntry);
          }

          if (isNew || !prev || prev.status !== thread.status) {
            yEntry.set("status", thread.status);
          }
          if (isNew || !prev || prev.color !== thread.color) {
            yEntry.set("color", thread.color);
          }
          if (isNew) {
            yEntry.set("createdAt", thread.createdAt);
          }
          if (isNew || !prev || prev.updatedAt !== thread.updatedAt) {
            yEntry.set("updatedAt", thread.updatedAt);
          }
          if (isNew || !prev || !sameQuote(prev.quote, thread.quote)) {
            yEntry.set("quote", {
              text: thread.quote.text,
              textBefore: thread.quote.textBefore,
              textAfter: thread.quote.textAfter,
            });
          }
          if (
            thread.offsetHint !== undefined
            && (isNew || !prev || prev.offsetHint !== thread.offsetHint)
          ) {
            yEntry.set("offsetHint", thread.offsetHint);
          }

          if (!thread.orphaned && thread.to > thread.from) {
            const needsRelPos = isNew || !yEntry.get("relFrom") || !yEntry.get("relTo");
            if (needsRelPos) {
              const relFrom = encodeRelativePos(doc, editor, fragment, thread.from, 0);
              const relTo = encodeRelativePos(doc, editor, fragment, thread.to, -1);
              if (relFrom && relTo) {
                yEntry.set("relFrom", relFrom);
                yEntry.set("relTo", relTo);
              }
            }
          }

          if (thread.metadata !== undefined && isNew) {
            yEntry.set("metadata", { ...thread.metadata });
          }

          // Delta-patch nested `messages` Y.Map so concurrent remote replies survive untouched!
          let yMessages = yEntry.get("messages");
          if (!(yMessages instanceof Y.Map)) {
            yMessages = new Y.Map<CommentMessage>();
            yEntry.set("messages", yMessages);
          }
          const msgMap = yMessages as Y.Map<CommentMessage>;

          const prevMsgsById = new Map<string, CommentMessage>();
          if (prev) {
            for (const m of prev.comments) prevMsgsById.set(m.id, m);
          }
          const nextMsgsById = new Map<string, CommentMessage>();
          for (const m of thread.comments) nextMsgsById.set(m.id, m);

          for (const prevMsgId of prevMsgsById.keys()) {
            if (!nextMsgsById.has(prevMsgId) && msgMap.has(prevMsgId)) {
              msgMap.delete(prevMsgId);
            }
          }

          for (const msg of thread.comments) {
            const prevMsg = prevMsgsById.get(msg.id);
            if (isNew || !prevMsg || !sameMessage(prevMsg, msg)) {
              msgMap.set(msg.id, {
                id: msg.id,
                author: { ...msg.author },
                body: msg.body,
                createdAt: msg.createdAt,
                ...(msg.updatedAt !== undefined ? { updatedAt: msg.updatedAt } : {}),
              });
            }
          }
        }
      }, SYNC_ORIGIN);
    } finally {
      writingToYjs = false;
    }
  };

  const schedulePull = () => {
    if (destroyed || pullScheduled) return;
    pullScheduled = true;
    queueMicrotask(() => {
      pullScheduled = false;
      pullFromYjs();
    });
  };

  const handleYThreadsDeep = (_events: Y.YEvent<Y.AbstractType<unknown>>[], tr: Y.Transaction) => {
    if (destroyed || tr.origin === SYNC_ORIGIN) return;
    pullFromYjs();
  };

  // Re-resolve threads when remote fragment hydration arrives after `yThreads`
  // (only on remote/non-local fragment updates, coalesced via microtask).
  const handleFragmentChange = (_events: Y.YEvent<Y.AbstractType<unknown>>[], tr: Y.Transaction) => {
    if (destroyed || writingToYjs || applyingFromYjs || editor.isDestroyed || editor.view.isDestroyed) {
      return;
    }
    if (tr.origin === ySyncPluginKey) return;
    if (yThreads.size === 0) return;
    const local = api.state.getThreads({ status: "all", includeOrphaned: true });
    if (local.length !== yThreads.size || local.some((t) => t.orphaned)) {
      schedulePull();
    }
  };

  yThreads.observeDeep(handleYThreadsDeep);
  fragment.observeDeep(handleFragmentChange);

  const initialLocal = api.state.getThreads({ status: "all", includeOrphaned: true });
  if (yThreads.size > 0) {
    pullFromYjs();
  } else if (initialLocal.length > 0) {
    lastSyncedThreads = initialLocal;
    pushDeltaToYjs(Object.freeze([]), initialLocal);
  } else {
    lastSyncedThreads = initialLocal;
  }

  const unsubscribeComments = api.state.subscribe((snapshot) => {
    if (destroyed || applyingFromYjs || editor.isDestroyed || editor.view.isDestroyed) return;
    if (sameListBy(lastSyncedThreads, snapshot.threads, sameThreadSyncPayload)) {
      // Pure local position shift (`from`/`to`) without payload changes:
      // keep baseline up to date without spamming Yjs.
      return;
    }
    const prev = lastSyncedThreads;
    lastSyncedThreads = snapshot.threads;
    // Do not echo locally recomputed quote/offset changes caused by an active remote
    // Yjs doc transaction back into Yjs (the authoring peer writes its own update once).
    if (remoteYjsTransactionDepth > 0) {
      return;
    }
    pushDeltaToYjs(prev, snapshot.threads);
  });

  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      doc.off("beforeTransaction", handleBeforeDocTransaction);
      doc.off("afterTransaction", handleAfterDocTransaction);
      unsubscribeComments();
      yThreads.unobserveDeep(handleYThreadsDeep);
      fragment.unobserveDeep(handleFragmentChange);
    },
  });
}
