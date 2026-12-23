import * as Y from "yjs";
import {
  absolutePositionToRelativePosition,
  defaultSelectionBuilder,
  prosemirrorToYXmlFragment,
  redoCommand as yRedoCommand,
  relativePositionToAbsolutePosition,
  undoCommand as yUndoCommand,
  yCursorPlugin,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yUndoPluginKey,
  yXmlFragmentToProseMirrorRootNode,
} from "y-prosemirror";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import {
  Plugin,
  codeBlockRemoteCursorsPluginKey,
  defineMarkdownEditorExtension,
  type CodeBlockRemoteCursor,
  type Command,
  type EditorState,
  type MarkdownEditorCodec,
  type MarkdownEditorExtensionRuntime,
  type MarkdownEditorPluginContributionFactory,
  type Plugin as ProseMirrorPlugin,
} from "./extension-api";
import { setMarkdownEditorSilentViewTransaction } from "./transactionOrigin";
import { MARKORA_VERSION } from "./extensionVersion";

export type CollabUser = Readonly<{
  name: string;
  color: string;
  colorLight?: string;
  avatar?: string;
  id?: string;
}>;

export type CollabPeer = Readonly<{
  clientId: number;
  user: CollabUser;
  hasCursor: boolean;
}>;

export type CollabCursorOptions = Readonly<{
  /** Custom DOM factory for outer ProseMirror remote cursor carets. */
  renderCursor?: (user: CollabUser, clientId: number) => HTMLElement;
  /** Render remote collaborator carets & selections inside active CodeMirror code blocks. Default: true. */
  showCodeBlockCursors?: boolean;
  /** Filter which remote awareness states render cursors. */
  awarenessStateFilter?: (
    currentClientId: number,
    userClientId: number,
    state: Record<string, unknown>,
  ) => boolean;
}>;

export type CollabUndoOptions = Readonly<{
  /** Milliseconds before grouping consecutive edits into a new undo step. Default: 500. */
  captureTimeout?: number;
  /** Additional Yjs transaction origins tracked by this editor's per-user undo manager. */
  trackedOrigins?: readonly unknown[];
  /** Node names protected from empty-deletion pruning by y-prosemirror. */
  protectedNodes?: ReadonlySet<string>;
}>;

export type CollabExtensionOptions = Readonly<{
  /** Shared Y.Doc. When provided without `fragment`, binds `doc.getXmlFragment(field)`. */
  doc?: Y.Doc;
  /** Shared XmlFragment name inside `doc`. Default: `"prosemirror"`. */
  field?: string;
  /** Explicit shared Y.XmlFragment (must belong to a Y.Doc). */
  fragment?: Y.XmlFragment;
  /** Yjs Awareness instance (e.g., `provider.awareness` or `new Awareness(doc)`). */
  awareness?: Awareness;
  /** Local collaborator identity broadcast via Awareness. */
  user?: CollabUser;
  /** Awareness field name storing cursor positions. Default: `"cursor"`. */
  cursorStateField?: string;
  /** Configure or disable remote cursors. Default: enabled when `awareness` is provided. */
  cursors?: boolean | CollabCursorOptions;
  /** Configure or disable per-user CRDT undo/redo. Default: true. */
  undo?: boolean | CollabUndoOptions;
  /**
   * Optional initial Markdown used ONLY if the bound Y.XmlFragment is empty at
   * mount time. For networked rooms, wait for your provider's initial sync
   * before calling `seedFromMarkdown` / `seedYDocFromMarkdown` to avoid
   * duplicating content when two peers connect concurrently.
   */
  initialMarkdown?: string;
  /** Called whenever remote peers join, leave, or update their presence metadata. */
  onPeersChange?: (peers: readonly CollabPeer[]) => void;
  /** Called once when y-prosemirror completes its initial render into ProseMirror. */
  onFirstRender?: () => void;
}>;

