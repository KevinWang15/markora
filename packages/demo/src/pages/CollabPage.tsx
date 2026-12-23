import { useEffect, useRef, useState } from "react";
import { createEditor, type MarkdownEditor } from "markora";
import {
  Awareness,
  Y,
  createBroadcastChannelSync,
  createCollabExtension,
  type BroadcastChannelSyncHandle,
  type CollabPeer,
} from "markora/collab";
import type { SlashCommandItem } from "markora/slash";
import { createDefaultUi } from "markora-ui";
import "markora/collab.css";
import "./collab.css";

const INITIAL_COLLAB_MARKDOWN = [
  "# Live Collaboration, Slash Commands & Callouts",
  "",
  "Edit in either pane below — changes, remote carets, selections, and per-user undo sync via **Yjs CRDT**.",
  "",
  "> [!NOTE]",
  "> Native GitHub-style callouts (`NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`) work out of the box. Click the header badge to switch kinds, or toggle **Callouts** off above.",
  "",
  "> [!TIP]",
  "> Start a new line and type `/` to open the extensible slash command menu with inline keyword hints and custom commands like **Insert timestamp**.",
  "",
  "```typescript",
  "// Remote cursors also sync right inside embedded CodeMirror code blocks!",
  "export function greet(peer: string): string {",
  "  return `Hello, ${peer}!`;",
  "}",
  "```",
].join("\n");

const CUSTOM_SLASH_ITEMS: readonly SlashCommandItem[] = Object.freeze([
  {
    id: "insert-timestamp",
    label: "Insert timestamp",
    group: "Custom",
    icon: "sparkles",
    tone: "purple",
    keywords: "date time now stamp custom",
    run: ({ view }) => {
      const stamp = new Date().toISOString().slice(0, 19).replace("T", " ") + " UTC";
      view.dispatch(view.state.tr.insertText(stamp));
      view.focus();
      return true;
    },
  },
]);

