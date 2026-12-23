import * as Y from "yjs";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "y-prosemirror";
import type { Awareness } from "y-protocols/awareness";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import {
  Plugin,
  codeBlockRemoteCursorsPluginKey,
  type CodeBlockRemoteCursor,
  type EditorState,
  type Plugin as ProseMirrorPlugin,
} from "../extension-api";
import { getEditorRootActiveElement } from "../editorDom";
import { setMarkdownEditorSilentViewTransaction } from "../transactionOrigin";
import {
  extractUserFromAwarenessState,
  pickCollabColor,
  pickCollabContrastColor,
  sanitizeCollabColor,
  type CollabUser,
} from "./colors";
import { setLocalAwarenessField } from "./transports";

export type CollabCursorLabelBehavior = "auto" | "always" | "hover";

export type CollabCursorOptions = Readonly<{
  /** Custom DOM factory for outer ProseMirror remote cursor carets. */
  renderCursor?: (user: CollabUser, clientId: number) => HTMLElement;
  /** Render remote collaborator carets & selections inside active CodeMirror code blocks. Default: true. */
  showCodeBlockCursors?: boolean;
  /**
   * Controls when a remote collaborator's floating name badge is displayed above
   * their cursor:
   * - `"auto"` (default): shows when the peer moves or edits, then fades out
   *   after `labelFadeDelayMs` of inactivity (hovering the cursor cap reveals it).
   * - `"always"`: keeps the name badge permanently visible.
   * - `"hover"`: shows the name badge only while hovered.
   */
  labelBehavior?: CollabCursorLabelBehavior;
  /** Idle delay in milliseconds before fading the name badge in `"auto"` mode. Default: 2400. */
  labelFadeDelayMs?: number;
  /** Filter which remote awareness states render cursors. */
  awarenessStateFilter?: (
    currentClientId: number,
    userClientId: number,
    state: Record<string, unknown>,
  ) => boolean;
}>;

export type ResolvedRemoteCursor = Readonly<{
  cursor: CodeBlockRemoteCursor;
  user: CollabUser;
}>;

export type CursorActivityTracker = Readonly<{
  syncFromAwareness(): void;
  isLabelVisible(clientId: number): boolean;
  subscribe(listener: () => void): () => void;
  destroy(): void;
}>;

export function createCursorActivityTracker(options: Readonly<{
  awareness: Awareness;
  localClientId: number;
  cursorStateField: string;
  labelBehavior: CollabCursorLabelBehavior;
  labelFadeDelayMs: number;
}>): CursorActivityTracker {
  type Entry = {
    fingerprint: string;
    active: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  };
  const entries = new Map<number, Entry>();
  const listeners = new Set<() => void>();
  let destroyed = false;

  const notify = () => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  const clearEntryTimer = (entry: Entry) => {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  };

  const syncFromAwareness = () => {
    if (destroyed) return;
    const seen = new Set<number>();

    options.awareness.getStates().forEach((rawState, clientId) => {
      if (clientId === options.localClientId) return;
      if (!rawState || typeof rawState !== "object") return;
      const rawCursor = (rawState as Record<string, unknown>)[options.cursorStateField];
      if (!rawCursor || typeof rawCursor !== "object") return;

      seen.add(clientId);
      let fingerprint = "";
      try {
        fingerprint = JSON.stringify(rawCursor);
      } catch {
        fingerprint = String(Date.now());
      }

      const existing = entries.get(clientId);
      if (existing && existing.fingerprint === fingerprint) {
        return;
      }

      if (existing) {
        clearEntryTimer(existing);
      }

      const active = options.labelBehavior !== "hover";
      const entry: Entry = { fingerprint, active, timer: null };
      entries.set(clientId, entry);

      if (options.labelBehavior === "auto" && options.labelFadeDelayMs >= 0) {
        entry.timer = setTimeout(() => {
          entry.timer = null;
          if (destroyed) return;
          entry.active = false;
          notify();
        }, options.labelFadeDelayMs);
      }
    });

    for (const [clientId, entry] of [...entries]) {
      if (!seen.has(clientId)) {
        clearEntryTimer(entry);
        entries.delete(clientId);
      }
    }
  };

  return Object.freeze({
    syncFromAwareness,
    isLabelVisible(clientId: number) {
      if (options.labelBehavior === "always") return true;
      if (options.labelBehavior === "hover") return false;
      syncFromAwareness();
      return entries.get(clientId)?.active ?? true;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    destroy() {
      destroyed = true;
      for (const entry of entries.values()) {
        clearEntryTimer(entry);
      }
      entries.clear();
      listeners.clear();
    },
  });
}

function buildDefaultCursorElement(
  ownerDocument: Document,
  user: CollabUser,
  clientId: number,
  labelVisible: boolean,
): HTMLElement {
  const color = sanitizeCollabColor(user.color) ?? pickCollabColor(user.id || user.name || clientId);
  const textColor = pickCollabContrastColor(color);
  const cursor = ownerDocument.createElement("span");
  cursor.className = "ProseMirror-yjs-cursor mdw-collab-cursor";
  cursor.style.setProperty("--mdw-collab-color", color);
  cursor.style.setProperty("--mdw-collab-label-text", textColor);
  cursor.style.borderColor = color;
  cursor.dataset.collabClient = String(clientId);
  cursor.dataset.collabLabelVisible = labelVisible ? "true" : "false";
  cursor.setAttribute("aria-hidden", "true");

  const cap = ownerDocument.createElement("span");
  cap.className = "mdw-collab-cursor-cap";
  cap.style.backgroundColor = color;
  cap.setAttribute("aria-hidden", "true");
  cursor.append(cap);

  if (user.name) {
    const label = ownerDocument.createElement("span");
    label.className = "mdw-collab-cursor-label";
    label.style.backgroundColor = color;
    label.style.color = textColor;
    label.textContent = user.name;
    cursor.append(label);
  }

  return cursor;
}

export function sameCodeBlockCursors(
  left: readonly CodeBlockRemoteCursor[],
  right: readonly CodeBlockRemoteCursor[],
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a.clientId !== b.clientId
      || a.anchor !== b.anchor
      || a.head !== b.head
      || a.color !== b.color
      || a.colorLight !== b.colorLight
      || a.labelTextColor !== b.labelTextColor
      || a.labelVisible !== b.labelVisible
      || a.name !== b.name
    ) {
      return false;
    }
  }
  return true;
}

