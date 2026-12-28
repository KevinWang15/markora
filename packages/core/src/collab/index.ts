import * as Y from "yjs";
import {
  prosemirrorToYXmlFragment,
  redoCommand as yRedoCommand,
  undoCommand as yUndoCommand,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yUndoPluginKey,
  yXmlFragmentToProseMirrorRootNode,
} from "y-prosemirror";
import { Awareness } from "y-protocols/awareness";
import {
  defineMarkdownEditorExtension,
  type Command,
  type MarkdownEditorCodec,
  type MarkdownEditorExtensionRuntime,
  type MarkdownEditorPluginContributionFactory,
  type Plugin as ProseMirrorPlugin,
} from "../extension-api";
import { MARKORA_VERSION } from "../extensionVersion";
import {
  COLLAB_CURSOR_PALETTE,
  isPlainObject,
  normalizeUser,
  pickCollabColor,
  pickCollabContrastColor,
  readPeers,
  samePeers,
  type CollabPeer,
  type CollabUser,
  type CollabUserInput,
} from "./colors";
import {
  createCollabCursorsPlugin,
  createCursorActivityTracker,
  type CollabCursorLabelBehavior,
  type CollabCursorOptions,
  type CursorActivityTracker,
} from "./cursors";
import {
  createBroadcastChannelSync,
  createWebSocketSync,
  setLocalAwarenessField,
  type BroadcastChannelSyncHandle,
  type WebSocketSyncHandle,
  type WebSocketSyncOptions,
  type WebSocketSyncStatus,
} from "./transports";
import {
  createYjsCommentsSync,
  type YjsCommentsSyncHandle,
  type YjsCommentsSyncOptions,
} from "./commentsSync";

export { encodeYjsRange, resolveYjsRange, type YjsRange } from "./commentsSync";

export {
  Awareness,
  COLLAB_CURSOR_PALETTE,
  Y,
  createBroadcastChannelSync,
  createWebSocketSync,
  createYjsCommentsSync,
  pickCollabColor,
  pickCollabContrastColor,
  type BroadcastChannelSyncHandle,
  type CollabCursorLabelBehavior,
  type CollabCursorOptions,
  type CollabPeer,
  type CollabUser,
  type CollabUserInput,
  type WebSocketSyncHandle,
  type WebSocketSyncOptions,
  type WebSocketSyncStatus,
  type YjsCommentsSyncHandle,
  type YjsCommentsSyncOptions,
};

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
  user?: CollabUserInput;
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
  setUser(user: CollabUserInput): boolean;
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
  /**
   * Whether y-prosemirror has completed its initial local render of the shared
   * fragment (distinct from network provider sync status).
   */
  isSynced(): boolean;
}>;

export type CollabExtension = ReturnType<typeof createCollabExtension>;

const DEFAULT_FIELD_NAME = "prosemirror";
const DEFAULT_CURSOR_STATE_FIELD = "cursor";
const DEFAULT_LABEL_FADE_DELAY_MS = 2400;
const SEED_ORIGIN = Symbol("markora-collab-seed");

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
 * `y-webrtc`, `createBroadcastChannelSync`, `createWebSocketSync`, or any
 * custom Yjs update transport.
 */
