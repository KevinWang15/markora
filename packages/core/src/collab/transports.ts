import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as Y from "yjs";
import {
  type Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";

export type BroadcastChannelSyncHandle = Readonly<{
  /** Disconnect from the broadcast channel and remove local awareness state. */
  destroy(): void;
}>;

export type WebSocketSyncStatus = "connecting" | "connected" | "disconnected";

export type WebSocketSyncOptions = Readonly<{
  /** Called whenever the WebSocket connection state changes. */
  onStatusChange?: (status: WebSocketSyncStatus) => void;
  /** Called when the initial Yjs sync completes (`true`) or resets on disconnect (`false`). */
  onSynced?: (synced: boolean) => void;
  /** Minimum reconnect backoff delay in milliseconds. Default: 500. */
  reconnectMinDelayMs?: number;
  /** Maximum reconnect backoff delay in milliseconds. Default: 10000. */
  reconnectMaxDelayMs?: number;
  /** Custom WebSocket constructor (defaults to global `WebSocket`). */
  WebSocket?: typeof WebSocket;
}>;

export type WebSocketSyncHandle = Readonly<{
  /** Close the WebSocket connection, cancel reconnects, and clear local awareness. */
  destroy(): void;
  /** Current connection status. */
  getStatus(): WebSocketSyncStatus;
  /** Whether the initial Yjs sync step with the server has completed. */
  isSynced(): boolean;
}>;

/**
 * Safely update a single field on local Yjs Awareness state, re-initializing
 * the local state map if a prior transport disconnect set it to `null`.
 */
export function setLocalAwarenessField(
  awareness: Awareness,
  field: string,
  value: unknown,
): void {
  if (awareness.getLocalState() === null) {
    awareness.setLocalState({ [field]: value });
  } else {
    awareness.setLocalStateField(field, value);
  }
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

function toUint8Array(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  return null;
}

  const handleMessage = (message: SyncMessage) => {
    if (destroyed || !message || typeof message !== "object" || message.sender === senderId) {
      return;
    }

    try {
      if (message.type === "doc-update") {
        const update = toUint8Array(message.update);
        if (update) {
          Y.applyUpdate(doc, update, BROADCAST_ORIGIN);
        }
      } else if (message.type === "sync-request") {
        const sv = toUint8Array(message.stateVector);
        if (sv) {
          const diff = Y.encodeStateAsUpdate(doc, sv);
          if (diff.byteLength > 2) {
            post({ type: "doc-update", sender: senderId, update: diff });
          }
          if (awareness && awareness.getLocalState()) {
            post({
              type: "awareness-update",
              sender: senderId,
              update: encodeAwarenessUpdate(awareness, [doc.clientID]),
            });
          }
        }
      } else if (message.type === "awareness-update" && awareness) {
        const update = toUint8Array(message.update);
        if (update) {
          applyAwarenessUpdate(awareness, update, BROADCAST_ORIGIN);
        }
      }
    } catch {
      // Ignore malformed cross-tab messages without disrupting editing.
    }
  };

  if (bc) {
    bc.addEventListener("message", (event) => {
      handleMessage(event.data as SyncMessage);
    });
  } else {
    let localPeers = localChannelRegistry.get(channelName);
    if (!localPeers) {
      localPeers = new Set();
      localChannelRegistry.set(channelName, localPeers);
    }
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
    // Only broadcast changes affecting our own local client so multi-transport
    // rooms never re-echo remote peer awareness across transports.
    const changedLocal =
      changes.added.includes(doc.clientID)
      || changes.updated.includes(doc.clientID)
      || changes.removed.includes(doc.clientID);
    if (!changedLocal) return;
    post({
      type: "awareness-update",
      sender: senderId,
      update: encodeAwarenessUpdate(awareness, [doc.clientID]),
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

  const teardown = () => {
    if (destroyed) return;
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("pagehide", handlePageHide);
    }
    doc.off("update", onDocUpdate);
    if (awareness) {
      try {
        removeAwarenessStates(awareness, [doc.clientID], "local");
      } catch {
        // Awareness may already be destroyed.
      }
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
  };

  const handlePageHide = (event: PageTransitionEvent) => {
    if (event.persisted) return;
    teardown();
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", handlePageHide);
  }

  return Object.freeze({
    destroy: teardown,
  });
}

// ---------------------------------------------------------------------------
// Standard Yjs WebSocket sync transport (`y-protocols` binary framing)
// ---------------------------------------------------------------------------

const WS_MSG_SYNC = 0;
const WS_MSG_AWARENESS = 1;
const WS_ORIGIN = Symbol("markora-collab-websocket");
const TERMINAL_WS_CLOSE_CODES = new Set([1008, 1009]);

/**
 * Connect a Y.Doc + optional Awareness to a standard Yjs WebSocket room
 * endpoint (compatible with `@markora/collab-server`, `y-websocket`, and any
 * server speaking `y-protocols` binary framing).
 */
export function createWebSocketSync(
  doc: Y.Doc,
  awareness: Awareness | undefined,
  url: string,
  options: WebSocketSyncOptions = {},
): WebSocketSyncHandle {
  if (typeof url !== "string" || !url.trim()) {
    throw new TypeError("WebSocket sync URL must be a non-empty string.");
  }

  const WebSocketCtor = options.WebSocket ?? globalThis.WebSocket;
  if (typeof WebSocketCtor !== "function") {
    throw new Error("WebSocket is not available in this environment.");
  }

  const minDelay = Math.max(50, options.reconnectMinDelayMs ?? 500);
  const maxDelay = Math.max(minDelay, options.reconnectMaxDelayMs ?? 10_000);

  let destroyed = false;
  let status: WebSocketSyncStatus = "disconnected";
  let synced = false;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let ws: WebSocket | null = null;
  let blobChain: Promise<void> = Promise.resolve();
  const wsRemoteClientIds = new Set<number>();

  const setStatus = (next: WebSocketSyncStatus) => {
    if (status === next) return;
    status = next;
    options.onStatusChange?.(next);
  };

  const setSynced = (next: boolean) => {
    if (synced === next) return;
    synced = next;
    options.onSynced?.(next);
  };

  const sendBinary = (payload: Uint8Array) => {
    if (!ws || ws.readyState !== 1 /* WebSocket.OPEN */) return;
    try {
      ws.send(payload);
    } catch {
      // Close handler will trigger reconnect.
    }
  };

  const handleBinaryPayload = (socket: WebSocket, data: Uint8Array) => {
    if (destroyed || ws !== socket || data.byteLength === 0) return;
    try {
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === WS_MSG_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, WS_MSG_SYNC);
        const syncType = syncProtocol.readSyncMessage(decoder, encoder, doc, WS_ORIGIN);
        if (encoding.length(encoder) > 1) {
          sendBinary(encoding.toUint8Array(encoder));
        }
        if (syncType === syncProtocol.messageYjsSyncStep2) {
          setSynced(true);
        }
      } else if (messageType === WS_MSG_AWARENESS && awareness) {
        applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), WS_ORIGIN);
      }
    } catch {
      // Ignore malformed frames without disrupting the editor.
    }
  };

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (destroyed || origin === WS_ORIGIN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, WS_MSG_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    sendBinary(encoding.toUint8Array(encoder));
  };

  const onAwarenessUpdate = (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (destroyed || !awareness) return;
    if (origin === WS_ORIGIN) {
      for (const id of changes.added) {
        if (id !== doc.clientID) wsRemoteClientIds.add(id);
      }
      for (const id of changes.updated) {
        if (id !== doc.clientID) wsRemoteClientIds.add(id);
      }
      for (const id of changes.removed) {
        wsRemoteClientIds.delete(id);
      }
      return;
    }
    // Only send our own clientID's awareness updates so a second local transport
    // cannot accidentally claim ownership of another tab's clientID on the server.
    const changedLocal =
      changes.added.includes(doc.clientID)
      || changes.updated.includes(doc.clientID)
      || changes.removed.includes(doc.clientID);
    if (!changedLocal) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, WS_MSG_AWARENESS);
    encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, [doc.clientID]));
    sendBinary(encoding.toUint8Array(encoder));
  };

  doc.on("update", onDocUpdate);
  awareness?.on("update", onAwarenessUpdate);

  const scheduleReconnect = () => {
    if (destroyed || reconnectTimer !== null) return;
    const baseDelay = Math.min(maxDelay, minDelay * (2 ** Math.min(reconnectAttempt, 6)));
    const jitter = Math.round(baseDelay * 0.2 * Math.random());
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, baseDelay + jitter);
  };

  const connect = () => {
    if (destroyed) return;
    setStatus("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocketCtor(url);
    } catch {
      setStatus("disconnected");
      scheduleReconnect();
      return;
    }
    ws = socket;
    socket.binaryType = "arraybuffer";

    socket.addEventListener("open", () => {
      if (destroyed || ws !== socket) {
        try { socket.close(); } catch { /* ignore */ }
        return;
      }
      reconnectAttempt = 0;
      setStatus("connected");

      const syncEnc = encoding.createEncoder();
      encoding.writeVarUint(syncEnc, WS_MSG_SYNC);
      syncProtocol.writeSyncStep1(syncEnc, doc);
      sendBinary(encoding.toUint8Array(syncEnc));

      if (awareness && awareness.getLocalState() !== null) {
        const awEnc = encoding.createEncoder();
        encoding.writeVarUint(awEnc, WS_MSG_AWARENESS);
        encoding.writeVarUint8Array(awEnc, encodeAwarenessUpdate(awareness, [doc.clientID]));
        sendBinary(encoding.toUint8Array(awEnc));
      }
    });

    socket.addEventListener("message", (event: MessageEvent) => {
      if (destroyed || ws !== socket) return;
      const raw = event.data;
      if (raw instanceof ArrayBuffer) {
        handleBinaryPayload(socket, new Uint8Array(raw));
      } else if (ArrayBuffer.isView(raw)) {
        handleBinaryPayload(socket, new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
      } else if (typeof Blob !== "undefined" && raw instanceof Blob) {
        blobChain = blobChain
          .then(() => raw.arrayBuffer())
          .then((buf) => {
            handleBinaryPayload(socket, new Uint8Array(buf));
          })
          .catch(() => {
            // Ignore transient Blob decode failures.
          });
      }
    });

    const handleClose = (event: CloseEvent) => {
      if (ws !== socket) return;
      ws = null;
      setSynced(false);
      setStatus("disconnected");
      if (awareness && !destroyed && wsRemoteClientIds.size > 0) {
        const toRemove = [...wsRemoteClientIds];
        wsRemoteClientIds.clear();
        removeAwarenessStates(awareness, toRemove, WS_ORIGIN);
      } else {
        wsRemoteClientIds.clear();
      }
      if (!destroyed && !TERMINAL_WS_CLOSE_CODES.has(event.code)) {
        scheduleReconnect();
      }
    };

    socket.addEventListener("close", handleClose);
    socket.addEventListener("error", () => {
      if (socket.readyState === 0 || socket.readyState === 1) {
        try { socket.close(); } catch { /* ignore */ }
      }
    });
  };

  const teardown = () => {
    if (destroyed) return;
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("pagehide", handlePageHide);
    }
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    doc.off("update", onDocUpdate);
    // Broadcast our removal while the socket is still open and `destroyed` is
    // still false so remote peers immediately drop our cursor.
    if (awareness) {
      try {
        removeAwarenessStates(awareness, [doc.clientID], "local");
      } catch {
        // Awareness may already be destroyed.
      }
      awareness.off("update", onAwarenessUpdate);
    }
    wsRemoteClientIds.clear();
    destroyed = true;
    if (ws) {
      const active = ws;
      ws = null;
      try {
        active.close(1000, "Client disconnected");
      } catch {
        // ignore
      }
    }
    setSynced(false);
    setStatus("disconnected");
  };

  const handlePageHide = (event: PageTransitionEvent) => {
    if (event.persisted) return;
    teardown();
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", handlePageHide);
  }

  connect();

  return Object.freeze({
    destroy: teardown,
    getStatus: () => status,
    isSynced: () => synced,
  });
}