export type CollabCommands = Readonly<{
  /** Update the local collaborator's awareness user profile (name/color/avatar). */
  setUser(user: CollabUser): boolean;
  /**
   * Seed the shared Y.XmlFragment from Markdown. By default only seeds when
   * the fragment is empty (`force: true` replaces existing shared content).
   */
  seedFromMarkdown(markdown: string, options?: Readonly<{ force?: boolean }>): boolean;
  /** Undo this user's last local edit without reverting other collaborators' edits. */
  undo(): boolean;
  /** Redo this user's last undone edit. */
  redo(): boolean;
  /** Break the current Yjs UndoManager capture window so the next edit starts a fresh undo step. */
  stopCapturing(): boolean;
}>;

export type CollabState = Readonly<{
  /** Current remote peers connected via Awareness (excludes the local client). */
  getPeers(): readonly CollabPeer[];
  /** Current local collaborator profile, or null if unset. */
  getUser(): CollabUser | null;
  /** Local Yjs clientID. */
  getClientId(): number;
  /** Whether the local user has at least one CRDT undo step available. */
  canUndo(): boolean;
  /** Whether the local user has at least one CRDT redo step available. */
  canRedo(): boolean;
  /** Whether y-prosemirror has completed its first render of the shared fragment. */
  isSynced(): boolean;
}>;

export type CollabExtension = ReturnType<typeof createCollabExtension>;

export type BroadcastChannelSyncHandle = Readonly<{
  /** Disconnect from the broadcast channel and remove local awareness state. */
  destroy(): void;
}>;

const DEFAULT_FIELD_NAME = "prosemirror";
const DEFAULT_CURSOR_STATE_FIELD = "cursor";
const DEFAULT_PEER_COLOR = "#2563eb";
const SEED_ORIGIN = Symbol("markora-collab-seed");

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function resolveFragment(options: CollabExtensionOptions): Readonly<{
  doc: Y.Doc;
  fragment: Y.XmlFragment;
}> {
  if (!isPlainObject(options)) {
    throw new TypeError("Collab extension options must be a plain object.");
  }

  if (options.fragment) {
    const doc = options.fragment.doc;
    if (!doc) {
      throw new TypeError("Collab fragment must be attached to a Y.Doc.");
    }
    return { doc, fragment: options.fragment };
  }

  if (options.doc) {
    const field = options.field ?? DEFAULT_FIELD_NAME;
    if (typeof field !== "string" || !field.trim()) {
      throw new TypeError("Collab field name must be a non-empty string.");
    }
    return { doc: options.doc, fragment: options.doc.getXmlFragment(field) };
  }

  throw new TypeError("Collab extension requires either `doc` or `fragment`.");
}

function normalizeUser(user: CollabUser): CollabUser {
  if (!isPlainObject(user) || typeof user.name !== "string" || typeof user.color !== "string") {
    throw new TypeError("Collab user must specify string `name` and `color`.");
  }
  return Object.freeze({
    name: user.name,
    color: user.color,
    ...(typeof user.colorLight === "string" ? { colorLight: user.colorLight } : {}),
    ...(typeof user.avatar === "string" ? { avatar: user.avatar } : {}),
    ...(typeof user.id === "string" ? { id: user.id } : {}),
  });
}

function buildDefaultCursorElement(
  ownerDocument: Document,
  user: CollabUser,
): HTMLElement {
  const color = user.color || DEFAULT_PEER_COLOR;
  const cursor = ownerDocument.createElement("span");
  cursor.className = "ProseMirror-yjs-cursor mdw-collab-cursor";
  cursor.style.setProperty("--mdw-collab-color", color);
  cursor.style.borderColor = color;
  cursor.setAttribute("aria-hidden", "true");

  if (user.name) {
    const label = ownerDocument.createElement("span");
    label.className = "mdw-collab-cursor-label";
    label.style.backgroundColor = color;
    label.textContent = user.name;
    cursor.append(label);
  }

  return cursor;
}