function resolveRemoteCursors(
  state: EditorState,
  awareness: Awareness,
  doc: Y.Doc,
  fragment: Y.XmlFragment,
  cursorStateField: string,
  awarenessStateFilter?: CollabCursorOptions["awarenessStateFilter"],
  isLabelVisible?: (clientId: number) => boolean,
): readonly ResolvedRemoteCursor[] {
  const syncState = ySyncPluginKey.getState(state) as
    | { binding?: { mapping?: Map<Y.AbstractType<unknown>, unknown> } }
    | undefined;
  const mapping = syncState?.binding?.mapping;
  if (!mapping) return Object.freeze([]);

  const localClientId = doc.clientID;
  const maxPos = state.doc.content.size;
  const entries: ResolvedRemoteCursor[] = [];

  awareness.getStates().forEach((rawState, clientId) => {
    if (clientId === localClientId) return;
    if (!rawState || typeof rawState !== "object") return;
    const record = rawState as Record<string, unknown>;
    if (awarenessStateFilter && !awarenessStateFilter(localClientId, clientId, record)) {
      return;
    }
    const rawCursor = record[cursorStateField] as
      | { anchor?: unknown; head?: unknown }
      | undefined;
    if (!rawCursor || !rawCursor.anchor || !rawCursor.head) return;

    try {
      const anchor = relativePositionToAbsolutePosition(
        doc,
        fragment,
        Y.createRelativePositionFromJSON(rawCursor.anchor),
        mapping as never,
      );
      const head = relativePositionToAbsolutePosition(
        doc,
        fragment,
        Y.createRelativePositionFromJSON(rawCursor.head),
        mapping as never,
      );
      if (anchor == null || head == null) return;

      const user: CollabUser = extractUserFromAwarenessState(rawState, clientId) ?? Object.freeze({
        name: "",
        color: pickCollabColor(clientId),
      });
      const color = user.color;
      entries.push(Object.freeze({
        user,
        cursor: Object.freeze({
          clientId,
          name: user.name,
          color,
          ...(user.colorLight ? { colorLight: user.colorLight } : {}),
          labelTextColor: pickCollabContrastColor(color),
          labelVisible: isLabelVisible ? isLabelVisible(clientId) : true,
          anchor: Math.max(0, Math.min(maxPos, anchor)),
          head: Math.max(0, Math.min(maxPos, head)),
        }),
      }));
    } catch {
      // Ignore transient relative positions during concurrent structural edits.
    }
  });

  entries.sort((a, b) => a.cursor.clientId - b.cursor.clientId);
  return Object.freeze(entries);
}