export function createCollabExtension(options: CollabExtensionOptions) {
  const { doc: yDoc, fragment } = resolveFragment(options);
  const awareness = options.awareness;
  if (awareness && awareness.doc !== yDoc) {
    throw new TypeError("Collab `awareness` must be bound to the same Y.Doc as `doc`/`fragment`.");
  }
  const cursorStateField = options.cursorStateField ?? DEFAULT_CURSOR_STATE_FIELD;
  if (typeof cursorStateField !== "string" || !cursorStateField.trim()) {
    throw new TypeError("Collab `cursorStateField` must be a non-empty string.");
  }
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
  const labelBehavior: CollabCursorLabelBehavior = cursorConfig?.labelBehavior ?? "auto";
  const labelFadeDelayMs = typeof cursorConfig?.labelFadeDelayMs === "number"
    && Number.isFinite(cursorConfig.labelFadeDelayMs)
    && cursorConfig.labelFadeDelayMs >= 0
    ? cursorConfig.labelFadeDelayMs
    : DEFAULT_LABEL_FADE_DELAY_MS;
  const captureTimeout =
    undoConfig && typeof undoConfig.captureTimeout === "number"
    && Number.isFinite(undoConfig.captureTimeout)
    && undoConfig.captureTimeout >= 0
      ? undoConfig.captureTimeout
      : undefined;

  return defineMarkdownEditorExtension({
    name: "markora-collab",
    version: MARKORA_VERSION,
    compatibility: { extensionApi: "^1.5.0", markora: "^0.1.0" },
    createRuntime({ codec, getState, ids, ownerDocument, runCommand }) {
      const ySyncId = ids.qualify("y-sync");
      let synced = false;
      let setupComplete = false;
      let pendingFirstRenderCallback = false;

      let autoAssignedColor = Boolean(
        options.user && !(options.user.color && options.user.color.trim()),
      );
      let currentUser: CollabUser | null = options.user
        ? normalizeUser(
            options.user,
            yDoc.clientID,
            awareness
              ? readPeers(awareness, yDoc.clientID, cursorStateField).map((p) => p.user.color)
              : undefined,
          )
        : null;

      if (options.initialMarkdown !== undefined && fragment.length === 0) {
        seedYDocFromMarkdown(codec, fragment, options.initialMarkdown, { force: false });
      }

      if (awareness && currentUser) {
        setLocalAwarenessField(awareness, "user", currentUser);
      }

      const undoCmd: Command = (state, dispatch, view) => (
        Boolean(
          undoConfig
          && (!view || view.editable)
          && !view?.composing
          && yUndoCommand(state, dispatch, view),
        )
      );
      const redoCmd: Command = (state, dispatch, view) => (
        Boolean(
          undoConfig
          && (!view || view.editable)
          && !view?.composing
          && yRedoCommand(state, dispatch, view),
        )
      );

      const plugins: MarkdownEditorPluginContributionFactory<undefined>[] = [{
        id: "y-sync",
        create: () => ySyncPlugin(fragment, {
          onFirstRender: () => {
            synced = true;
            if (setupComplete) {
              options.onFirstRender?.();
            } else {
              pendingFirstRenderCallback = true;
            }
          },
        }) as ProseMirrorPlugin,
      }];

      let activityTracker: CursorActivityTracker | null = null;

      if (awareness && cursorConfig) {
        activityTracker = createCursorActivityTracker({
          awareness,
          localClientId: yDoc.clientID,
          cursorStateField,
          labelBehavior,
          labelFadeDelayMs,
        });

        plugins.push({
          id: "collab-cursors",
          after: [ySyncId],
          create: () => createCollabCursorsPlugin({
            awareness,
            doc: yDoc,
            fragment,
            cursorStateField,
            ownerDocument,
            showCodeBlockCursors: cursorConfig.showCodeBlockCursors !== false,
            renderCursor: cursorConfig.renderCursor,
            awarenessStateFilter: cursorConfig.awarenessStateFilter,
            activityTracker: activityTracker!,
          }),
        });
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
            if (captureTimeout !== undefined) {
              const originalInit = plugin.spec.state?.init;
              if (originalInit && plugin.spec.state) {
                plugin.spec.state.init = (config, state) => {
                  const undoState = originalInit(config, state);
                  if (undoState?.undoManager) {
                    undoState.undoManager.captureTimeout = captureTimeout;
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
          autoAssignedColor = !(nextUser.color && nextUser.color.trim());
          const normalized = normalizeUser(
            nextUser,
            yDoc.clientID,
            awareness
              ? readPeers(awareness, yDoc.clientID, cursorStateField).map((p) => p.user.color)
              : undefined,
          );
          currentUser = normalized;
          if (awareness) {
            setLocalAwarenessField(awareness, "user", normalized);
          }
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
        readOnlyCommands: ["setUser"],
        state,
        plugins,
        history: {
          undo: undoCmd,
          redo: redoCmd,
          preservePluginsOnReset: true,
          classifyRemoteTransaction(transaction) {
            const syncMeta = transaction.getMeta(ySyncPluginKey) as
              | { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean }
              | undefined;
            if (syncMeta?.isChangeOrigin && !syncMeta.isUndoRedoOperation) {
              return "extension:markora-collab";
            }
            return undefined;
          },
        },
        setup({ lifecycle }) {
          setupComplete = true;
          if (pendingFirstRenderCallback) {
            pendingFirstRenderCallback = false;
            options.onFirstRender?.();
          }

          if (!awareness) return;

          activityTracker?.syncFromAwareness();

          const resolveAutoColorCollision = (peers: readonly CollabPeer[]) => {
            if (!autoAssignedColor || !currentUser) return;
            const myColor = currentUser.color.toLowerCase();
            // Deterministic tie-breaker: only the higher clientID steps forward
            // so concurrent peers never ping-pong.
            const hasLowerClientConflict = peers.some(
              (peer) => peer.clientId < yDoc.clientID && peer.user.color.toLowerCase() === myColor,
            );
            if (!hasLowerClientConflict) return;
            const taken = peers.map((peer) => peer.user.color);
            const nextColor = pickCollabColor(
              currentUser.id || currentUser.name || yDoc.clientID,
              taken,
            );
            if (nextColor.toLowerCase() !== myColor) {
              currentUser = Object.freeze({ ...currentUser, color: nextColor });
              setLocalAwarenessField(awareness, "user", currentUser);
            }
          };

          let lastPeers = readPeers(awareness, yDoc.clientID, cursorStateField);
          resolveAutoColorCollision(lastPeers);
          if (options.onPeersChange && lastPeers.length > 0) {
            options.onPeersChange(lastPeers);
          }

          const handleAwarenessChange = () => {
            activityTracker?.syncFromAwareness();
            const nextPeers = readPeers(awareness, yDoc.clientID, cursorStateField);
            const peersChanged = !samePeers(lastPeers, nextPeers);
            if (peersChanged) {
              lastPeers = nextPeers;
            }
            resolveAutoColorCollision(nextPeers);
            if (peersChanged) {
              options.onPeersChange?.(nextPeers);
            }
          };

          awareness.on("change", handleAwarenessChange);

          lifecycle.addCleanup(() => {
            activityTracker?.destroy();
            awareness.off("change", handleAwarenessChange);
            try {
              if (awareness.getLocalState() !== null) {
                awareness.setLocalStateField(cursorStateField, null);
              }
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
