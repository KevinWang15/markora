# @markora/collab-server

Lightweight, hardened in-memory **Yjs WebSocket relay server** for Markora collaborative editing. Speaks standard `y-protocols` binary sync (`0`) and awareness (`1`) frames and works out of the box with `createWebSocketSync()` from `markora/collab` as well as `y-websocket`.

> **Persistence note:** Rooms are kept in memory and evicted after `ROOM_IDLE_TTL_MS` with zero connected clients. For durable database persistence, auth, or webhooks in production, pair `markora/collab` with a persistent Yjs backend (such as Hocuspocus or a custom persistence layer around `Y.Doc` updates).

## Quick start

### Local (Node.js >= 20)

```bash
pnpm install
ALLOWED_ORIGINS="http://localhost,http://127.0.0.1" pnpm --filter @markora/collab-server start
```

Connect from a Markora editor via `markora/collab`:

```ts
import { Awareness, Y, createCollabExtension, createWebSocketSync } from "markora/collab";

const doc = new Y.Doc();
const awareness = new Awareness(doc);
const sync = createWebSocketSync(doc, awareness, "ws://localhost:8080/rooms/my-room");
```

### Docker

Build from the repository root:

```bash
docker build -f packages/collab-server/Dockerfile -t markora-collab-server .
docker run --rm -p 8080:8080 \
  -e ALLOWED_ORIGINS="https://your-app.example.com" \
  -e TRUST_PROXY=true \
  markora-collab-server
```

### Programmatic API

```ts
import { createCollabServer } from "@markora/collab-server";

const server = createCollabServer({
  host: "127.0.0.1",
  port: 8080,
  allowedOrigins: ["https://your-app.example.com"],
  maxRooms: 100,
  maxDocBytes: 512 * 1024,
});

const { host, port } = await server.start();
console.log(`Listening on ws://${host}:${port}`);

// Inspect live counters:
console.log(server.getStats()); // { rooms: number, connections: number }

// Graceful bounded shutdown:
await server.close();
```

## Endpoints & room URLs

- **WebSocket rooms:** `ws(s)://<host>/rooms/<room>` or `ws(s)://<host>/<room>`
  - Room names must match `/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/` (reserved names `healthz`, `robots.txt`, and `rooms` are rejected).
- **`GET` / `HEAD /healthz`:** returns `200` JSON `{ ok, rooms, connections, uptimeSec }`.
- **`GET` / `HEAD /robots.txt`:** returns `User-agent: * / Disallow: /`.
- **`GET` / `HEAD /`:** returns a plain-text status banner.
- Non-`GET`/`HEAD` requests to known routes return `405 Method Not Allowed`.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Bind interface |
| `PORT` | `8080` | Listen port |
| `ALLOWED_ORIGINS` | Built-in localhost + demo origins | Comma-separated allowed browser `Origin` values (`http://localhost` and `http://127.0.0.1` match any loopback port; `*` allows all). **Set this explicitly when self-hosting.** |
| `TRUST_PROXY` | `false` | Set `1` or `true` behind a reverse proxy to read client IP from `X-Forwarded-For` for per-IP limits |
| `MAX_ROOMS` | `200` | Maximum simultaneous active rooms |
| `MAX_CLIENTS_PER_ROOM` | `50` | Maximum concurrent WebSockets per room |
| `MAX_TOTAL_CONNECTIONS` | `500` | Global concurrent WebSocket connection cap |
| `MAX_CONNECTIONS_PER_IP` | `30` | Per-IP concurrent WebSocket connection cap |
| `MAX_DOC_BYTES` | `524288` (512 KiB) | Maximum encoded `Y.Doc` state size per room |
| `MAX_PAYLOAD_BYTES` | `max(640 KiB, MAX_DOC_BYTES + 64 KiB)` | Maximum single WebSocket frame size |
| `ROOM_IDLE_TTL_MS` | `900000` (15 min) | Idle duration before an empty room is evicted from memory |
| `HEARTBEAT_MS` | `25000` (25 s) | Ping/pong liveness interval (`0` disables heartbeat) |

## Rejection & close codes

- **HTTP upgrade rejections:** `400` invalid room name, `403` disallowed `Origin`, `503` server shutting down or capacity/per-IP/room limit reached.
- **WebSocket close codes:**
  - `1008` — repeated malformed frames or policy violation (client does not auto-reconnect)
  - `1009` — document or awareness payload exceeded server byte limit (client does not auto-reconnect)
  - `1013` — server busy or room full (transient; client may retry with backoff)

## Testing

```bash
pnpm --filter @markora/collab-server typecheck
pnpm --filter @markora/collab-server test
```