export function CollabPage() {
  const aliceHostRef = useRef<HTMLDivElement>(null);
  const bobHostRef = useRef<HTMLDivElement>(null);
  const aliceEditorRef = useRef<MarkdownEditor | null>(null);
  const bobEditorRef = useRef<MarkdownEditor | null>(null);
  const bobSyncRef = useRef<BroadcastChannelSyncHandle | null>(null);
  const bobDocRef = useRef<Y.Doc | null>(null);
  const bobAwarenessRef = useRef<Awareness | null>(null);
  const channelRef = useRef(`markora-demo-collab-${Math.random().toString(36).slice(2, 10)}`);

  const [calloutsEnabled, setCalloutsEnabled] = useState(true);
  const [bobOffline, setBobOffline] = useState(false);
  const [bobReadOnly, setBobReadOnly] = useState(false);
  const [alicePeers, setAlicePeers] = useState<readonly CollabPeer[]>([]);
  const [sharedMarkdown, setSharedMarkdown] = useState(INITIAL_COLLAB_MARKDOWN);

  useEffect(() => {
    const aliceHost = aliceHostRef.current;
    const bobHost = bobHostRef.current;
    if (!aliceHost || !bobHost) return;

    const channel = `${channelRef.current}-${calloutsEnabled ? "on" : "off"}`;
    const aliceDoc = new Y.Doc();
    const aliceAwareness = new Awareness(aliceDoc);
    const bobDoc = new Y.Doc();
    const bobAwareness = new Awareness(bobDoc);
    bobDocRef.current = bobDoc;
    bobAwarenessRef.current = bobAwareness;

    const aliceSync = createBroadcastChannelSync(aliceDoc, aliceAwareness, channel);
    const bobSync = createBroadcastChannelSync(bobDoc, bobAwareness, channel);
    bobSyncRef.current = bobSync;

    const aliceCollab = createCollabExtension({
      doc: aliceDoc,
      awareness: aliceAwareness,
      user: { name: "Alice", color: "#2563eb" },
      initialMarkdown: INITIAL_COLLAB_MARKDOWN,
      onPeersChange: setAlicePeers,
    });
    const bobCollab = createCollabExtension({
      doc: bobDoc,
      awareness: bobAwareness,
      user: { name: "Bob", color: "#db2777" },
    });

    const aliceEditor = createEditor({
      element: aliceHost,
      ariaLabel: "Alice collaborative editor",
      callouts: calloutsEnabled,
      slashCommands: { extraItems: CUSTOM_SLASH_ITEMS },
      ui: createDefaultUi(),
      extensions: [aliceCollab],
      onChange: (md) => setSharedMarkdown(md),
    });

    const bobEditor = createEditor({
      element: bobHost,
      ariaLabel: "Bob collaborative editor",
      editable: !bobReadOnly,
      callouts: calloutsEnabled,
      slashCommands: { extraItems: CUSTOM_SLASH_ITEMS },
      ui: createDefaultUi(),
      extensions: [bobCollab],
    });

    aliceEditorRef.current = aliceEditor;
    bobEditorRef.current = bobEditor;
    setBobOffline(false);
    setSharedMarkdown(aliceEditor.getMarkdown());

    return () => {
      aliceEditorRef.current = null;
      bobEditorRef.current = null;
      aliceEditor.destroy();
      bobEditor.destroy();
      aliceSync.destroy();
      bobSyncRef.current?.destroy();
      bobSyncRef.current = null;
      aliceAwareness.destroy();
      bobAwareness.destroy();
      aliceDoc.destroy();
      bobDoc.destroy();
    };
  }, [calloutsEnabled]);

  useEffect(() => {
    bobEditorRef.current?.updateOptions({ editable: !bobReadOnly });
  }, [bobReadOnly]);

  const toggleBobOffline = () => {
    const channel = `${channelRef.current}-${calloutsEnabled ? "on" : "off"}`;
    if (!bobOffline) {
      bobSyncRef.current?.destroy();
      bobSyncRef.current = null;
      setBobOffline(true);
    } else if (bobDocRef.current && bobAwarenessRef.current) {
      bobSyncRef.current = createBroadcastChannelSync(
        bobDocRef.current,
        bobAwarenessRef.current,
        channel,
      );
      setBobOffline(false);
    }
  };

  return (
    <div className="collab-page">
      <section className="panel collab-header">
        <span className="card-kicker">Multiplayer CRDT · Slash Commands · Native Callouts</span>
        <h1>Collaborative Editing & Authoring Lab</h1>
        <p>
          Two independent <code>createEditor</code> instances connected via{" "}
          <code>markora/collab</code> (Yjs + <code>y-prosemirror</code>), with per-user undo/redo,
          remote carets inside both ProseMirror and embedded CodeMirror code blocks, extensible{" "}
          <code>/</code> slash commands, and native GitHub callouts.
        </p>

        <div className="collab-controls">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setCalloutsEnabled((v) => !v)}
          >
            GitHub Callouts: {calloutsEnabled ? "On (default)" : "Off (callouts: false)"}
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={toggleBobOffline}
          >
            {bobOffline ? "Reconnect Bob (merge offline CRDT edits)" : "Take Bob offline"}
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setBobReadOnly((v) => !v)}
          >
            Bob mode: {bobReadOnly ? "Read-only viewer" : "Editable"}
          </button>
          <span className="collab-pill">
            <span className="collab-dot" style={{ background: "#2563eb" }} />
            Alice
          </span>
          {alicePeers.map((peer) => (
            <span className="collab-pill" key={peer.clientId}>
              <span className="collab-dot" style={{ background: peer.user.color }} />
              {peer.user.name || `Peer ${peer.clientId}`}
            </span>
          ))}
        </div>
      </section>

      <div className="collab-grid">
        <section className="collab-pane" aria-label="Alice editor">
          <div className="collab-pane-bar">
            <span className="collab-pane-identity">
              <span className="collab-dot" style={{ background: "#2563eb" }} />
              Alice (Online)
            </span>
            <span className="collab-pane-actions">
              <button
                type="button"
                className="collab-mini-btn"
                onClick={() => aliceEditorRef.current?.commands.undo()}
              >
                Undo Alice
              </button>
              <button
                type="button"
                className="collab-mini-btn"
                onClick={() => aliceEditorRef.current?.commands.redo()}
              >
                Redo Alice
              </button>
            </span>
          </div>
          <div className="collab-editor-host" ref={aliceHostRef} />
        </section>

        <section className="collab-pane" aria-label="Bob editor">
          <div className="collab-pane-bar">
            <span className="collab-pane-identity">
              <span
                className="collab-dot"
                style={{ background: bobOffline ? "#94a3b8" : "#db2777" }}
              />
              Bob ({bobOffline ? "Offline" : bobReadOnly ? "Read-only" : "Online"})
            </span>
            <span className="collab-pane-actions">
              <button
                type="button"
                className="collab-mini-btn"
                disabled={bobReadOnly}
                onClick={() => bobEditorRef.current?.commands.undo()}
              >
                Undo Bob
              </button>
              <button
                type="button"
                className="collab-mini-btn"
                disabled={bobReadOnly}
                onClick={() => bobEditorRef.current?.commands.redo()}
              >
                Redo Bob
              </button>
            </span>
          </div>
          <div className="collab-editor-host" ref={bobHostRef} />
        </section>
      </div>

      <section className="panel">
        <span className="card-kicker">Live Canonical Markdown</span>
        <pre className="collab-markdown-preview">
          <code>{sharedMarkdown}</code>
        </pre>
      </section>
    </div>
  );
}