function extractUserFromAwarenessState(rawState: unknown): CollabUser | null {
  if (!rawState || typeof rawState !== "object") return null;
  const rawUser = (rawState as Record<string, unknown>).user;
  if (!rawUser || typeof rawUser !== "object") return null;
  const candidate = rawUser as Record<string, unknown>;
  const name = typeof candidate.name === "string" ? candidate.name : "";
  const color = typeof candidate.color === "string" && candidate.color.trim()
    ? candidate.color
    : DEFAULT_PEER_COLOR;
  return Object.freeze({
    name,
    color,
    ...(typeof candidate.colorLight === "string" ? { colorLight: candidate.colorLight } : {}),
    ...(typeof candidate.avatar === "string" ? { avatar: candidate.avatar } : {}),
    ...(typeof candidate.id === "string" ? { id: candidate.id } : {}),
  });
}

function readPeers(
  awareness: Awareness | undefined,
  localClientId: number,
  cursorStateField: string,
): readonly CollabPeer[] {
  if (!awareness) return Object.freeze([]);
  const peers: CollabPeer[] = [];
  awareness.getStates().forEach((rawState, clientId) => {
    if (clientId === localClientId) return;
    const user = extractUserFromAwarenessState(rawState);
    if (!user) return;
    const cursor = (rawState as Record<string, unknown> | null)?.[cursorStateField];
    peers.push(Object.freeze({
      clientId,
      user,
      hasCursor: Boolean(cursor && typeof cursor === "object"),
    }));
  });
  peers.sort((a, b) => a.clientId - b.clientId);
  return Object.freeze(peers);
}

function samePeers(left: readonly CollabPeer[], right: readonly CollabPeer[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a.clientId !== b.clientId
      || a.hasCursor !== b.hasCursor
      || a.user.name !== b.user.name
      || a.user.color !== b.user.color
      || a.user.colorLight !== b.user.colorLight
      || a.user.avatar !== b.user.avatar
      || a.user.id !== b.user.id
    ) {
      return false;
    }
  }
  return true;
}

function sameCodeBlockCursors(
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
      || a.name !== b.name
    ) {
      return false;
    }
  }
  return true;
}

function computeRemoteCodeBlockCursors(
  state: EditorState,
  awareness: Awareness,
  doc: Y.Doc,
  fragment: Y.XmlFragment,
  cursorStateField: string,
  awarenessStateFilter?: CollabCursorOptions["awarenessStateFilter"],
): readonly CodeBlockRemoteCursor[] {
  const syncState = ySyncPluginKey.getState(state) as
    | { binding?: { mapping?: Map<Y.AbstractType<unknown>, unknown> } }
    | undefined;
  const mapping = syncState?.binding?.mapping;
  if (!mapping) return Object.freeze([]);

  const localClientId = doc.clientID;
  const maxPos = state.doc.content.size;
  const cursors: CodeBlockRemoteCursor[] = [];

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

      const user = extractUserFromAwarenessState(rawState);
      cursors.push(Object.freeze({
        clientId,
        name: user?.name ?? "",
        color: user?.color ?? DEFAULT_PEER_COLOR,
        ...(user?.colorLight ? { colorLight: user.colorLight } : {}),
        anchor: Math.max(0, Math.min(maxPos, anchor)),
        head: Math.max(0, Math.min(maxPos, head)),
      }));
    } catch {
      // Ignore transient relative positions during concurrent structural edits.
    }
  });

  cursors.sort((a, b) => a.clientId - b.clientId);
  return Object.freeze(cursors);
}

function getActiveElementInRoot(dom: HTMLElement): Element | null {
  const root = dom.getRootNode();
  if (root instanceof ShadowRoot) {
    return root.activeElement;
  }
  return dom.ownerDocument.activeElement;
}

