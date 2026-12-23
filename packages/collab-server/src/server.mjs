import http from "node:http";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { WebSocketServer, WebSocket } from "ws";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const ROOM_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  "https://kevinwang15.github.io",
  "https://markora-demo-backend.zoco.cc",
  "http://localhost",
  "http://127.0.0.1",
]);

/**
 * Check whether an HTTP Origin header is permitted to connect to the relay.
 * Exact matches pass; `http://localhost` and `http://127.0.0.1` entries match
 * any loopback port; `"*"` allows all origins.
 */
export function isOriginAllowed(origin, allowedOrigins) {
  if (!origin) return true;
  if (allowedOrigins.includes("*")) return true;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  const normalizedOrigin = `${parsed.protocol}//${parsed.host}`.toLowerCase();
  const originWithoutPort = `${parsed.protocol}//${parsed.hostname}`.toLowerCase();
  for (const rawAllowed of allowedOrigins) {
    const allowed = rawAllowed.trim().toLowerCase().replace(/\/+$/, "");
    if (!allowed) continue;
    if (allowed === normalizedOrigin) return true;
    if (
      (allowed === "http://localhost" || allowed === "http://127.0.0.1")
      && originWithoutPort === allowed
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Parse a WebSocket request path like `/rooms/playground` or `/playground` into
 * a validated room name, or return `null` if invalid.
 */
export function parseRoomName(urlPath) {
  if (typeof urlPath !== "string") return null;
  const pathname = urlPath.split("?")[0] ?? "";
  const stripped = pathname.startsWith("/rooms/")
    ? pathname.slice("/rooms/".length)
    : pathname.replace(/^\/+/, "");
  const clean = stripped.replace(/\/+$/, "");
  if (!clean || clean.includes("/")) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    return null;
  }
  return ROOM_NAME_RE.test(decoded) ? decoded : null;
}

function safeSend(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(payload);
  } catch {
    // Socket closed mid-write; close handler will clean up.
  }
}

function encodeSyncStep1(doc) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_SYNC);
  syncProtocol.writeSyncStep1(encoder, doc);
  return encoding.toUint8Array(encoder);
}

function encodeDocUpdate(update) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

function encodeAwarenessMessage(awareness, clientIds) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_AWARENESS);
  encoding.writeVarUint8Array(
    encoder,
    awarenessProtocol.encodeAwarenessUpdate(awareness, clientIds),
  );
  return encoding.toUint8Array(encoder);
}

/**
 * Create a lightweight, production-hardened Yjs WebSocket relay server
 * implementing the standard `y-protocols` binary sync + awareness protocol.
 */
