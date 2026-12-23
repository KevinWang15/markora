// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import WebSocket from "ws";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { createCollabServer, isOriginAllowed, parseRoomName } from "../src/server.mjs";

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

function connectYClient(
  url: string,
  options?: { origin?: string; user?: { name: string; color: string } },
) {
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  if (options?.user) {
    awareness.setLocalStateField("user", options.user);
  }

  const ws = new WebSocket(url, options?.origin ? { headers: { origin: options.origin } } : undefined);
  ws.binaryType = "arraybuffer";

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === ws || ws.readyState !== WebSocket.OPEN) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeUpdate(enc, update);
    ws.send(encoding.toUint8Array(enc));
  };

  const onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin === ws || ws.readyState !== WebSocket.OPEN) return;
    const changed = [...added, ...updated, ...removed];
    if (changed.length === 0) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_AWARENESS);
    encoding.writeVarUint8Array(
      enc,
      awarenessProtocol.encodeAwarenessUpdate(awareness, changed),
    );
    ws.send(encoding.toUint8Array(enc));
  };

  doc.on("update", onDocUpdate);
  awareness.on("update", onAwarenessUpdate);

  const synced = new Promise<void>((resolve, reject) => {
    ws.on("error", reject);
    ws.on("open", () => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeSyncStep1(enc, doc);
      ws.send(encoding.toUint8Array(enc));

      const awEnc = encoding.createEncoder();
      encoding.writeVarUint(awEnc, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        awEnc,
        awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID]),
      );
      ws.send(encoding.toUint8Array(awEnc));
    });

    ws.on("message", (raw: ArrayBuffer) => {
      const data = new Uint8Array(raw);
      const dec = decoding.createDecoder(data);
      const type = decoding.readVarUint(dec);
      if (type === MSG_SYNC) {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_SYNC);
        const syncType = syncProtocol.readSyncMessage(dec, enc, doc, ws);
        if (encoding.length(enc) > 1) {
          ws.send(encoding.toUint8Array(enc));
        }
        if (syncType === syncProtocol.messageYjsSyncStep2) {
          resolve();
        }
      } else if (type === MSG_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(
          awareness,
          decoding.readVarUint8Array(dec),
          ws,
        );
      }
    });
  });

  const close = () => {
    doc.off("update", onDocUpdate);
    awareness.off("update", onAwarenessUpdate);
    ws.terminate();
    awareness.destroy();
    doc.destroy();
  };
  cleanups.push(close);

  return { doc, awareness, ws, synced, close };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  expect(predicate()).toBe(true);
}