function isFocusInsideNestedEditor(view: { dom: HTMLElement; hasFocus(): boolean }): boolean {
  if (view.hasFocus()) return false;
  const active = getActiveElementInRoot(view.dom);
  return Boolean(active && active !== view.dom && view.dom.contains(active));
}

function createCodeBlockCursorSyncPlugin(options: Readonly<{
  awareness: Awareness;
  doc: Y.Doc;
  fragment: Y.XmlFragment;
  cursorStateField: string;
  awarenessStateFilter?: CollabCursorOptions["awarenessStateFilter"];
  onAttachView?: (view: { dom: HTMLElement; hasFocus(): boolean } | null) => void;
}>): ProseMirrorPlugin<readonly CodeBlockRemoteCursor[]> {
  return new Plugin<readonly CodeBlockRemoteCursor[]>({
    key: codeBlockRemoteCursorsPluginKey,
    state: {
      init(_config, state) {
        return computeRemoteCodeBlockCursors(
          state,
          options.awareness,
          options.doc,
          options.fragment,
          options.cursorStateField,
          options.awarenessStateFilter,
        );
      },
      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(codeBlockRemoteCursorsPluginKey) as
          | readonly CodeBlockRemoteCursor[]
          | undefined;
        if (meta) {
          return sameCodeBlockCursors(prev, meta) ? prev : meta;
        }
        if (tr.docChanged) {
          const next = computeRemoteCodeBlockCursors(
            newState,
            options.awareness,
            options.doc,
            options.fragment,
            options.cursorStateField,
            options.awarenessStateFilter,
          );
          return sameCodeBlockCursors(prev, next) ? prev : next;
        }
        return prev;
      },
    },
    view(editorView) {
      options.onAttachView?.(editorView);

      const syncLocalNestedCursor = () => {
        if (editorView.isDestroyed || !isFocusInsideNestedEditor(editorView)) return;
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
            options.awareness.setLocalStateField(options.cursorStateField, { anchor, head });
          }
        } catch {
          // Ignore transient positions while a code block is mounting/unmounting.
        }
      };

      const syncFromAwareness = () => {
        if (editorView.isDestroyed || editorView.composing) return;
        const next = computeRemoteCodeBlockCursors(
          editorView.state,
          options.awareness,
          options.doc,
          options.fragment,
          options.cursorStateField,
          options.awarenessStateFilter,
        );
        const prev = codeBlockRemoteCursorsPluginKey.getState(editorView.state) ?? [];
        if (sameCodeBlockCursors(prev, next)) return;

        const tr = setMarkdownEditorSilentViewTransaction(
          editorView.state.tr
            .setMeta(codeBlockRemoteCursorsPluginKey, next)
            .setMeta("addToHistory", false),
        );
        editorView.dispatch(tr);
      };

      const handleFocusOut = (event: FocusEvent) => {
        const nextFocus = event.relatedTarget as Node | null;
        if (nextFocus && editorView.dom.contains(nextFocus)) {
          return;
        }
        const current = (options.awareness.getLocalState() ?? {}) as Record<string, unknown>;
        if (current[options.cursorStateField] != null) {
          options.awareness.setLocalStateField(options.cursorStateField, null);
        }
      };

      options.awareness.on("change", syncFromAwareness);
      editorView.dom.addEventListener("focusin", syncLocalNestedCursor);
      editorView.dom.addEventListener("focusout", handleFocusOut);
      return {
        update() {
          syncLocalNestedCursor();
        },
        destroy() {
          options.onAttachView?.(null);
          options.awareness.off("change", syncFromAwareness);
          editorView.dom.removeEventListener("focusin", syncLocalNestedCursor);
          editorView.dom.removeEventListener("focusout", handleFocusOut);
        },
      };
    },
  });
}

/**
 * Seed a Yjs XmlFragment from Markdown using a Markora codec (from an editor
 * or extension context). By default this is a safe no-op if the fragment
 * already has content; pass `force: true` to replace existing content.
 */
