import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { TextSelection } from "prosemirror-state";
import { createEditor, createMarkdownEditorCodec, type MarkdownEditor } from "markora";
import { createBlockHandlesExtension } from "markora/block-handles";
import "markora/block-handles.css";
import {
  Awareness,
  Y,
  createBroadcastChannelSync,
  createCollabExtension,
  createWebSocketSync,
  createYjsCommentsSync,
  encodeYjsRange,
  resolveYjsRange,
  yFragmentToMarkdown,
  type YjsRange,
  pickCollabColor,
  pickCollabContrastColor,
  type CollabCommands,
  type CollabCursorLabelBehavior,
  type CollabPeer,
  type WebSocketSyncHandle,
  type WebSocketSyncStatus,
} from "markora/collab";
import {
  createCommentsExtension,
  createCommentsPanel,
  type CommentsPanelHandle,
} from "markora/comments";
import { createMentionsExtension, type MentionItem } from "markora/mentions";
import type { SlashCommandItem } from "markora/slash";
import { createDefaultUi } from "markora-ui";
import "markora/collab.css";
import "markora/comments.css";
import "markora/mentions.css";
import { markdownComments, mentionDirectory } from "../lib/playgroundComments";
import "../pages/collab.css";

const DEFAULT_PLAYGROUND_WS_BASE =
  (import.meta.env.VITE_COLLAB_WS_URL as string | undefined)?.trim()
  || "wss://markora-demo-backend.zoco.cc";

const PUBLIC_ROOM_ID = "playground";
const NAME_STORAGE_KEY = "markora-playground-collab-name";

const ADJECTIVES = [
  "Swift", "Cobalt", "Amber", "Velvet", "Coral",
  "Cedar", "Indigo", "Solar", "Misty", "Silver",
  "Crimson", "Golden", "Alpine", "Breezy", "Harbor",
  "Quartz", "Saffron", "Verdant", "Lunar", "Crisp",
] as const;

const ANIMALS = [
  "Otter", "Fox", "Heron", "Lynx", "Finch",
  "Owl", "Panda", "Crane", "Badger", "Robin",
  "Wren", "Seal", "Hare", "Koi", "Gull",
  "Newt", "Moth", "Jay", "Elk", "Falcon",
] as const;

function generateRandomName(): string {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)]!;
  const animal = ANIMALS[Math.floor(Math.random() * ANIMALS.length)]!;
  return `${adj} ${animal}`;
}

function sanitizeRoomId(raw: string | null): string {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .replace(/^[_-]+/, "")
    .slice(0, 48);
  return cleaned || PUBLIC_ROOM_ID;
}

function generatePrivateRoomId(): string {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `room-${hex}`;
}

