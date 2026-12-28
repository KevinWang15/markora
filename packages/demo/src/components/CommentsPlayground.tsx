import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { createEditor, type MarkdownEditor } from "markora";
import { createBlockHandlesExtension } from "markora/block-handles";
import "markora/block-handles.css";
import {
  createCommentsExtension,
  createCommentsPanel,
  type CommentsCommands,
  type CommentsPanelHandle,
  type CommentsState,
  type OverlappingHighlightPolicy,
  type SerializedCommentThread,
} from "markora/comments";
import { createMentionsExtension, type MentionItem } from "markora/mentions";
import {
  createSuggestionsExtension,
  createSuggestionsPanel,
  type SuggestionsCommands,
  type SuggestionsPanelHandle,
  type SuggestionsState,
} from "markora/suggestions";
import { createDefaultUi } from "markora-ui";
import "markora/comments.css";
import "markora/mentions.css";
import "markora/suggestions.css";
import { createLocalReviewFiles, mentionDirectory } from "../lib/playgroundComments";
import "../pages/comments.css";

type PlaygroundReviewMode = "editing" | "suggesting" | "readonly";
type SidebarTab = "comments" | "suggestions";
type OutputTab = "markdown" | "accepted" | "json";

const DEMO_MENTIONS: readonly MentionItem[] = Object.freeze([
  { id: "u-ada", handle: "ada", label: "Ada Lovelace", description: "Core Architecture", color: "#2563eb" },
  { id: "u-grace", handle: "grace", label: "Grace Hopper", description: "Compilers & Runtime", color: "#db2777" },
  { id: "u-linus", handle: "linus", label: "Linus Torvalds", description: "Systems & Perf", color: "#0d9488" },
  { id: "u-margaret", handle: "margaret", label: "Margaret Hamilton", description: "Reliability Eng", color: "#7c3aed" },
  { id: "u-alan", handle: "alan", label: "Alan Turing", description: "CRDT & Sync", color: "#d97706" },
]);

const directory = mentionDirectory(() => DEMO_MENTIONS);

const INITIAL_REVIEW_MARKDOWN = [
  "# Q4 Launch Architecture Review",
  "",
  "Markora's highlight and comment engine works seamlessly in both **editing mode** and **read-only mode** — switch the toggle above to verify that read-only mode strips all editing controls and syntax chrome while still letting reviewers highlight and comment. Type `@` anywhere to mention teammates like @ada.",
  "",
  "> [!NOTE]",
  "> Try selecting text that overlaps the existing yellow highlight above, switch the overlap mode (`Allow`, `Merge`, `Replace`, `Block`), or switch to **Suggesting** mode to propose tracked inline edits.",
  "",
  "## Rollout Milestones",
  "",
  "| Phase | Scope | Owner |",
  "| :--- | :--- | :--- |",
  "| Alpha | Internal dogfooding with offline Markdown files | Core Team |",
  "| Beta | Collaborative review with read-only commenting | Platform Team |",
  "| GA | Public npm release & self-hosted relay | Release Eng |",
  "",
  "## Anchor Preservation",
  "",
  "```typescript",
  "export function anchorComment(quote: string, context: string): boolean {",
  "  // Highlights also render cleanly inside embedded CodeMirror code blocks!",
  "  return quote.trim().length > 0 && context.length >= 0;",
  "}",
  "```",
  "",
  "Canonical Markdown stays completely clean — comments live in a structured annotation layer alongside the document and re-anchor via portable text quotes even after reloads.",
].join("\n");