function isFocusInsideEditorOrNested(view: EditorView): boolean {
  if (view.hasFocus()) return true;
  const active = getEditorRootActiveElement(view);
  return Boolean(active && view.dom.contains(active));
}

function buildOuterCursorDecorations(
  state: EditorState,
  resolved: readonly ResolvedRemoteCursor[],
  ownerDocument: Document,
  renderCursor?: (user: CollabUser, clientId: number) => HTMLElement,
): DecorationSet {
  if (resolved.length === 0) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  const maxPos = state.doc.content.size;

  for (const { cursor, user } of resolved) {
    const anchor = Math.max(0, Math.min(maxPos, cursor.anchor));
    const head = Math.max(0, Math.min(maxPos, cursor.head));
    const from = Math.min(anchor, head);
    const to = Math.max(anchor, head);

    if (to > from) {
      const bg = cursor.colorLight
        ?? `color-mix(in srgb, ${cursor.color} 24%, transparent)`;
      decorations.push(Decoration.inline(from, to, {
        class: "ProseMirror-yjs-selection",
        style: `background-color: ${bg};`,
      }));
    }

    const headParent = state.doc.resolve(head).parent;
    if (headParent.type.name === "code_block") {
      // CodeMirror renders remote carets inside active code blocks.
      continue;
    }

    const visible = cursor.labelVisible !== false;
    decorations.push(
      Decoration.widget(
        head,
        () => (
          renderCursor
            ? renderCursor(user, cursor.clientId)
            : buildDefaultCursorElement(ownerDocument, user, cursor.clientId, visible)
        ),
        {
          // Include visual properties in key so ProseMirror updates the caret DOM
          // cleanly when a peer fades, wakes, renames, or changes color, while
          // keeping the element stable during normal cursor movement.
          key: `${cursor.clientId}:${visible ? 1 : 0}:${cursor.color}:${cursor.name}`,
          side: 10,
        },
      ),
    );
  }

  return decorations.length > 0
    ? DecorationSet.create(state.doc, decorations)
    : DecorationSet.empty;
}

const SYNC_CURSOR_META = "markora-collab-sync-cursors";

/**
 * Unified Markora-owned cursor plugin rendering both outer ProseMirror remote
 * carets/selections and syncing resolved cursors into CodeMirror code blocks,
 * with custom `cursorStateField` support and silent view-only transactions.
 */