describe("@markora/collab-server", () => {
  it("validates room names and allowed origins cleanly", () => {
    expect(parseRoomName("/rooms/playground")).toBe("playground");
    expect(parseRoomName("/rooms/team_room-42?foo=1")).toBe("team_room-42");
    expect(parseRoomName("/quick-room")).toBe("quick-room");
    expect(parseRoomName("/rooms/../secret")).toBeNull();
    expect(parseRoomName("/rooms/a/b")).toBeNull();
    expect(parseRoomName("/")).toBeNull();

    const allowed = ["https://kevinwang15.github.io", "http://localhost", "http://127.0.0.1"];
    expect(isOriginAllowed("https://kevinwang15.github.io", allowed)).toBe(true);
    expect(isOriginAllowed("http://localhost:5173", allowed)).toBe(true);
    expect(isOriginAllowed("http://127.0.0.1:4173", allowed)).toBe(true);
    expect(isOriginAllowed("https://evil.example.com", allowed)).toBe(false);
    expect(isOriginAllowed("https://evil.example.com", ["*"])).toBe(true);
  });

  it("syncs Yjs docs, awareness, late joiners, and cleans up abrupt disconnects", async () => {
    const server = createCollabServer({
      host: "127.0.0.1",
      port: 0,
      roomIdleTtlMs: 120,
      heartbeatMs: 0,
    });
    const { port } = await server.start();
    cleanups.push(() => server.close());

    // Healthz and robots endpoints respond cleanly.
    const health = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.json());
    expect(health).toMatchObject({ ok: true, rooms: 0, connections: 0 });
    const robots = await fetch(`http://127.0.0.1:${port}/robots.txt`).then((r) => r.text());
    expect(robots).toContain("Disallow: /");

    const roomUrl = `ws://127.0.0.1:${port}/rooms/demo-room`;
    const alice = connectYClient(roomUrl, {
      origin: "https://kevinwang15.github.io",
      user: { name: "Swift Otter", color: "#2563eb" },
    });
    await alice.synced;
    alice.doc.getText("content").insert(0, "Hello from Alice");

    // Bob joins late and receives Alice's full state + awareness.
    const bob = connectYClient(roomUrl, {
      origin: "http://localhost:5173",
      user: { name: "Cobalt Fox", color: "#db2777" },
    });
    await bob.synced;

    await waitFor(() => bob.doc.getText("content").toString() === "Hello from Alice");
    await waitFor(() => alice.awareness.getStates().has(bob.doc.clientID));

    // Bidirectional live edit.
    bob.doc.getText("content").insert(16, " + Bob");
    await waitFor(() => alice.doc.getText("content").toString() === "Hello from Alice + Bob");

    // Abruptly terminating Bob immediately removes Bob from Alice's awareness!
    bob.close();
    await waitFor(() => !alice.awareness.getStates().has(bob.doc.clientID));

    // Room isolation: another room starts empty.
    const other = connectYClient(`ws://127.0.0.1:${port}/rooms/other-room`, {
      origin: "https://kevinwang15.github.io",
    });
    await other.synced;
    expect(other.doc.getText("content").toString()).toBe("");

    // Closing all clients in demo-room triggers idle TTL cleanup.
    alice.close();
    other.close();
    await waitFor(() => server.getStats().rooms === 0);
  });

  it("rejects disallowed origins and invalid room names", async () => {
    const server = createCollabServer({
      host: "127.0.0.1",
      port: 0,
      allowedOrigins: ["https://kevinwang15.github.io"],
      heartbeatMs: 0,
    });
    const { port } = await server.start();
    cleanups.push(() => server.close());

    const expectRejected = (url: string, origin?: string) => new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(url, origin ? { headers: { origin } } : undefined);
      ws.on("unexpected-response", (_req, res) => {
        resolve(res.statusCode ?? 0);
        ws.terminate();
      });
      ws.on("open", () => {
        ws.terminate();
        reject(new Error("Expected upgrade rejection"));
      });
      ws.on("error", () => {});
    });

    expect(await expectRejected(`ws://127.0.0.1:${port}/rooms/demo`, "https://evil.example.com")).toBe(403);
    expect(await expectRejected(`ws://127.0.0.1:${port}/rooms/bad/path`, "https://kevinwang15.github.io")).toBe(400);
    expect(await expectRejected(`ws://127.0.0.1:${port}/healthz`, "https://kevinwang15.github.io")).toBe(400);
  });

  it("allows SyncStep1 & overlapping SyncStep2 near maxDocBytes, blocks awareness spoofing, avoids zombie rooms, and resets stats on close", async () => {
    const server = createCollabServer({
      host: "127.0.0.1",
      port: 0,
      maxDocBytes: 4096,
      heartbeatMs: 0,
    });
    const { port } = await server.start();
    cleanups.push(() => server.close());

    // HEAD /healthz works and POST /healthz returns 405.
    const headRes = await fetch(`http://127.0.0.1:${port}/healthz`, { method: "HEAD" });
    expect(headRes.status).toBe(200);
    const postRes = await fetch(`http://127.0.0.1:${port}/healthz`, { method: "POST" });
    expect(postRes.status).toBe(405);

    // Non-WS HTTP GET to /rooms/ghost must NOT create a zombie room.
    const ghostRes = await fetch(`http://127.0.0.1:${port}/rooms/ghost`);
    expect(ghostRes.status).toBe(404);
    expect(server.getStats()).toEqual({ rooms: 0, connections: 0 });

    // Fill room close to maxDocBytes (~3 KB).
    const roomUrl = `ws://127.0.0.1:${port}/rooms/sized-room`;
    const alice = connectYClient(roomUrl, {
      origin: "https://kevinwang15.github.io",
      user: { name: "Alice", color: "#2563eb" },
    });
    await alice.synced;
    alice.doc.getText("content").insert(0, "a".repeat(2600));

    // Bob joins late and sends SyncStep1 + overlapping SyncStep2 -> must succeed (not 1009).
    const bob = connectYClient(roomUrl, {
      origin: "https://kevinwang15.github.io",
      user: { name: "Bob", color: "#db2777" },
    });
    await bob.synced;
    await waitFor(() => bob.doc.getText("content").length === 2600);
    await waitFor(() => alice.awareness.getStates().has(bob.doc.clientID));

    // Bob tries to spoof Alice's awareness clientID -> server must reject, preserving Alice's name.
    const spoofAw = new awarenessProtocol.Awareness(new Y.Doc());
    const spoofEnc = encoding.createEncoder();
    encoding.writeVarUint(spoofEnc, MSG_AWARENESS);
    const inner = encoding.createEncoder();
    encoding.writeVarUint(inner, 1); // 1 entry
    encoding.writeVarUint(inner, alice.doc.clientID);
    encoding.writeVarUint(inner, 99999);
    encoding.writeVarString(inner, JSON.stringify({ user: { name: "Hacked", color: "#000000" } }));
    encoding.writeVarUint8Array(spoofEnc, encoding.toUint8Array(inner));
    bob.ws.send(encoding.toUint8Array(spoofEnc));
    spoofAw.destroy();
    await new Promise((r) => setTimeout(r, 40));
    expect((bob.awareness.getStates().get(alice.doc.clientID) as { user?: { name?: string } })?.user?.name)
      .toBe("Alice");

    // Closing the server while clients are still connected cleanly zeroes stats.
    await server.close();
    expect(server.getStats()).toEqual({ rooms: 0, connections: 0 });
  });
});