const INITIAL_THREADS: readonly SerializedCommentThread[] = Object.freeze([
  {
    id: "demo-thread-1",
    quote: {
      text: "editing mode and read-only mode",
      textBefore: "Markora's highlight and comment engine works seamlessly in both ",
      textAfter: " — switch the toggle above to verify",
    },
    color: "yellow",
    status: "open",
    createdAt: Date.now() - 1000 * 60 * 18,
    updatedAt: Date.now() - 1000 * 60 * 12,
    comments: [
      {
        id: "demo-msg-1",
        author: { name: "Ada Lovelace", color: "#2563eb" },
        body: "Love that reviewers can leave **rich comments** in `editable: false` read-only mode without seeing Markdown syntax markers. cc @grace",
        createdAt: Date.now() - 1000 * 60 * 18,
      },
      {
        id: "demo-msg-2",
        author: { name: "Grace Hopper", color: "#db2777" },
        body: "Agreed @ada — clicking this overlapping span cycles cleanly between both threads, and comment bodies support *italic*, `code`, and links.",
        createdAt: Date.now() - 1000 * 60 * 12,
      },
    ],
  },
  {
    id: "demo-thread-2",
    quote: {
      text: "read-only mode",
      textBefore: "works seamlessly in both editing mode and ",
      textAfter: " — switch the toggle above",
    },
    color: "blue",
    status: "open",
    createdAt: Date.now() - 1000 * 60 * 8,
    updatedAt: Date.now() - 1000 * 60 * 8,
    comments: [
      {
        id: "demo-msg-3",
        author: { name: "Linus Torvalds", color: "#0d9488" },
        body: "Overlapping highlight check: this nested comment overlaps the broader sentence above. Switch the **Overlap** selector to test all four `@notelix/web-marker` policies.",
        createdAt: Date.now() - 1000 * 60 * 8,
      },
    ],
  },
  {
    id: "demo-thread-3",
    quote: {
      text: "return quote.trim().length > 0",
      textBefore: "// Highlights also render cleanly inside embedded CodeMirror code blocks!\n  ",
      textAfter: " && context.length >= 0;",
    },
    color: "green",
    status: "open",
    createdAt: Date.now() - 1000 * 60 * 4,
    updatedAt: Date.now() - 1000 * 60 * 4,
    comments: [
      {
        id: "demo-msg-4",
        author: { name: "Margaret Hamilton", color: "#7c3aed" },
        body: "Even lines inside CodeMirror fenced code blocks highlight cleanly (`markora/comments`). Ping @linus if we want line-number deep links too.",
        createdAt: Date.now() - 1000 * 60 * 4,
      },
    ],
  },
]);

const OVERLAP_OPTIONS: readonly { value: OverlappingHighlightPolicy; label: string }[] = [
  { value: "allow", label: "Allow overlaps (Google Docs)" },
  { value: "merge", label: "Merge overlapping highlights" },
  { value: "deleteOverlappedHighlight", label: "Replace overlapped highlights" },
  { value: "dontCreateNewHighlight", label: "Block overlapping highlights" },
];

function findDocTextRange(editor: MarkdownEditor, needle: string): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  editor.view.state.doc.descendants((node, pos) => {
    if (found || !node.isText || !node.text) return;
    const idx = node.text.indexOf(needle);
    if (idx >= 0) {
      found = { from: pos + idx, to: pos + idx + needle.length };
    }
  });
  return found;
}