const INITIAL_COLLAB_MARKDOWN = [
  "# Collaborative Markora Playground",
  "",
  "Everyone on this page edits the same live document via **Yjs CRDT** — open this link in another tab or share it with a teammate to see colored remote cursors, live edits, and per-user undo in action.",
  "",
  "> [!NOTE]",
  "> Edit your display name above — your cursor color automatically hashes from your name, with high-contrast white or black badge text.",
  "",
  "> [!TIP]",
  "> Start an empty line and type `/` to open Markora's extensible slash command menu (try `/callout`, `/table`, or `/timestamp`).",
  "",
  "```typescript",
  "// Remote cursors also sync inside embedded CodeMirror code blocks!",
  "export function greet(collaborator: string): string {",
  "  return `Welcome, ${collaborator}!`;",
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

function resolveWebSocketRoomUrl(wsParam: string | null, room: string): string | null {
  const trimmed = wsParam?.trim() ?? "";
  if (/^(?:off|none|local)$/i.test(trimmed)) {
    return null;
  }
  let base = DEFAULT_PLAYGROUND_WS_BASE;
  if (trimmed) {
    // Only allow loopback `?ws=` overrides so links can't redirect edits to arbitrary hosts.
    try {
      const parsed = new URL(trimmed);
      const isWs = parsed.protocol === "ws:" || parsed.protocol === "wss:";
      const isLoopback =
        parsed.hostname === "localhost"
        || parsed.hostname === "127.0.0.1"
        || parsed.hostname === "[::1]";
      if (!isWs || !isLoopback) {
        return null;
      }
      base = trimmed;
    } catch {
      return null;
    }
  }
  const normalized = base.replace(/\/+$/, "");
  if (!/^wss?:\/\//i.test(normalized)) {
    return null;
  }
  return `${normalized}/rooms/${encodeURIComponent(room)}`;
}

export function CollaborativePlayground() {
  const location = useLocation();
  const navigate = useNavigate();

  const urlConfig = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const room = sanitizeRoomId(params.get("room"));
    const explicitUser = params.get("user")?.trim() || null;
    const explicitColor = params.get("color")?.trim() || null;
    const wsParam = params.get("ws");
    const joinOnly = params.get("join") === "1";
    const readOnly = params.get("readonly") === "1";
    const rawBehavior = params.get("labelBehavior");
    const labelBehavior: CollabCursorLabelBehavior | undefined =
      rawBehavior === "auto" || rawBehavior === "always" || rawBehavior === "hover"
        ? rawBehavior
        : undefined;
    const rawFade = params.get("fadeMs");
    const parsedFade = rawFade !== null ? Number(rawFade) : Number.NaN;
    return {
      room,
      explicitUser,
      explicitColor,
      wsParam,
      joinOnly,
      readOnly,
      labelBehavior,
      fadeMs: Number.isFinite(parsedFade) && parsedFade >= 0 ? parsedFade : undefined,
    };
  }, [location.search]);

  const [displayName, setDisplayName] = useState<string>(() => {
    if (urlConfig.explicitUser) return urlConfig.explicitUser;
    try {
      const saved = window.sessionStorage.getItem(NAME_STORAGE_KEY)?.trim();
      if (saved) return saved;
    } catch {
      // sessionStorage may be unavailable in restricted frames
    }
    const generated = generateRandomName();
    try {
      window.sessionStorage.setItem(NAME_STORAGE_KEY, generated);
    } catch {
      // ignore
    }
    return generated;
  });

  // Sync displayName if URL query explicitly overrides it.
  useEffect(() => {
    if (urlConfig.explicitUser) {
      setDisplayName(urlConfig.explicitUser);
    }
  }, [urlConfig.explicitUser]);

  const effectiveName = displayName.trim() || "Anonymous";
  const userColor = urlConfig.explicitColor || pickCollabColor(effectiveName);
  const userTextColor = pickCollabContrastColor(userColor);

  const hostRef = useRef<HTMLDivElement>(null);
  const commentsPanelHostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MarkdownEditor | null>(null);
  const collabCommandsRef = useRef<CollabCommands | null>(null);
  const commentsPanelRef = useRef<CommentsPanelHandle | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialIdentityRef = useRef({ name: effectiveName, color: userColor });

  const [peers, setPeers] = useState<readonly CollabPeer[]>([]);
  const peersRef = useRef<readonly CollabPeer[]>([]);
  peersRef.current = peers;

  useEffect(() => {
    commentsPanelRef.current?.refresh();
  }, [peers]);
  const [wsStatus, setWsStatus] = useState<WebSocketSyncStatus>("disconnected");
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const docRef = useRef<Y.Doc | null>(null);
  const [canBookmark, setCanBookmark] = useState(false);
  const [bookmark, setBookmark] = useState<YjsRange | null>(null);
  const [bookmarkNotice, setBookmarkNotice] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [showComments, setShowComments] = useState(true);
  const [commentCount, setCommentCount] = useState(0);

  const wsUrl = resolveWebSocketRoomUrl(urlConfig.wsParam, urlConfig.room);

  // Keep latest identity in ref for room remounts.
  initialIdentityRef.current = { name: effectiveName, color: userColor };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    setPeers([]);
    const doc = new Y.Doc();
    docRef.current = doc;
    setBookmark(null);
    setBookmarkNotice("");
    const awareness = new Awareness(doc);
    // Use BroadcastChannel ONLY in local-only (`?ws=off`) mode; when connected
    // to a WebSocket relay, all tabs sync through the server without echoing or
    // tangling awareness ownership across dual transports.
    const localChannel = `markora-playground-collab:${urlConfig.room}`;
    const bcSync = wsUrl ? null : createBroadcastChannelSync(doc, awareness, localChannel);

    const fragment = doc.getXmlFragment("prosemirror");
    const collab = createCollabExtension({
      fragment,
      awareness,
      user: initialIdentityRef.current,
      cursors: {
        ...(urlConfig.labelBehavior ? { labelBehavior: urlConfig.labelBehavior } : {}),
        ...(urlConfig.fadeMs !== undefined ? { labelFadeDelayMs: urlConfig.fadeMs } : {}),
      },
      onPeersChange: setPeers,
    });

    const resolveCollabMentions = (): readonly MentionItem[] => {
      const seen = new Set<string>();
      const list: MentionItem[] = [];
      const addCandidate = (id: string, name: string, color: string, description: string) => {
        const handle = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || id;
        if (seen.has(handle)) return;
        seen.add(handle);
        list.push({ id, handle, label: name, description, color });
      };
      addCandidate("self", initialIdentityRef.current.name, initialIdentityRef.current.color, "You (in room)");
      for (const peer of peersRef.current) {
        addCandidate(`peer-${peer.clientId}`, peer.user.name, peer.user.color, "Live in room");
      }
      return list;
    };

    const directory = mentionDirectory(resolveCollabMentions);
    const mentions = createMentionsExtension({ items: directory });

    const comments = createCommentsExtension({
      currentUser: () => initialIdentityRef.current,
      mentions: directory,
      allowInReadOnly: true,
      onThreadsChange: (threads) => {
        setCommentCount(threads.filter((t) => t.status === "open").length);
      },
      onRequestCreateComment: (selection) => {
        if (commentsPanelHostRef.current) {
          commentsPanelHostRef.current.hidden = false;
        }
        setShowComments(true);
        commentsPanelRef.current?.openComposer(selection);
      },
    });

    const editor = createEditor({
      element: host,
      ariaLabel: "Collaborative Markdown document editor",
      editable: !urlConfig.readOnly,
      attributes: urlConfig.readOnly ? { role: "document", tabindex: "-1" } : {},
      slashCommands: { extraItems: CUSTOM_SLASH_ITEMS },
      ui: createDefaultUi(),
      extensions: [collab, mentions, comments, createBlockHandlesExtension()],
    });

    editorRef.current = editor;
    const handle = editor.extensions.get(collab);
    collabCommandsRef.current = handle.commands;
    const commentsSync = createYjsCommentsSync(doc, editor, comments);

    // Use the same schema as the editor, but serialize the shared fragment without a view.
    const codec = createMarkdownEditorCodec({ extensions: [mentions] });
    const updateSnapshot = () => setMarkdown(yFragmentToMarkdown(codec, fragment));
    fragment.observeDeep(updateSnapshot);
    updateSnapshot();

    let panel: CommentsPanelHandle | null = null;
    if (commentsPanelHostRef.current) {
      panel = createCommentsPanel({
        editor,
        comments,
        container: commentsPanelHostRef.current,
        currentUser: () => initialIdentityRef.current,
        mentions: directory,
        markdown: markdownComments,
        title: "Synced comments",
      });
      commentsPanelRef.current = panel;
    }

    const updateControls = () => {
      const selection = editor.view.state.selection;
      setCanBookmark(selection instanceof TextSelection && !selection.empty);
      setCanUndo(editor.state.can.undo());
      setCanRedo(editor.state.can.redo());
    };
    const stopState = editor.subscribe("state", updateControls);
    updateControls();

    let seededOrSynced = false;
    const maybeSeedDefault = () => {
      if (seededOrSynced || urlConfig.joinOnly) return;
      seededOrSynced = true;
      handle.commands.seedFromMarkdown(INITIAL_COLLAB_MARKDOWN, { force: false });
    };

    let wsSync: WebSocketSyncHandle | null = null;
    let fallbackSeedTimer: ReturnType<typeof setTimeout> | null = null;

    if (wsUrl) {
      setWsStatus("connecting");
      wsSync = createWebSocketSync(doc, awareness, wsUrl, {
        onStatusChange: setWsStatus,
        onSynced: (synced) => {
          if (synced) {
            maybeSeedDefault();
          }
        },
      });
    } else {
      setWsStatus("disconnected");
      if (!urlConfig.joinOnly) {
        // Give local BroadcastChannel peers a brief tick to respond before seeding.
        fallbackSeedTimer = setTimeout(() => {
          fallbackSeedTimer = null;
          maybeSeedDefault();
        }, 120);
      }
    }

    return () => {
      if (fallbackSeedTimer !== null) clearTimeout(fallbackSeedTimer);
      stopState();
      panel?.destroy();
      commentsPanelRef.current = null;
      fragment.unobserveDeep(updateSnapshot);
      docRef.current = null;
      commentsSync.destroy();
      collabCommandsRef.current = null;
      editorRef.current = null;
      setPeers([]);
      setCommentCount(0);
      editor.destroy();
      wsSync?.destroy();
      bcSync?.destroy();
      awareness.destroy();
      doc.destroy();
    };
  }, [
    urlConfig.room,
    urlConfig.joinOnly,
    urlConfig.readOnly,
    urlConfig.labelBehavior,
    urlConfig.fadeMs,
    wsUrl,
  ]);

  // Live-update name and name-hashed color whenever the user edits their display name.
  useEffect(() => {
    const cmds = collabCommandsRef.current;
    if (cmds) {
      cmds.setUser({ name: effectiveName, color: userColor });
    }
    commentsPanelRef.current?.refresh();
  }, [effectiveName, userColor]);

  const saveSelection = () => {
    const editor = editorRef.current;
    const doc = docRef.current;
    if (!editor || !doc) return;
    const range = encodeYjsRange(doc, editor, editor.view.state.selection);
    if (range) setBookmark(range);
    setBookmarkNotice(range ? "Selection saved in this tab." : "Select some text first.");
  };

  const revisitSelection = () => {
    const editor = editorRef.current;
    const doc = docRef.current;
    if (!bookmark || !editor || !doc) return;
    const range = resolveYjsRange(doc, editor, bookmark);
    if (!range) {
      setBookmark(null);
      setBookmarkNotice("The selected text is gone.");
      return;
    }
    const { state } = editor.view;
    const selection = TextSelection.between(state.doc.resolve(range.from), state.doc.resolve(range.to));
    editor.view.dispatch(state.tr.setSelection(selection).scrollIntoView());
    editor.focus();
    setBookmarkNotice("");
  };

  const handleNameChange = (nextValue: string) => {
    setDisplayName(nextValue);
    if (!urlConfig.explicitUser) {
      try {
        window.sessionStorage.setItem(NAME_STORAGE_KEY, nextValue);
      } catch {
        // ignore
      }
    }
  };

  const handleRandomizeName = () => {
    let next = generateRandomName();
    if (next === displayName) {
      next = generateRandomName();
    }
    handleNameChange(next);
  };

  const switchRoom = (nextRoom: string) => {
    const params = new URLSearchParams(location.search);
    if (nextRoom === PUBLIC_ROOM_ID) {
      params.delete("room");
    } else {
      params.set("room", nextRoom);
    }
    params.delete("join");
    const qs = params.toString();
    navigate(qs ? `${location.pathname}?${qs}` : location.pathname, { replace: false });
  };

  useEffect(() => () => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const handleCopyLink = async () => {
    const shareUrl = new URL(window.location.href);
    const cleanParams = new URLSearchParams();
    if (urlConfig.room !== PUBLIC_ROOM_ID) {
      cleanParams.set("room", urlConfig.room);
    }
    if (!wsUrl) {
      cleanParams.set("ws", "off");
    }
    shareUrl.search = cleanParams.toString();
    try {
      await navigator.clipboard.writeText(shareUrl.toString());
      setCopiedLink(true);
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedLink(false);
      }, 1800);
    } catch {
      // Clipboard API may be blocked in non-secure contexts
    }
  };

  const statusLabel = !wsUrl
    ? "Local tabs only"
    : wsStatus === "connected"
      ? "Live sync"
      : wsStatus === "connecting"
        ? "Connecting…"
        : "Reconnecting…";

  const statusTone = !wsUrl
    ? "local"
    : wsStatus === "connected"
      ? "connected"
      : "connecting";

  return (
    <div className="collab-playground">
      <section className="panel collab-session-bar" aria-label="Collaboration session controls">
        <div className="collab-identity-group">
          <label className="collab-name-field">
            <span className="collab-field-label">You</span>
            <span className="collab-name-input-wrap">
              <span
                className="collab-color-badge"
                style={{ backgroundColor: userColor, color: userTextColor }}
                data-collab-self-color={userColor}
                aria-hidden="true"
              >
                {effectiveName.slice(0, 1).toUpperCase()}
              </span>
              <input
                type="text"
                className="collab-name-input"
                aria-label="Your display name"
                value={displayName}
                maxLength={32}
                placeholder="Enter your name…"
                onChange={(e) => handleNameChange(e.target.value)}
              />
            </span>
          </label>
          <button
            type="button"
            className="collab-mini-btn"
            onClick={handleRandomizeName}
            title="Generate a new random name"
          >
            Shuffle name
          </button>
        </div>

        <div className="collab-room-group">
          <span className={`collab-status-pill collab-status-pill--${statusTone}`} data-collab-status={statusTone}>
            <span className="collab-status-dot" aria-hidden="true" />
            {statusLabel}
          </span>
          <span className="collab-room-badge" title="Active collaboration room">
            Room: <code>{urlConfig.room}</code>
          </span>
          <button type="button" className="collab-mini-btn" onClick={handleCopyLink}>
            {copiedLink ? "Copied link!" : "Copy invite link"}
          </button>
          {urlConfig.room === PUBLIC_ROOM_ID ? (
            <button
              type="button"
              className="collab-mini-btn"
              onClick={() => switchRoom(generatePrivateRoomId())}
            >
              New private room
            </button>
          ) : (
            <button
              type="button"
              className="collab-mini-btn"
              onClick={() => switchRoom(PUBLIC_ROOM_ID)}
            >
              Public room
            </button>
          )}
        </div>
      </section>

      <div className={showComments ? "collab-workspace collab-workspace--with-comments" : "collab-workspace"}>
      <section className="collab-pane" aria-label="Collaborative editor">
        <div className="collab-pane-bar">
          <div className="collab-presence-list" aria-label="Online collaborators">
            <span
              className="collab-pill"
              data-collab-self-pill="true"
              data-collab-color={userColor}
            >
              <span className="collab-dot" style={{ background: userColor }} />
              {effectiveName} (You)
            </span>
            {peers.map((peer) => (
              <span
                className="collab-pill"
                key={peer.clientId}
                data-collab-peer-pill={peer.user.name}
                data-collab-color={peer.user.color}
              >
                <span className="collab-dot" style={{ background: peer.user.color }} />
                {peer.user.name || `Guest ${peer.clientId}`}
              </span>
            ))}
            {peers.length === 0 && (
              <span className="collab-presence-hint">
                Open this URL in another tab or share the invite link to collaborate live.
              </span>
            )}
          </div>

          <span className="collab-pane-actions">
            <button
              type="button"
              className="collab-mini-btn"
              disabled={!canUndo || urlConfig.readOnly}
              onClick={() => editorRef.current?.commands.undo()}
            >
              Undo
            </button>
            <button
              type="button"
              className="collab-mini-btn"
              disabled={!canRedo || urlConfig.readOnly}
              onClick={() => editorRef.current?.commands.redo()}
            >
              Redo
            </button>
            <button
              type="button"
              className="collab-mini-btn"
              aria-pressed={showComments}
              onClick={() => setShowComments((v) => !v)}
            >
              Comments{commentCount > 0 ? ` (${commentCount})` : ""}
            </button>
          </span>
        </div>

        {!urlConfig.readOnly && (
          <div className="collab-pane-bar">
            <span className="collab-pane-actions">
              <button type="button" className="collab-mini-btn" disabled={!canBookmark} onClick={saveSelection}>
                Bookmark selection
              </button>
              <button type="button" className="collab-mini-btn" disabled={!bookmark} onClick={revisitSelection}>
                Jump back
              </button>
            </span>
            <span className="collab-presence-hint" role="status">
              {bookmarkNotice || "Select text to track it through edits."}
            </span>
          </div>
        )}
        <div className="collab-editor-host" ref={hostRef} />
      </section>

      <div
        className="collab-comments-sidebar"
        ref={commentsPanelHostRef}
        hidden={!showComments}
      />
      </div>

      <section className="panel panel-output">
        <div className="panel-header">
          <h2>Live canonical Markdown</h2>
          <p>A standalone Markdown codec reads the Yjs document as collaborators edit.</p>
        </div>
        <pre
          className="collab-markdown-preview"
          data-collab-markdown="true"
          role="region"
          aria-label="Live canonical Markdown"
          tabIndex={0}
        >
          <code>{markdown}</code>
        </pre>
      </section>
    </div>
  );
}