export function seedYDocFromMarkdown(
  codec: MarkdownEditorCodec,
  target: Y.Doc | Y.XmlFragment,
  markdown: string,
  options?: Readonly<{ field?: string; force?: boolean }>,
): boolean {
  const fragment = target instanceof Y.XmlFragment
    ? target
    : target.getXmlFragment(options?.field ?? DEFAULT_FIELD_NAME);
  const yDoc = fragment.doc;
  if (!yDoc) {
    throw new TypeError("Target Y.XmlFragment must be attached to a Y.Doc.");
  }

  if (fragment.length > 0 && !options?.force) {
    return false;
  }

  const parsed = codec.parse(markdown);
  if (!parsed) {
    return false;
  }

  yDoc.transact(() => {
    if (fragment.length > 0) {
      fragment.delete(0, fragment.length);
    }
    prosemirrorToYXmlFragment(parsed, fragment);
  }, SEED_ORIGIN);

  return true;
}

/**
 * Serialize a shared Y.XmlFragment directly to canonical Markora Markdown
 * using a Markora codec (useful for server-side snapshots or persistence).
 */
export function yFragmentToMarkdown(
  codec: MarkdownEditorCodec,
  target: Y.Doc | Y.XmlFragment,
  options?: Readonly<{ field?: string }>,
): string {
  const fragment = target instanceof Y.XmlFragment
    ? target
    : target.getXmlFragment(options?.field ?? DEFAULT_FIELD_NAME);
  if (fragment.length === 0) {
    return "";
  }
  const root = yXmlFragmentToProseMirrorRootNode(fragment, codec.schema);
  return codec.serialize(root);
}

/**
 * Create a Markora collaborative (CRDT) editing extension powered by Yjs and
 * y-prosemirror. Transport-agnostic: pair with `y-websocket`, Hocuspocus,
 * `y-webrtc`, `createBroadcastChannelSync`, or any custom Yjs update transport.
 */