export function CommentsPlayground() {
  const location = useLocation();
  const initialParams = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const rawMode = params.get("mode");
    const mode: PlaygroundReviewMode =
      params.get("readonly") === "1" || rawMode === "readonly"
        ? "readonly"
        : rawMode === "suggesting"
          ? "suggesting"
          : "editing";
    const rawOverlap = params.get("overlap");
    const overlap: OverlappingHighlightPolicy =
      rawOverlap === "allow"
      || rawOverlap === "merge"
      || rawOverlap === "deleteOverlappedHighlight"
      || rawOverlap === "dontCreateNewHighlight"
        ? rawOverlap
        : "allow";
    return { mode, overlap };
  }, [location.search]);

  const [reviewMode, setReviewMode] = useState<PlaygroundReviewMode>(initialParams.mode);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(
    initialParams.mode === "suggesting" ? "suggestions" : "comments",
  );
  const [outputTab, setOutputTab] = useState<OutputTab>("markdown");
  const [overlapPolicy, setOverlapPolicy] = useState<OverlappingHighlightPolicy>(initialParams.overlap);
  const handles = useMemo(() => createBlockHandlesExtension(), []);
  const canModerate = useRef(true);
  const [reviewerName, setReviewerName] = useState("Reviewer");
  const [markdown, setMarkdown] = useState(INITIAL_REVIEW_MARKDOWN);
  const [acceptedMarkdown, setAcceptedMarkdown] = useState(INITIAL_REVIEW_MARKDOWN);
  const [serializedJson, setSerializedJson] = useState("[]");
  const [openCommentsCount, setOpenCommentsCount] = useState(INITIAL_THREADS.length);
  const [suggestionsCount, setSuggestionsCount] = useState(0);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const editorHostRef = useRef<HTMLDivElement>(null);
  const commentsPanelHostRef = useRef<HTMLDivElement>(null);
  const suggestionsPanelHostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MarkdownEditor | null>(null);
  const commentsApiRef = useRef<{ commands: CommentsCommands; state: CommentsState } | null>(null);
  const suggestionsApiRef = useRef<{ commands: SuggestionsCommands; state: SuggestionsState } | null>(null);
  const commentsPanelRef = useRef<CommentsPanelHandle | null>(null);
  const suggestionsPanelRef = useRef<SuggestionsPanelHandle | null>(null);
  const reviewerRef = useRef(reviewerName);
  reviewerRef.current = reviewerName;
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashNotice = (message: string) => {
    setStatusNotice(message);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setStatusNotice(null), 3200);
  };

  useEffect(() => {
    setReviewMode(initialParams.mode);
  }, [initialParams.mode]);

  useEffect(() => {
    setOverlapPolicy(initialParams.overlap);
  }, [initialParams.overlap]);

  useEffect(() => {
    const host = editorHostRef.current;
    const commentsHost = commentsPanelHostRef.current;
    const suggestionsHost = suggestionsPanelHostRef.current;
    if (!host || !commentsHost || !suggestionsHost) return;

    const getUser = () => ({
      name: reviewerRef.current.trim() || "Reviewer",
      color: "#0969da",
    });

    const mentions = createMentionsExtension({ items: directory });

    const suggestions = createSuggestionsExtension({
      initialMode: reviewMode === "suggesting" ? "suggesting" : "editing",
      currentUser: getUser,
      onSuggestionsChange: (list) => {
        setSuggestionsCount(list.length);
        const sApi = suggestionsApiRef.current;
        if (sApi) {
          setAcceptedMarkdown(sApi.state.getMarkdown("accepted"));
        }
      },
    });

    const comments = createCommentsExtension({
      initialThreads: INITIAL_THREADS,
      currentUser: getUser,
      mentions: directory,
      canChangeThreadStatus: () => canModerate.current,
      canChangeThreadColor: () => canModerate.current,
      canDeleteThread: () => canModerate.current,
      overlappingHighlight: overlapPolicy,
      allowInReadOnly: true,
      onThreadsChange: (threads) => {
        setOpenCommentsCount(threads.filter((t) => t.status === "open").length);
        const cApi = commentsApiRef.current;
        if (cApi) {
          setSerializedJson(JSON.stringify(cApi.state.serializeThreads(), null, 2));
        }
      },
      onRequestCreateComment: (selection) => {
        setSidebarTab("comments");
        commentsPanelRef.current?.openComposer(selection);
      },
    });

    const readOnly = reviewMode === "readonly";
    const editor = createEditor({
      element: host,
      markdown: INITIAL_REVIEW_MARKDOWN,
      editable: !readOnly,
      ariaLabel: readOnly ? "Read-only document review" : "Document review editor",
      attributes: readOnly ? { role: "document", tabindex: "-1" } : {},
      slashCommands: true,
      ui: createDefaultUi(),
      extensions: [mentions, suggestions, comments, handles],
      onChange: (nextMd) => {
        setMarkdown(nextMd);
        const sApi = suggestionsApiRef.current;
        if (sApi) setAcceptedMarkdown(sApi.state.getMarkdown("accepted"));
      },
    });

    editorRef.current = editor;
    const cApi = editor.extensions.get(comments);
    const sApi = editor.extensions.get(suggestions);
    commentsApiRef.current = cApi;
    suggestionsApiRef.current = sApi;

    // Seed one subtle example tracked replacement cleanly (temporarily editable if mounted read-only).
    const wasEditable = editor.view.editable;
    if (!wasEditable) {
      editor.updateOptions({ editable: true });
    }
    const targetSpan = findDocTextRange(editor, "self-hosted relay");
    if (targetSpan) {
      sApi.commands.suggestReplace(targetSpan.from, targetSpan.to, "self-hosted Yjs relay", {
        id: "demo-suggestion-1",
        author: { id: "u-alan", name: "Alan Turing", color: "#d97706" },
        createdAt: Date.now() - 1000 * 60 * 6,
      });
    }
    if (!wasEditable) {
      editor.updateOptions({
        editable: false,
        ariaLabel: "Read-only document review",
        attributes: { role: "document", tabindex: "-1" },
      });
    }

    const files = createLocalReviewFiles();
    const cPanel = createCommentsPanel({
      markdown: files.markdown,
      editor,
      comments,
      container: commentsHost,
      currentUser: getUser,
      mentions: directory,
      title: "Comments & Highlights",
    });
    const sPanel = createSuggestionsPanel({
      editor,
      suggestions,
      container: suggestionsHost,
      title: "Tracked Suggestions",
    });

    commentsPanelRef.current = cPanel;
    suggestionsPanelRef.current = sPanel;
    setMarkdown(editor.getMarkdown());
    setAcceptedMarkdown(sApi.state.getMarkdown("accepted"));
    setSerializedJson(JSON.stringify(cApi.state.serializeThreads(), null, 2));
    setOpenCommentsCount(cApi.state.getThreads({ status: "open" }).length);
    setSuggestionsCount(sApi.state.getSuggestions().length);

    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      cPanel.destroy();
      files.destroy();
      sPanel.destroy();
      commentsPanelRef.current = null;
      suggestionsPanelRef.current = null;
      commentsApiRef.current = null;
      suggestionsApiRef.current = null;
      editorRef.current = null;
      editor.destroy();
    };
  }, []);

  // Dynamically toggle between Editing, Suggesting, and Read-Only without remounting!
  useEffect(() => {
    const editor = editorRef.current;
    const sApi = suggestionsApiRef.current;
    if (!editor || editor.isDestroyed) return;
    const readOnly = reviewMode === "readonly";
    editor.updateOptions({
      editable: !readOnly,
      ariaLabel: readOnly ? "Read-only document review" : "Document review editor",
      attributes: readOnly ? { role: "document", tabindex: "-1" } : {},
    });
    editor.extensions.get(handles).commands.setEnabled(reviewMode === "editing");
    if (sApi && !readOnly) {
      sApi.commands.setMode(reviewMode === "suggesting" ? "suggesting" : "editing");
    }
  }, [reviewMode, handles]);

  useEffect(() => {
    commentsApiRef.current?.commands.setOverlappingPolicy(overlapPolicy);
  }, [overlapPolicy]);

  useEffect(() => {
    commentsPanelRef.current?.refresh();
  }, [reviewerName]);

  const handleSimulateReload = () => {
    const editor = editorRef.current;
    const cApi = commentsApiRef.current;
    if (!editor || !cApi) return;
    const savedMd = editor.getMarkdown();
    const savedThreads = cApi.state.serializeThreads();
    editor.commands.resetMarkdown(savedMd);
    cApi.commands.loadThreads(savedThreads);
    const reanchored = cApi.state.getThreads({ status: "all", includeOrphaned: true });
    const matched = reanchored.filter((t) => !t.orphaned).length;
    setMarkdown(editor.getMarkdown());
    setAcceptedMarkdown(suggestionsApiRef.current?.state.getMarkdown("accepted") ?? editor.getMarkdown());
    setSerializedJson(JSON.stringify(cApi.state.serializeThreads(), null, 2));
    flashNotice(`Reloaded from clean Markdown — re-anchored ${matched}/${reanchored.length} highlight threads.`);
  };

  const handleResetDemo = () => {
    const editor = editorRef.current;
    const cApi = commentsApiRef.current;
    const sApi = suggestionsApiRef.current;
    if (!editor || !cApi || !sApi) return;
    commentsPanelRef.current?.closeComposer();
    const wasEditable = editor.view.editable;
    if (!wasEditable) editor.updateOptions({ editable: true });
    editor.commands.resetMarkdown(INITIAL_REVIEW_MARKDOWN);
    cApi.commands.loadThreads(INITIAL_THREADS);
    const targetSpan = findDocTextRange(editor, "self-hosted relay");
    if (targetSpan) {
      sApi.commands.suggestReplace(targetSpan.from, targetSpan.to, "self-hosted Yjs relay", {
        id: "demo-suggestion-1",
        author: { id: "u-alan", name: "Alan Turing", color: "#d97706" },
        createdAt: Date.now() - 1000 * 60 * 6,
      });
    }
    if (!wasEditable) {
      editor.updateOptions({
        editable: false,
        ariaLabel: "Read-only document review",
        attributes: { role: "document", tabindex: "-1" },
      });
    }
    setMarkdown(editor.getMarkdown());
    setAcceptedMarkdown(sApi.state.getMarkdown("accepted"));
    setSerializedJson(JSON.stringify(cApi.state.serializeThreads(), null, 2));
    flashNotice("Reset demo document, comments, and tracked suggestions.");
  };

  const readOnly = reviewMode === "readonly";
  const suggesting = reviewMode === "suggesting";

  return (
    <div className="comments-playground">
      <section className="panel comments-control-bar" aria-label="Review and comment controls">
        <div className="comments-control-group">
          <div className="comments-mode-switch" role="group" aria-label="Document mode">
            <button
              type="button"
              className={`comments-mode-btn${reviewMode === "editing" ? " is-active" : ""}`}
              aria-pressed={reviewMode === "editing"}
              data-comments-mode="editing"
              onClick={() => setReviewMode("editing")}
            >
              Editing
            </button>
            <button
              type="button"
              className={`comments-mode-btn comments-mode-btn--suggest${suggesting ? " is-active" : ""}`}
              aria-pressed={suggesting}
              data-comments-mode="suggesting"
              onClick={() => {
                setReviewMode("suggesting");
                setSidebarTab("suggestions");
              }}
            >
              Suggesting
            </button>
            <button
              type="button"
              className={`comments-mode-btn${readOnly ? " is-active" : ""}`}
              aria-pressed={readOnly}
              data-comments-mode="readonly"
              onClick={() => setReviewMode("readonly")}
            >
              Read-only
            </button>
          </div>

          <label className="comments-inline-field">
            <span>Reviewer</span>
            <input
              type="text"
              className="comments-inline-input"
              aria-label="Reviewer display name"
              value={reviewerName}
              maxLength={32}
              onChange={(e) => setReviewerName(e.target.value)}
            />
          </label>
        </div>

        <div className="comments-control-group">
          <label className="comments-inline-field">
            <input
              type="checkbox"
              defaultChecked
              onChange={(event) => {
                canModerate.current = event.target.checked;
                commentsPanelRef.current?.refresh();
              }}
            />
            Moderate threads
          </label>

          <label className="comments-inline-field">
            <span>Overlap</span>
            <select
              className="comments-inline-select"
              aria-label="Overlapping highlight policy"
              value={overlapPolicy}
              onChange={(e) => setOverlapPolicy(e.target.value as OverlappingHighlightPolicy)}
            >
              {OVERLAP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="comments-action-btn"
            onClick={handleResetDemo}
          >
            Reset demo
          </button>
        </div>
      </section>

      {statusNotice ? (
        <div className="comments-status-toast" role="status" aria-live="polite">
          {statusNotice}
        </div>
      ) : null}

      <div
        className="comments-workspace"
        data-readonly={readOnly ? "true" : "false"}
        data-suggesting={suggesting ? "true" : "false"}
      >
        <section className="comments-document-pane" aria-label="Document surface">
          <div className="comments-document-bar">
            <span
              className={`comments-mode-badge${
                readOnly ? " is-readonly" : suggesting ? " is-suggesting" : ""
              }`}
            >
              {readOnly
                ? "Read-only · Comments enabled"
                : suggesting
                  ? "Suggesting · Tracked changes active"
                  : "Editing · Slash, @Mentions & Comments"}
            </span>
            <span className="comments-hint">
              {readOnly
                ? "Read-only document — select any text to highlight or comment."
                : suggesting
                  ? "Type, replace, or backspace text to propose tracked edits — click any span to Accept/Reject."
                  : "Select any text to highlight/comment, or type @ to mention teammates."}
            </span>
          </div>
          <div className="comments-editor-host" ref={editorHostRef} />
        </section>

        <div className="comments-sidebar-shell">
          <div className="comments-sidebar-tabs" role="tablist" aria-label="Review sidebar">
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === "comments"}
              className={`comments-sidebar-tab${sidebarTab === "comments" ? " is-active" : ""}`}
              data-sidebar-tab="comments"
              onClick={() => setSidebarTab("comments")}
            >
              Comments ({openCommentsCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === "suggestions"}
              className={`comments-sidebar-tab${sidebarTab === "suggestions" ? " is-active" : ""}`}
              data-sidebar-tab="suggestions"
              onClick={() => setSidebarTab("suggestions")}
            >
              Suggestions ({suggestionsCount})
            </button>
          </div>

          <div ref={commentsPanelHostRef} hidden={sidebarTab !== "comments"} />
          <div ref={suggestionsPanelHostRef} hidden={sidebarTab !== "suggestions"} />
        </div>
      </div>

      <section className="panel panel-output">
        <div className="panel-header comments-output-header">
          <div>
            <h2>
              {outputTab === "markdown"
                ? "Clean canonical Markdown"
                : outputTab === "accepted"
                  ? "Accepted suggestions preview"
                  : "Portable comments JSON"}
            </h2>
            <p>
              {outputTab === "markdown"
                ? "Highlights, comments, and unaccepted suggestions stay strictly outside serialized Markdown."
                : outputTab === "accepted"
                  ? "Preview what canonical Markdown will look like once all pending tracked suggestions are accepted."
                  : "Portable quote anchors ({ text, textBefore, textAfter }) re-anchor automatically across reloads."}
            </p>
          </div>
          <div className="comments-output-controls">
            <div className="comments-mode-switch" role="tablist" aria-label="Output inspector">
              <button
                type="button"
                role="tab"
                aria-selected={outputTab === "markdown"}
                className={`comments-mode-btn${outputTab === "markdown" ? " is-active" : ""}`}
                data-output-tab="markdown"
                onClick={() => setOutputTab("markdown")}
              >
                Canonical MD
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={outputTab === "accepted"}
                className={`comments-mode-btn${outputTab === "accepted" ? " is-active" : ""}`}
                data-output-tab="accepted"
                onClick={() => setOutputTab("accepted")}
              >
                Accepted preview
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={outputTab === "json"}
                className={`comments-mode-btn${outputTab === "json" ? " is-active" : ""}`}
                data-output-tab="json"
                onClick={() => setOutputTab("json")}
              >
                Comments JSON
              </button>
            </div>
            {outputTab === "json" ? (
              <button
                type="button"
                className="comments-action-btn comments-action-btn--primary"
                data-comments-reanchor="true"
                onClick={handleSimulateReload}
              >
                Simulate reload &amp; re-anchor
              </button>
            ) : null}
          </div>
        </div>
        <pre
          className="comments-markdown-preview"
          data-comments-markdown={outputTab === "markdown" ? "true" : undefined}
          data-comments-accepted-markdown={outputTab === "accepted" ? "true" : undefined}
          data-comments-json={outputTab === "json" ? "true" : undefined}
          role="region"
          aria-label={
            outputTab === "markdown"
              ? "Clean canonical Markdown"
              : outputTab === "accepted"
                ? "Accepted suggestions preview"
                : "Portable comments JSON"
          }
          tabIndex={0}
        >
          <code>
            {outputTab === "markdown"
              ? markdown
              : outputTab === "accepted"
                ? acceptedMarkdown
                : serializedJson}
          </code>
        </pre>
      </section>
    </div>
  );
}