export function createCollabServer(options = {}) {
  const host = options.host ?? "0.0.0.0";
  const port = options.port ?? 8080;
  const allowedOrigins = options.allowedOrigins ?? [...DEFAULT_ALLOWED_ORIGINS];
  const maxRooms = options.maxRooms ?? 200;
  const maxClientsPerRoom = options.maxClientsPerRoom ?? 50;
  const maxTotalConnections = options.maxTotalConnections ?? 500;
  const maxPayloadBytes = options.maxPayloadBytes ?? 256 * 1024;
  const maxDocBytes = options.maxDocBytes ?? 512 * 1024;
  const roomIdleTtlMs = options.roomIdleTtlMs ?? 15 * 60 * 1000;
  const heartbeatMs = options.heartbeatMs ?? 25_000;
  const startedAt = Date.now();

  /** @type {Map<string, ReturnType<typeof createRoom>>} */
  const rooms = new Map();
  let totalConnections = 0;

  function createRoom(name) {
    const doc = new Y.Doc({ gc: true });
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null);

    /** @type {Map<WebSocket, Set<number>>} */
    const clients = new Map();
    let idleTimer = null;
    let destroyed = false;

    const cancelIdleTimer = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const scheduleIdleCleanup = () => {
      cancelIdleTimer();
      if (clients.size > 0 || destroyed) return;
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (clients.size === 0 && !destroyed) {
          destroyRoom();
        }
      }, roomIdleTtlMs);
      idleTimer.unref?.();
    };

    const onDocUpdate = (update, origin) => {
      if (destroyed) return;
      const message = encodeDocUpdate(update);
      for (const client of clients.keys()) {
        if (client !== origin) {
          safeSend(client, message);
        }
      }
    };

    const onAwarenessUpdate = ({ added, updated, removed }, origin) => {
      if (destroyed) return;
      const changed = [...added, ...updated, ...removed];
      if (changed.length === 0) return;

      if (origin instanceof WebSocket) {
        const controlled = clients.get(origin);
        if (controlled) {
          for (const id of added) controlled.add(id);
          for (const id of updated) controlled.add(id);
          for (const id of removed) controlled.delete(id);
        }
      }

      const message = encodeAwarenessMessage(awareness, changed);
      for (const client of clients.keys()) {
        if (client !== origin) {
          safeSend(client, message);
        }
      }
    };

    doc.on("update", onDocUpdate);
    awareness.on("update", onAwarenessUpdate);

    const destroyRoom = () => {
      if (destroyed) return;
      destroyed = true;
      cancelIdleTimer();
      doc.off("update", onDocUpdate);
      awareness.off("update", onAwarenessUpdate);
      for (const client of [...clients.keys()]) {
        try {
          client.close(1001, "Room closed");
        } catch {
          // ignore
        }
      }
      clients.clear();
      awareness.destroy();
      doc.destroy();
      rooms.delete(name);
    };

    return {
      name,
      doc,
      awareness,
      clients,
      lastActiveAt: Date.now(),
      cancelIdleTimer,
      scheduleIdleCleanup,
      destroy: destroyRoom,
    };
  }

  function getOrCreateRoom(name) {
    const existing = rooms.get(name);
    if (existing) {
      existing.cancelIdleTimer();
      existing.lastActiveAt = Date.now();
      return existing;
    }

    if (rooms.size >= maxRooms) {
      // Evict the oldest idle room before rejecting new rooms.
      let oldestIdle = null;
      for (const room of rooms.values()) {
        if (room.clients.size === 0) {
          if (!oldestIdle || room.lastActiveAt < oldestIdle.lastActiveAt) {
            oldestIdle = room;
          }
        }
      }
      if (oldestIdle) {
        oldestIdle.destroy();
      } else {
        return null;
      }
    }

    const room = createRoom(name);
    rooms.set(name, room);
    return room;
  }

  const httpServer = http.createServer((req, res) => {
    const pathname = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && pathname === "/healthz") {
      const body = JSON.stringify({
        ok: true,
        rooms: rooms.size,
        connections: totalConnections,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      });
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(body);
      return;
    }

    if (req.method === "GET" && pathname === "/robots.txt") {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      });
      res.end("User-agent: *\nDisallow: /\n");
      return;
    }

    if (req.method === "GET" && pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end("Markora Yjs collaboration relay. Connect via WebSocket at /rooms/<room>.\n");
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found\n");
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes,
  });

  httpServer.on("upgrade", (req, socket, head) => {
    const origin = req.headers.origin;
    if (!isOriginAllowed(origin, allowedOrigins)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const roomName = parseRoomName(req.url ?? "");
    if (!roomName) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    if (totalConnections >= maxTotalConnections) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const room = getOrCreateRoom(roomName);
    if (!room) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    if (room.clients.size >= maxClientsPerRoom) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req, room);
    });
  });

  wss.on("connection", (ws, _req, room) => {
    ws.binaryType = "arraybuffer";
    totalConnections += 1;
    let alive = true;
    const controlledIds = new Set();
    room.clients.set(ws, controlledIds);
    room.lastActiveAt = Date.now();
    room.cancelIdleTimer();

    ws.on("pong", () => {
      alive = true;
    });

    ws.on("message", (rawData) => {
      alive = true;
      room.lastActiveAt = Date.now();

      const data = rawData instanceof ArrayBuffer
        ? new Uint8Array(rawData)
        : Array.isArray(rawData)
          ? new Uint8Array(Buffer.concat(rawData))
          : new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.byteLength);

      if (data.byteLength === 0) return;

      try {
        const decoder = decoding.createDecoder(data);
        const messageType = decoding.readVarUint(decoder);

        if (messageType === MSG_SYNC) {
          // Guard against unbounded document growth before applying remote writes.
          const currentSize = Y.encodeStateAsUpdate(room.doc).byteLength;
          if (currentSize + data.byteLength > maxDocBytes) {
            ws.close(1009, "Document size limit exceeded");
            return;
          }

          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MSG_SYNC);
          syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
          if (encoding.length(encoder) > 1) {
            safeSend(ws, encoding.toUint8Array(encoder));
          }
        } else if (messageType === MSG_AWARENESS) {
          const update = decoding.readVarUint8Array(decoder);
          awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
        }
      } catch {
        // Ignore malformed frames without crashing the room or server.
      }
    });

    const cleanupConnection = () => {
      if (!room.clients.has(ws)) return;
      const owned = [...(room.clients.get(ws) ?? [])];
      room.clients.delete(ws);
      totalConnections = Math.max(0, totalConnections - 1);
      room.lastActiveAt = Date.now();

      if (owned.length > 0) {
        awarenessProtocol.removeAwarenessStates(room.awareness, owned, null);
      }

      if (room.clients.size === 0) {
        room.scheduleIdleCleanup();
      }
    };

    ws.on("close", cleanupConnection);
    ws.on("error", cleanupConnection);

    // Send initial sync step 1 and current room awareness immediately.
    safeSend(ws, encodeSyncStep1(room.doc));
    const existingClients = [...room.awareness.getStates().keys()];
    if (existingClients.length > 0) {
      safeSend(ws, encodeAwarenessMessage(room.awareness, existingClients));
    }

    // Store heartbeat probe accessor on socket.
    ws.__markoraHeartbeat = () => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    };
  });

  const heartbeatTimer = heartbeatMs > 0
    ? setInterval(() => {
        for (const ws of wss.clients) {
          ws.__markoraHeartbeat?.();
        }
      }, heartbeatMs)
    : null;
  heartbeatTimer?.unref?.();

  return {
    httpServer,
    wss,
    getStats: () => ({
      rooms: rooms.size,
      connections: totalConnections,
    }),
    async start() {
      await new Promise((resolve, reject) => {
        httpServer.once("error", reject);
        httpServer.listen(port, host, () => {
          httpServer.off("error", reject);
          resolve();
        });
      });
      const address = httpServer.address();
      return {
        host,
        port: typeof address === "object" && address ? address.port : port,
      };
    },
    async close() {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      for (const room of [...rooms.values()]) {
        room.destroy();
      }
      await new Promise((resolve) => wss.close(() => resolve()));
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}