export function createCollabCursorsPlugin(options: Readonly<{
  awareness: Awareness;
  doc: Y.Doc;
  fragment: Y.XmlFragment;
  cursorStateField: string;
  ownerDocument: Document;
  showCodeBlockCursors: boolean;
  renderCursor?: (user: CollabUser, clientId: number) => HTMLElement;
  awarenessStateFilter?: CollabCursorOptions["awarenessStateFilter"];
  activityTracker: CursorActivityTracker;
}>): ProseMirrorPlugin<readonly CodeBlockRemoteCursor[]> {
  let latestResolved: readonly ResolvedRemoteCursor[] = Object.freeze([]);

  const readResolved = (state: EditorState) => resolveRemoteCursors(
    state,
    options.awareness,
    options.doc,
    options.fragment,
    options.cursorStateField,
    options.awarenessStateFilter,
    (clientId) => options.activityTracker.isLabelVisible(clientId),
  );

  const toExposed = (resolved: readonly ResolvedRemoteCursor[]): readonly CodeBlockRemoteCursor[] => (
    options.showCodeBlockCursors
      ? Object.freeze(resolved.map((entry) => entry.cursor))
      : Object.freeze([])
  );

  return new Plugin<readonly CodeBlockRemoteCursor[]>({
    key: codeBlockRemoteCursorsPluginKey,
    state: {
      init(_config, state) {
        latestResolved = readResolved(state);
        return toExposed(latestResolved);
      },
      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(SYNC_CURSOR_META) as readonly ResolvedRemoteCursor[] | undefined;
        if (meta) {
          latestResolved = meta;
          const next = toExposed(meta);
          return sameCodeBlockCursors(prev, next) ? prev : next;
        }
        if (tr.docChanged) {
          latestResolved = readResolved(newState);
          const next = toExposed(latestResolved);
          return sameCodeBlockCursors(prev, next) ? prev : next;
        }
        return prev;
      },
    },
    props: {
      decorations(state) {
        return buildOuterCursorDecorations(
          state,
          latestResolved,
          options.ownerDocument,
          options.renderCursor,
        );
      },
    },
    view(editorView) {
      let pendingCompositionResync = false;

      const syncLocalCursor = () => {
        if (editorView.isDestroyed || !isFocusInsideEditorOrNested(editorView)) return;
        const syncState = ySyncPluginKey.getState(editorView.state) as
          | { type?: Y.XmlFragment; binding?: { mapping?: Map<Y.AbstractType<unknown>, unknown> } }
          | undefined;
        if (!syncState?.type || !syncState.binding?.mapping) return;
        const { selection } = editorView.state;
        try {
          const anchor = absolutePositionToRelativePosition(
            selection.anchor,
            syncState.type,
            syncState.binding.mapping as never,
          );
          const head = absolutePositionToRelativePosition(
            selection.head,
            syncState.type,
            syncState.binding.mapping as never,
          );
          const current = (options.awareness.getLocalState() ?? {}) as Record<string, unknown>;
          const existing = current[options.cursorStateField] as
            | { anchor?: unknown; head?: unknown }
            | null
            | undefined;
          if (
            !existing?.anchor
            || !existing?.head
            || !Y.compareRelativePositions(Y.createRelativePositionFromJSON(existing.anchor), anchor)
            || !Y.compareRelativePositions(Y.createRelativePositionFromJSON(existing.head), head)
          ) {
            setLocalAwarenessField(options.awareness, options.cursorStateField, { anchor, head });
          }
        } catch {
          // Ignore transient positions while a code block or fragment is mounting.
        }
      };

      const syncFromAwareness = () => {
        if (editorView.isDestroyed) return;
        if (editorView.composing) {
          pendingCompositionResync = true;
          return;
        }
        pendingCompositionResync = false;
        const nextResolved = readResolved(editorView.state);
        const prevCursors = latestResolved.map((entry) => entry.cursor);
        const nextCursors = nextResolved.map((entry) => entry.cursor);
        if (sameCodeBlockCursors(prevCursors, nextCursors)) return;

        const tr = setMarkdownEditorSilentViewTransaction(
          editorView.state.tr
            .setMeta(SYNC_CURSOR_META, nextResolved)
            .setMeta("addToHistory", false),
        );
        editorView.dispatch(tr);
      };

      const handleFocusOut = (event: FocusEvent) => {
        const nextFocus = event.relatedTarget as Node | null;
        if (nextFocus && editorView.dom.contains(nextFocus)) {
          return;
        }
        // Defer one microtask when relatedTarget is null so internal focus handoffs
        // (e.g., outer ProseMirror <-> embedded CodeMirror) don't flash-clear awareness.
        const clearIfBlurred = () => {
          if (editorView.isDestroyed || isFocusInsideEditorOrNested(editorView)) return;
          const current = (options.awareness.getLocalState() ?? {}) as Record<string, unknown>;
          if (current[options.cursorStateField] != null) {
            options.awareness.setLocalStateField(options.cursorStateField, null);
          }
        };
        if (nextFocus === null) {
          queueMicrotask(clearIfBlurred);
        } else {
          clearIfBlurred();
        }
      };

      const handleCompositionEnd = () => {
        if (pendingCompositionResync) {
          queueMicrotask(syncFromAwareness);
        }
      };

      const unsubscribeActivity = options.activityTracker.subscribe(syncFromAwareness);
      options.awareness.on("change", syncFromAwareness);
      editorView.dom.addEventListener("focusin", syncLocalCursor);
      editorView.dom.addEventListener("focusout", handleFocusOut);
      editorView.dom.addEventListener("compositionend", handleCompositionEnd);

      // Publish initial remote cursors once ySyncPlugin has mounted its binding.
      queueMicrotask(syncFromAwareness);

      return {
        update() {
          syncLocalCursor();
        },
        destroy() {
          unsubscribeActivity();
          options.awareness.off("change", syncFromAwareness);
          editorView.dom.removeEventListener("focusin", syncLocalCursor);
          editorView.dom.removeEventListener("focusout", handleFocusOut);
          editorView.dom.removeEventListener("compositionend", handleCompositionEnd);
        },
      };
    },
  });
}
