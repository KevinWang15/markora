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
const RESERVED_ROOMS = new Set(["healthz", "robots.txt", "rooms"]);
const MAX_AWARENESS_IDS_PER_CLIENT = 4;
const MAX_INVALID_FRAMES = 8;
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
const CLOSE_GRACE_MS = 2_000;

export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  "https://kevinwang15.github.io",
  "https://markora-demo-backend.zoco.cc",
  "http://localhost",
  "http://127.0.0.1",
]);

function normalizeOriginEntry(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed === "*") return "*";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Check whether an HTTP Origin header is permitted to connect to the relay.
 * Missing Origin (non-browser clients) passes; exact origin matches pass;
 * `http://localhost` and `http://127.0.0.1` match any loopback port; `"*"` allows all.
 */
export function isOriginAllowed(origin, allowedOrigins) {
  if (!origin) return true;
  const trimmedOrigin = origin.trim();
  let parsed;
  try {
    parsed = new URL(trimmedOrigin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  // Reject malformed Origins carrying userinfo, paths, queries, or fragments.
  if (parsed.origin.toLowerCase() !== trimmedOrigin.replace(/\/+$/, "").toLowerCase()) {
    return false;
  }

  const normalizedOrigin = parsed.origin.toLowerCase();
  const originWithoutPort = `${parsed.protocol}//${parsed.hostname}`.toLowerCase();
  for (const rawAllowed of allowedOrigins) {
    const allowed = normalizeOriginEntry(rawAllowed);
    if (!allowed) continue;
    if (allowed === "*") return true;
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
  if (!pathname.startsWith("/") || pathname.includes("//")) return null;
  const trimmed = pathname.endsWith("/") && pathname.length > 1
    ? pathname.slice(0, -1)
    : pathname;
  const stripped = trimmed.startsWith("/rooms/")
    ? trimmed.slice("/rooms/".length)
    : trimmed.slice(1);
  if (!stripped || stripped.includes("/")) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    return null;
  }
  if (RESERVED_ROOMS.has(decoded.toLowerCase())) return null;
  return ROOM_NAME_RE.test(decoded) ? decoded : null;
}

function safeSend(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    ws.terminate();
    return;
  }
  try {
    ws.send(payload, (err) => {
      if (err) {
        try { ws.terminate(); } catch { /* ignore */ }
      }
    });
  } catch {
    // Socket closed mid-write; close handler will clean up.
  }
}

function abortUpgrade(socket, statusCode, statusText) {
  if (socket.destroyed) return;
  const body = `${statusText}\n`;
  const response =
    `HTTP/1.1 ${statusCode} ${statusText}\r\n`
    + "Content-Type: text/plain; charset=utf-8\r\n"
    + `Content-Length: ${Buffer.byteLength(body)}\r\n`
    + "Connection: close\r\n"
    + "\r\n"
    + body;
  socket.once("finish", () => socket.destroy());
  socket.end(response);
}

function encodeSyncStep1(doc) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_SYNC);
  syncProtocol.writeSyncStep1(encoder, doc);
  return encoding.toUint8Array(encoder);
}

function encodeSyncStep2(doc, stateVector) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_SYNC);
  syncProtocol.writeSyncStep2(encoder, doc, stateVector);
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
 * Inspect an incoming awareness binary update without mutating `awareness`,
 * returning the list of clientIDs it attempts to update or `null` if malformed.
 */
function inspectAwarenessUpdateClientIds(update) {
  try {
    const decoder = decoding.createDecoder(update);
    const len = decoding.readVarUint(decoder);
    if (len > MAX_AWARENESS_IDS_PER_CLIENT * 2) return null;
    const ids = [];
    for (let i = 0; i < len; i += 1) {
      const clientId = decoding.readVarUint(decoder);
      decoding.readVarUint(decoder); // clock
      const rawState = decoding.readVarString(decoder);
      JSON.parse(rawState);
      ids.push(clientId);
    }
    return ids;
  } catch {
    return null;
  }
}

function extractClientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      // Take the right-most hop added by our trusted reverse proxy.
      const parts = forwarded.split(",").map((s) => s.trim()).filter(Boolean);
      const last = parts[parts.length - 1];
      if (last) return last;
    }
  }
  return req.socket.remoteAddress ?? "unknown";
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
  const maxConnectionsPerIp = options.maxConnectionsPerIp ?? 30;
  const maxDocBytes = options.maxDocBytes ?? 512 * 1024;
  // Ensure maxPayloadBytes can carry a full SyncStep2 up to maxDocBytes + framing.
  const maxPayloadBytes = options.maxPayloadBytes ?? Math.max(640 * 1024, maxDocBytes + 64 * 1024);
  const maxAwarenessBytes = options.maxAwarenessBytes ?? 16 * 1024;
  const roomIdleTtlMs = options.roomIdleTtlMs ?? 15 * 60 * 1000;
  const heartbeatMs = options.heartbeatMs ?? 25_000;
  const trustProxy = Boolean(options.trustProxy);
  const startedAt = Date.now();

  /** @type {Map<string, ReturnType<typeof createRoom>>} */
  const rooms = new Map();
  /** @type {Map<string, number>} */
  const connectionsByIp = new Map();
  /** @type {WeakMap<WebSocket, { alive: boolean; invalidFrames: number; ip: string }>} */
  const socketState = new WeakMap();
  let totalConnections = 0;
  let closing = false;

  function incrementIp(ip) {
    connectionsByIp.set(ip, (connectionsByIp.get(ip) ?? 0) + 1);
  }

  function decrementIp(ip) {
    const next = (connectionsByIp.get(ip) ?? 1) - 1;
    if (next <= 0) {
      connectionsByIp.delete(ip);
    } else {
      connectionsByIp.set(ip, next);
    }
  }

  function createRoom(name) {
    const doc = new Y.Doc({ gc: true });
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null);
    // WebSocket ping/pong governs connection liveness; disable Awareness's
    // background 3s timeout interval so idle rooms don't hold live timers and
    // backgrounded browser tabs aren't falsely stripped while connected.
    if (awareness._checkInterval) {
      clearInterval(awareness._checkInterval);
      awareness._checkInterval = 0;
    }

    /** @type {Map<WebSocket, Set<number>>} */
    const clients = new Map();
    /** @type {Map<number, WebSocket>} */
    const ownerByClientId = new Map();
    let approxDocBytes = Y.encodeStateAsUpdate(doc).byteLength;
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
      approxDocBytes += update.byteLength;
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
          for (const id of added) {
            controlled.add(id);
            ownerByClientId.set(id, origin);
          }
          for (const id of updated) {
            controlled.add(id);
            ownerByClientId.set(id, origin);
          }
          for (const id of removed) {
            controlled.delete(id);
            if (ownerByClientId.get(id) === origin) {
              ownerByClientId.delete(id);
            }
          }
        }
      } else {
        for (const id of removed) {
          ownerByClientId.delete(id);
        }
      }

      const message = encodeAwarenessMessage(awareness, changed);
      for (const client of clients.keys()) {
        if (client !== origin) {
          safeSend(client, message);
        }
      }

      // Prune removed IDs from `awareness.meta` so long-lived rooms don't leak memory.
      for (const id of removed) {
        if (!awareness.states.has(id)) {
          awareness.meta.delete(id);
        }
      }
    };

    doc.on("update", onDocUpdate);
    awareness.on("update", onAwarenessUpdate);

    const wouldExceedDocLimit = (update) => {
      if (approxDocBytes + update.byteLength <= maxDocBytes) {
        return false;
      }
      const exactSize = Y.encodeStateAsUpdate(doc).byteLength;
      approxDocBytes = exactSize;
      if (exactSize + update.byteLength <= maxDocBytes) {
        return false;
      }
      const diff = Y.diffUpdate(update, Y.encodeStateVector(doc));
      return exactSize + diff.byteLength > maxDocBytes;
    };

    const destroyRoom = () => {
      if (destroyed) return;
      destroyed = true;
      cancelIdleTimer();
      doc.off("update", onDocUpdate);
      awareness.off("update", onAwarenessUpdate);
      for (const client of [...clients.keys()]) {
        const meta = socketState.get(client);
        if (meta) decrementIp(meta.ip);
        totalConnections = Math.max(0, totalConnections - 1);
        try {
          client.close(1001, "Room closed");
        } catch {
          // ignore
        }
      }
      clients.clear();
      ownerByClientId.clear();
      awareness.destroy();
      doc.destroy();
      rooms.delete(name);
    };

    return {
      name,
      doc,
      awareness,
      clients,
      ownerByClientId,
      lastActiveAt: Date.now(),
      wouldExceedDocLimit,
      cancelIdleTimer,
      scheduleIdleCleanup,
      destroy: destroyRoom,
    };
  }

  function findOldestIdleRoom() {
    let oldestIdle = null;
    for (const room of rooms.values()) {
      if (room.clients.size === 0) {
        if (!oldestIdle || room.lastActiveAt < oldestIdle.lastActiveAt) {
          oldestIdle = room;
        }
      }
    }
    return oldestIdle;
  }

  function canAcceptRoom(roomName) {
    const existing = rooms.get(roomName);
    if (existing) {
      return existing.clients.size < maxClientsPerRoom;
    }
    if (rooms.size < maxRooms) {
      return true;
    }
    return findOldestIdleRoom() !== null;
  }

  function getOrCreateRoom(name) {
    const existing = rooms.get(name);
    if (existing) {
      existing.cancelIdleTimer();
      existing.lastActiveAt = Date.now();
      return existing;
    }

    if (rooms.size >= maxRooms) {
      const oldestIdle = findOldestIdleRoom();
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
    const method = req.method ?? "GET";
    const isKnownRoute = pathname === "/healthz" || pathname === "/robots.txt" || pathname === "/";

    if (isKnownRoute && method !== "GET" && method !== "HEAD") {
      res.writeHead(405, {
        Allow: "GET, HEAD",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Method Not Allowed\n");
      return;
    }

    if (pathname === "/healthz") {
      const body = JSON.stringify({
        ok: true,
        rooms: rooms.size,
        connections: totalConnections,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      });
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(method === "HEAD" ? undefined : body);
      return;
    }

    if (pathname === "/robots.txt") {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(method === "HEAD" ? undefined : "User-agent: *\nDisallow: /\n");
      return;
    }

    if (pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(
        method === "HEAD"
          ? undefined
          : "Markora Yjs collaboration relay. Connect via WebSocket at /rooms/<room>.\n",
      );
      return;
    }

    res.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    });
    res.end("Not found\n");
  });

  httpServer.headersTimeout = 10_000;
  httpServer.requestTimeout = 15_000;
  httpServer.keepAliveTimeout = 5_000;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes,
  });
  wss.on("error", () => {
    // Handled via httpServer and per-socket error listeners.
  });

  httpServer.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {
      if (!socket.destroyed) socket.destroy();
    });

    if (closing) {
      abortUpgrade(socket, 503, "Service Unavailable");
      return;
    }

    const origin = req.headers.origin;
    if (!isOriginAllowed(origin, allowedOrigins)) {
      abortUpgrade(socket, 403, "Forbidden");
      return;
    }

    const roomName = parseRoomName(req.url ?? "");
    if (!roomName) {
      abortUpgrade(socket, 400, "Bad Request");
      return;
    }

    const clientIp = extractClientIp(req, trustProxy);
    if (
      totalConnections >= maxTotalConnections
      || (connectionsByIp.get(clientIp) ?? 0) >= maxConnectionsPerIp
      || !canAcceptRoom(roomName)
    ) {
      abortUpgrade(socket, 503, "Service Unavailable");
      return;
    }

    // Only allocate/mutate room state after `wss.handleUpgrade` validates the
    // WebSocket handshake, preventing failed HTTP upgrades from leaking rooms.
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (
        closing
        || totalConnections >= maxTotalConnections
        || (connectionsByIp.get(clientIp) ?? 0) >= maxConnectionsPerIp
      ) {
        ws.close(1013, "Server busy");
        return;
      }
      const room = getOrCreateRoom(roomName);
      if (!room || room.clients.size >= maxClientsPerRoom) {
        ws.close(1013, "Room full");
        return;
      }
      wss.emit("connection", ws, req, room, clientIp);
    });
  });

  wss.on("connection", (ws, _req, room, clientIp = "unknown") => {
    ws.binaryType = "arraybuffer";
    totalConnections += 1;
    incrementIp(clientIp);
    const meta = { alive: true, invalidFrames: 0, ip: clientIp };
    socketState.set(ws, meta);

    const controlledIds = new Set();
    room.clients.set(ws, controlledIds);
    room.lastActiveAt = Date.now();
    room.cancelIdleTimer();

    const recordInvalidFrame = () => {
      meta.invalidFrames += 1;
      if (meta.invalidFrames >= MAX_INVALID_FRAMES) {
        ws.close(1002, "Protocol error");
      }
    };

    ws.on("pong", () => {
      meta.alive = true;
    });

    ws.on("message", (rawData, isBinary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      meta.alive = true;
      room.lastActiveAt = Date.now();

      if (!isBinary) {
        ws.close(1003, "Binary frames required");
        return;
      }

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
          const syncType = decoding.readVarUint(decoder);
          if (syncType === syncProtocol.messageYjsSyncStep1) {
            const stateVector = decoding.readVarUint8Array(decoder);
            safeSend(ws, encodeSyncStep2(room.doc, stateVector));
          } else if (
            syncType === syncProtocol.messageYjsSyncStep2
            || syncType === syncProtocol.messageYjsUpdate
          ) {
            const update = decoding.readVarUint8Array(decoder);
            if (room.wouldExceedDocLimit(update)) {
              ws.close(1009, "Document size limit exceeded");
              return;
            }
            // Apply directly so malformed Yjs updates throw to our catch handler
            // instead of logging raw stack traces via `y-protocols/sync`.
            Y.applyUpdate(room.doc, update, ws);
          } else {
            recordInvalidFrame();
          }
        } else if (messageType === MSG_AWARENESS) {
          const update = decoding.readVarUint8Array(decoder);
          if (update.byteLength > maxAwarenessBytes) {
            ws.close(1009, "Awareness payload too large");
            return;
          }
          const incomingIds = inspectAwarenessUpdateClientIds(update);
          if (!incomingIds) {
            recordInvalidFrame();
            return;
          }
          // Reject attempts to overwrite or hijack another socket's clientID or
          // flood synthetic clientIDs from a single connection.
          let newCount = 0;
          for (const id of incomingIds) {
            const owner = room.ownerByClientId.get(id);
            if (owner && owner !== ws) {
              recordInvalidFrame();
              return;
            }
            if (!controlledIds.has(id)) {
              newCount += 1;
            }
          }
          if (controlledIds.size + newCount > MAX_AWARENESS_IDS_PER_CLIENT) {
            recordInvalidFrame();
            return;
          }
          awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
        } else {
          recordInvalidFrame();
        }
      } catch {
        recordInvalidFrame();
      }
    });

    const cleanupConnection = () => {
      if (!room.clients.has(ws)) return;
      const owned = [...(room.clients.get(ws) ?? [])];
      room.clients.delete(ws);
      decrementIp(meta.ip);
      totalConnections = Math.max(0, totalConnections - 1);
      room.lastActiveAt = Date.now();

      for (const id of owned) {
        if (room.ownerByClientId.get(id) === ws) {
          room.ownerByClientId.delete(id);
        }
      }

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
  });

  const heartbeatTimer = heartbeatMs > 0
    ? setInterval(() => {
        for (const ws of wss.clients) {
          const meta = socketState.get(ws);
          if (!meta) continue;
          if (!meta.alive) {
            ws.terminate();
            continue;
          }
          meta.alive = false;
          try {
            ws.ping();
          } catch {
            ws.terminate();
          }
        }
      }, heartbeatMs)
    : null;
  heartbeatTimer?.unref?.();

  let closePromise = null;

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
    close() {
      if (closePromise) return closePromise;
      closing = true;
      closePromise = (async () => {
        if (heartbeatTimer) clearInterval(heartbeatTimer);

        // Stop accepting new HTTP/WS connections first.
        const httpClosed = new Promise((resolve) => {
          if (!httpServer.listening) {
            resolve();
            return;
          }
          httpServer.close(() => resolve());
          httpServer.closeIdleConnections?.();
        });

        for (const room of [...rooms.values()]) {
          room.destroy();
        }

        // Bound WebSocket close handshake so unresponsive peers can't stall shutdown for 30s.
        const terminateTimer = setTimeout(() => {
          for (const ws of wss.clients) {
            try { ws.terminate(); } catch { /* ignore */ }
          }
          httpServer.closeAllConnections?.();
        }, CLOSE_GRACE_MS);
        terminateTimer.unref?.();

        await new Promise((resolve) => wss.close(() => resolve()));
        clearTimeout(terminateTimer);
        httpServer.closeAllConnections?.();
        await httpClosed;
      })();
      return closePromise;
    },
  };
}
