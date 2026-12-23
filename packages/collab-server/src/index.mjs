import { createCollabServer, DEFAULT_ALLOWED_ORIGINS } from "./server.mjs";

function parseIntEnv(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
  : [...DEFAULT_ALLOWED_ORIGINS];

const server = createCollabServer({
  host: process.env.HOST ?? "0.0.0.0",
  port: parseIntEnv("PORT", 8080),
  allowedOrigins,
  maxRooms: parseIntEnv("MAX_ROOMS", 200),
  maxClientsPerRoom: parseIntEnv("MAX_CLIENTS_PER_ROOM", 50),
  maxTotalConnections: parseIntEnv("MAX_TOTAL_CONNECTIONS", 500),
  maxPayloadBytes: parseIntEnv("MAX_PAYLOAD_BYTES", 256 * 1024),
  maxDocBytes: parseIntEnv("MAX_DOC_BYTES", 512 * 1024),
  roomIdleTtlMs: parseIntEnv("ROOM_IDLE_TTL_MS", 15 * 60 * 1000),
  heartbeatMs: parseIntEnv("HEARTBEAT_MS", 25_000),
});

const { host, port } = await server.start();
console.log(
  `[markora-collab-server] listening on http://${host}:${port} (origins: ${allowedOrigins.join(", ")})`,
);

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[markora-collab-server] received ${signal}, closing...`);
  try {
    await server.close();
  } finally {
    process.exit(0);
  }
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
