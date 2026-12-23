import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { createEditor, type MarkdownEditor } from "markora";
import {
  createCommentsExtension,
  createCommentsPanel,
  type CommentsCommands,
  type CommentsPanelHandle,
  type OverlappingHighlightPolicy,
  type SerializedCommentThread,
} from "markora/comments";
import { createDefaultUi } from "markora-ui";
import "markora/comments.css";
import "../pages/comments.css";

const INITIAL_REVIEW_MARKDOWN = [
  "# Q4 Launch Architecture Review",
  "",
  "Markora's highlight and comment engine works seamlessly in both **editing mode** and **read-only mode** — switch the toggle above to verify that read-only mode strips all editing controls and syntax chrome while still letting reviewers highlight and comment.",
  "",
  "> [!NOTE]",
  "> Try selecting text that overlaps an existing yellow highlight below, or switch the overlap mode (`Allow`, `Merge`, `Replace`, `Block`) to test all four policies inspired by `@notelix/web-marker`.",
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
        body: "Love that reviewers can leave comments in read-only mode without seeing Markdown syntax markers or focus rings.",
        createdAt: Date.now() - 1000 * 60 * 18,
      },
      {
        id: "demo-msg-2",
        author: { name: "Grace Hopper", color: "#db2777" },
        body: "Agreed — and clicking this overlapping span cycles cleanly between both threads.",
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
        body: "Overlapping highlight check: this nested comment overlaps the broader sentence above.",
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
        body: "Even lines inside CodeMirror fenced code blocks highlight and stay clickable.",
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

export function CommentsPlayground() {
  const location = useLocation();
  const initialParams = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const readOnly = params.get("readonly") === "1";
    const rawOverlap = params.get("overlap");
    const overlap: OverlappingHighlightPolicy =
      rawOverlap === "allow"
      || rawOverlap === "merge"
      || rawOverlap === "deleteOverlappedHighlight"
      || rawOverlap === "dontCreateNewHighlight"
        ? rawOverlap
        : "allow";
    return { readOnly, overlap };
  }, [location.search]);

  const [readOnly, setReadOnly] = useState(initialParams.readOnly);
  const [overlapPolicy, setOverlapPolicy] = useState<OverlappingHighlightPolicy>(initialParams.overlap);
  const [reviewerName, setReviewerName] = useState("Reviewer");
  const [markdown, setMarkdown] = useState(INITIAL_REVIEW_MARKDOWN);

  const editorHostRef = useRef<HTMLDivElement>(null);
  const panelHostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MarkdownEditor | null>(null);
  const commentsCmdsRef = useRef<CommentsCommands | null>(null);
  const panelRef = useRef<CommentsPanelHandle | null>(null);
  const reviewerRef = useRef(reviewerName);
  reviewerRef.current = reviewerName;

  useEffect(() => {
    setReadOnly(initialParams.readOnly);
  }, [initialParams.readOnly]);

  useEffect(() => {
    setOverlapPolicy(initialParams.overlap);
  }, [initialParams.overlap]);

  useEffect(() => {
    const host = editorHostRef.current;
    const panelHost = panelHostRef.current;
    if (!host || !panelHost) return;

    const getUser = () => ({
      name: reviewerRef.current.trim() || "Reviewer",
      color: "#0969da",
    });

    const comments = createCommentsExtension({
      initialThreads: INITIAL_THREADS,
      currentUser: getUser,
      overlappingHighlight: overlapPolicy,
      allowInReadOnly: true,
      onRequestCreateComment: (selection) => {
        panelRef.current?.openComposer(selection);
      },
    });

    const editor = createEditor({
      element: host,
      markdown: INITIAL_REVIEW_MARKDOWN,
      editable: !readOnly,
      ariaLabel: readOnly ? "Read-only document review" : "Document review editor",
      attributes: readOnly ? { role: "document", tabindex: "-1" } : {},
      slashCommands: true,
      ui: createDefaultUi(),
      extensions: [comments],
      onChange: (nextMd) => setMarkdown(nextMd),
    });

    editorRef.current = editor;
    commentsCmdsRef.current = editor.extensions.get(comments).commands;

    const panel = createCommentsPanel({
      editor,
      comments,
      container: panelHost,
      currentUser: getUser,
      title: "Comments & Highlights",
    });
    panelRef.current = panel;
    setMarkdown(editor.getMarkdown());

    return () => {
      panel.destroy();
      panelRef.current = null;
      commentsCmdsRef.current = null;
      editorRef.current = null;
      editor.destroy();
    };
  }, []);

  // Dynamically toggle between Editing Mode and Read-Only Mode without remounting!
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    editor.updateOptions({
      editable: !readOnly,
      ariaLabel: readOnly ? "Read-only document review" : "Document review editor",
      attributes: readOnly ? { role: "document", tabindex: "-1" } : {},
    });
  }, [readOnly]);

  // Dynamically update overlap policy without remounting.
  useEffect(() => {
    const cmds = commentsCmdsRef.current;
    if (!cmds) return;
    cmds.setOverlappingPolicy(overlapPolicy);
  }, [overlapPolicy]);

  // Refresh panel authorship affordances (Edit/Delete) when reviewer name changes.
  useEffect(() => {
    panelRef.current?.refresh();
  }, [reviewerName]);

  return (
    <div className="comments-playground">
      <section className="panel comments-control-bar" aria-label="Review and comment controls">
        <div className="comments-control-group">
          <div className="comments-mode-switch" role="group" aria-label="Document mode">
            <button
              type="button"
              className={`comments-mode-btn${!readOnly ? " is-active" : ""}`}
              aria-pressed={!readOnly}
              data-comments-mode="editing"
              onClick={() => setReadOnly(false)}
            >
              Editing mode
            </button>
            <button
              type="button"
              className={`comments-mode-btn${readOnly ? " is-active" : ""}`}
              aria-pressed={readOnly}
              data-comments-mode="readonly"
              onClick={() => setReadOnly(true)}
            >
              Read-only mode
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
        </div>
      </section>

      <div className="comments-workspace" data-readonly={readOnly ? "true" : "false"}>
        <section className="comments-document-pane" aria-label="Document surface">
          <div className="comments-document-bar">
            <span className={`comments-mode-badge${readOnly ? " is-readonly" : ""}`}>
              {readOnly ? "Read-only · Comments enabled" : "Editing · Slash & Comments enabled"}
            </span>
            <span className="comments-hint">
              Select any text — even inside tables or code blocks — to highlight or comment.
            </span>
          </div>
          <div className="comments-editor-host" ref={editorHostRef} />
        </section>

        <div className="comments-sidebar-shell" ref={panelHostRef} />
      </div>

      <section className="panel panel-output">
        <div className="panel-header">
          <h2>Clean canonical Markdown</h2>
          <p>Highlights and comment threads stay strictly outside the serialized Markdown output.</p>
        </div>
        <pre
          className="comments-markdown-preview"
          data-comments-markdown="true"
          role="region"
          aria-label="Clean canonical Markdown"
          tabIndex={0}
        >
          <code>{markdown}</code>
        </pre>
      </section>
    </div>
  );
}