export function createCollabExtension(options: CollabExtensionOptions) {
  const { doc: yDoc, fragment } = resolveFragment(options);
  const awareness = options.awareness;
  const cursorStateField = options.cursorStateField ?? DEFAULT_CURSOR_STATE_FIELD;
  const undoConfig = options.undo === false
    ? null
    : isPlainObject(options.undo)
      ? options.undo
      : {};
  const cursorConfig = options.cursors === false || !awareness
    ? null
    : isPlainObject(options.cursors)
      ? options.cursors
      : {};
  let currentUser: CollabUser | null = options.user ? normalizeUser(options.user) : null;

  return defineMarkdownEditorExtension({
    name: "markora-collab",
    version: MARKORA_VERSION,
    compatibility: { extensionApi: "^1.5.0", markora: "^0.1.0" },
    createRuntime({ codec, getState, ids, ownerDocument, runCommand }) {
      const ySyncId = ids.qualify("y-sync");
      let synced = false;

      if (options.initialMarkdown !== undefined && fragment.length === 0) {
        seedYDocFromMarkdown(codec, fragment, options.initialMarkdown, { force: false });
      }

      if (awareness && currentUser) {
        awareness.setLocalStateField("user", currentUser);
      }

      const undoCmd: Command = (state, dispatch, view) => (
        Boolean(undoConfig && !view?.composing && yUndoCommand(state, dispatch, view))
      );
      const redoCmd: Command = (state, dispatch, view) => (
        Boolean(undoConfig && !view?.composing && yRedoCommand(state, dispatch, view))
      );

      const plugins: MarkdownEditorPluginContributionFactory<undefined>[] = [{
        id: "y-sync",
        create: () => ySyncPlugin(fragment, {
          onFirstRender: () => {
            synced = true;
            options.onFirstRender?.();
          },
        }) as ProseMirrorPlugin,
      }];

      if (awareness && cursorConfig) {
        let activeViewForCursor: { dom: HTMLElement; hasFocus(): boolean } | null = null;
        // Guard yCursorPlugin against clearing local cursor awareness when focus
        // moves from outer `.ProseMirror` into an embedded CodeMirror code block
        // (ProseMirror's `view.hasFocus()` checks strict `activeElement === view.dom`).
        const guardedAwareness = new Proxy(awareness, {
          get(target, prop, receiver) {
            if (prop === "setLocalStateField") {
              return (field: string, value: unknown) => {
                if (
                  field === cursorStateField
                  && value === null
                  && activeViewForCursor
                  && isFocusInsideNestedEditor(activeViewForCursor)
                ) {
                  return;
                }
                return target.setLocalStateField(field, value);
              };
            }
            const value = Reflect.get(target, prop, receiver);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
        const yCursorId = ids.qualify("y-cursor");

        plugins.push({
          id: "y-cursor",
          after: [ySyncId],
          create: () => yCursorPlugin(
            guardedAwareness,
            {
              ...(cursorConfig.awarenessStateFilter
                ? { awarenessStateFilter: cursorConfig.awarenessStateFilter }
                : {}),
              cursorBuilder: (rawUser: unknown, clientId: number) => {
                const user = extractUserFromAwarenessState({ user: rawUser }) ?? {
                  name: "",
                  color: DEFAULT_PEER_COLOR,
                };
                return cursorConfig.renderCursor
                  ? cursorConfig.renderCursor(user, clientId)
                  : buildDefaultCursorElement(ownerDocument, user);
              },
              selectionBuilder: (rawUser: unknown) => {
                const user = extractUserFromAwarenessState({ user: rawUser });
                if (user?.colorLight) {
                  return {
                    class: "ProseMirror-yjs-selection",
                    style: `background-color: ${user.colorLight};`,
                  };
                }
                const color = user?.color ?? DEFAULT_PEER_COLOR;
                return {
                  ...defaultSelectionBuilder({ color }),
                  style: `background-color: color-mix(in srgb, ${color} 24%, transparent);`,
                };
              },
            },
            cursorStateField,
          ) as ProseMirrorPlugin,
        });

        if (cursorConfig.showCodeBlockCursors !== false) {
          plugins.push({
            id: "code-block-cursors",
            after: [ySyncId, yCursorId],
            create: () => createCodeBlockCursorSyncPlugin({
              awareness,
              doc: yDoc,
              fragment,
              cursorStateField,
              awarenessStateFilter: cursorConfig.awarenessStateFilter,
              onAttachView: (v) => { activeViewForCursor = v; },
            }),
          });
        }
      }

      if (undoConfig) {
        plugins.push({
          id: "y-undo",
          after: [ySyncId],
          create: () => {
            const plugin = yUndoPlugin({
              ...(undoConfig.protectedNodes
                ? { protectedNodes: new Set(undoConfig.protectedNodes) }
                : {}),
              ...(undoConfig.trackedOrigins
                ? { trackedOrigins: [...undoConfig.trackedOrigins] }
                : {}),
            });
            if (typeof undoConfig.captureTimeout === "number") {
              const originalInit = plugin.spec.state?.init;
              if (originalInit && plugin.spec.state) {
                plugin.spec.state.init = (config, state) => {
                  const undoState = originalInit(config, state);
                  if (undoState?.undoManager) {
                    undoState.undoManager.captureTimeout = undoConfig.captureTimeout!;
                  }
                  return undoState;
                };
              }
            }
            return plugin as ProseMirrorPlugin;
          },
        });
      }

      const commands: CollabCommands = {
        setUser(nextUser) {
          const normalized = normalizeUser(nextUser);
          currentUser = normalized;
          awareness?.setLocalStateField("user", normalized);
          return true;
        },
        seedFromMarkdown(markdown, seedOptions) {
          return seedYDocFromMarkdown(codec, fragment, markdown, {
            force: seedOptions?.force ?? false,
          });
        },
        undo() {
          return runCommand(undoCmd);
        },
        redo() {
          return runCommand(redoCmd);
        },
        stopCapturing() {
          const undoState = yUndoPluginKey.getState(getState());
          if (!undoState?.undoManager) return false;
          undoState.undoManager.stopCapturing();
          return true;
        },
      };

      const state: CollabState = {
        getPeers: () => readPeers(awareness, yDoc.clientID, cursorStateField),
        getUser: () => currentUser,
        getClientId: () => yDoc.clientID,
        canUndo: () => Boolean(
          undoConfig && yUndoPluginKey.getState(getState())?.undoManager?.canUndo(),
        ),
        canRedo: () => Boolean(
          undoConfig && yUndoPluginKey.getState(getState())?.undoManager?.canRedo(),
        ),
        isSynced: () => synced,
      };

      return {
        commands,
        state,
        plugins,
        history: {
          undo: undoCmd,
          redo: redoCmd,
          preservePluginsOnReset: true,
          classifyRemoteTransaction(transaction) {
            const syncMeta = transaction.getMeta(ySyncPluginKey) as
              | { isChangeOrigin?: boolean }
              | undefined;
            if (syncMeta?.isChangeOrigin) {
              return "extension:markora-collab";
            }
            return undefined;
          },
        },
        setup({ lifecycle, view }) {
          if (!awareness) return;

          let lastPeers = readPeers(awareness, yDoc.clientID, cursorStateField);
          if (options.onPeersChange && lastPeers.length > 0) {
            options.onPeersChange(lastPeers);
          }

          const handleAwarenessChange = () => {
            if (!options.onPeersChange) return;
            const nextPeers = readPeers(awareness, yDoc.clientID, cursorStateField);
            if (!samePeers(lastPeers, nextPeers)) {
              lastPeers = nextPeers;
              options.onPeersChange(nextPeers);
            }
          };

          awareness.on("change", handleAwarenessChange);

          // Keep remote cursor coordinates fresh inside code blocks on mount.
          const ensureInitialCursors = () => {
            if (view.isDestroyed || !cursorConfig || cursorConfig.showCodeBlockCursors === false) {
              return;
            }
            const next = computeRemoteCodeBlockCursors(
              view.state,
              awareness,
              yDoc,
              fragment,
              cursorStateField,
              cursorConfig.awarenessStateFilter,
            );
            if (next.length > 0) {
              const tr = setMarkdownEditorSilentViewTransaction(
                view.state.tr
                  .setMeta(codeBlockRemoteCursorsPluginKey, next)
                  .setMeta("addToHistory", false),
              );
              view.dispatch(tr);
            }
          };
          ensureInitialCursors();

          lifecycle.addCleanup(() => {
            awareness.off("change", handleAwarenessChange);
            try {
              awareness.setLocalStateField(cursorStateField, null);
            } catch {
              // Host may have already destroyed awareness before editor teardown.
            }
          });
        },
      } satisfies MarkdownEditorExtensionRuntime<
        undefined,
        CollabCommands,
        CollabState
      >;
    },
  });
}

// ---------------------------------------------------------------------------
// Built-in local BroadcastChannel / in-memory sync transport
// ---------------------------------------------------------------------------

type SyncMessage =
  | { type: "sync-request"; sender: number; stateVector: Uint8Array }
  | { type: "doc-update"; sender: number; update: Uint8Array }
  | { type: "awareness-update"; sender: number; update: Uint8Array };

const localChannelRegistry = new Map<string, Set<(message: SyncMessage) => void>>();
const BROADCAST_ORIGIN = Symbol("markora-collab-broadcast");

/**
 * Connect a Y.Doc + optional Awareness to a local `BroadcastChannel` room
 * (synchronizing multiple Markora editors across browser tabs or side-by-side
 * within the same page, with an automatic in-process fallback when
 * `BroadcastChannel` is unavailable).
 */
export function createBroadcastChannelSync(
  doc: Y.Doc,
  awareness: Awareness | undefined,
  channelName: string,
): BroadcastChannelSyncHandle {
  if (typeof channelName !== "string" || !channelName.trim()) {
    throw new TypeError("Broadcast channel name must be a non-empty string.");
  }

  let destroyed = false;
  const senderId = doc.clientID;
  const useNativeBroadcast = typeof BroadcastChannel === "function";
  const bc = useNativeBroadcast ? new BroadcastChannel(channelName) : null;

  let localPeers = localChannelRegistry.get(channelName);
  if (!localPeers) {
    localPeers = new Set();
    localChannelRegistry.set(channelName, localPeers);
  }

  const handleMessage = (message: SyncMessage) => {
    if (destroyed || !message || message.sender === senderId) return;

    if (message.type === "doc-update") {
      Y.applyUpdate(doc, message.update, BROADCAST_ORIGIN);
    } else if (message.type === "sync-request") {
      const diff = Y.encodeStateAsUpdate(doc, message.stateVector);
      if (diff.byteLength > 2) {
        post({ type: "doc-update", sender: senderId, update: diff });
      }
      if (awareness) {
        const localState = awareness.getLocalState();
        if (localState) {
          post({
            type: "awareness-update",
            sender: senderId,
            update: encodeAwarenessUpdate(awareness, [doc.clientID]),
          });
        }
      }
    } else if (message.type === "awareness-update" && awareness) {
      applyAwarenessUpdate(awareness, message.update, BROADCAST_ORIGIN);
    }
  };

  const post = (message: SyncMessage) => {
    if (destroyed) return;
    if (bc) {
      bc.postMessage(message);
    } else {
      for (const listener of [...(localChannelRegistry.get(channelName) ?? [])]) {
        if (listener !== handleMessage) {
          listener(message);
        }
      }
    }
  };

  if (bc) {
    bc.addEventListener("message", (event) => {
      handleMessage(event.data as SyncMessage);
    });
  } else {
    localPeers.add(handleMessage);
  }

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === BROADCAST_ORIGIN) return;
    post({ type: "doc-update", sender: senderId, update });
  };

  const onAwarenessUpdate = (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (!awareness || origin === BROADCAST_ORIGIN) return;
    const changedClients = [...changes.added, ...changes.updated, ...changes.removed];
    if (changedClients.length === 0) return;
    post({
      type: "awareness-update",
      sender: senderId,
      update: encodeAwarenessUpdate(awareness, changedClients),
    });
  };

  doc.on("update", onDocUpdate);
  awareness?.on("update", onAwarenessUpdate);

  // Ask existing peers for missing updates and announce our own state.
  post({
    type: "sync-request",
    sender: senderId,
    stateVector: Y.encodeStateVector(doc),
  });
  const fullUpdate = Y.encodeStateAsUpdate(doc);
  if (fullUpdate.byteLength > 2) {
    post({ type: "doc-update", sender: senderId, update: fullUpdate });
  }
  if (awareness && awareness.getLocalState()) {
    post({
      type: "awareness-update",
      sender: senderId,
      update: encodeAwarenessUpdate(awareness, [doc.clientID]),
    });
  }

  return Object.freeze({
    destroy() {
      if (destroyed) return;
      doc.off("update", onDocUpdate);
      if (awareness) {
        removeAwarenessStates(awareness, [doc.clientID], "local");
        awareness.off("update", onAwarenessUpdate);
      }
      destroyed = true;
      if (bc) {
        bc.close();
      } else {
        const set = localChannelRegistry.get(channelName);
        set?.delete(handleMessage);
        if (set && set.size === 0) {
          localChannelRegistry.delete(channelName);
        }
      }
    },
  });
}

export { Awareness, Y };
