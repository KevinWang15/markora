import { createCollabServer, DEFAULT_ALLOWED_ORIGINS } from "./server.mjs";

function parseIntEnv(name, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

const rawOrigins = process.env.ALLOWED_ORIGINS?.trim();
const allowedOrigins = rawOrigins
  ? rawOrigins.split(",").map((s) => s.trim()).filter(Boolean)
  : [...DEFAULT_ALLOWED_ORIGINS];

const maxDocBytes = parseIntEnv("MAX_DOC_BYTES", 512 * 1024);
const server = createCollabServer({
  host: process.env.HOST ?? "0.0.0.0",
  port: parseIntEnv("PORT", 8080, { min: 0, max: 65535 }),
  allowedOrigins,
  maxRooms: parseIntEnv("MAX_ROOMS", 200),
  maxClientsPerRoom: parseIntEnv("MAX_CLIENTS_PER_ROOM", 50),
  maxTotalConnections: parseIntEnv("MAX_TOTAL_CONNECTIONS", 500),
  maxConnectionsPerIp: parseIntEnv("MAX_CONNECTIONS_PER_IP", 30),
  maxPayloadBytes: parseIntEnv("MAX_PAYLOAD_BYTES", Math.max(640 * 1024, maxDocBytes + 64 * 1024)),
  maxDocBytes,
  roomIdleTtlMs: parseIntEnv("ROOM_IDLE_TTL_MS", 15 * 60 * 1000),
  heartbeatMs: parseIntEnv("HEARTBEAT_MS", 25_000, { min: 0 }),
  trustProxy: process.env.TRUST_PROXY === "1" || process.env.TRUST_PROXY === "true",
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
  const forceExit = setTimeout(() => {
    console.error("[markora-collab-server] forced exit after shutdown timeout");
    process.exit(1);
  }, 8_000);
  forceExit.unref?.();

  try {
    await server.close();
    clearTimeout(forceExit);
    process.exit(0);
  } catch (error) {
    console.error("[markora-collab-server] error during shutdown:", error);
    clearTimeout(forceExit);
    process.exit(1);
  }
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
