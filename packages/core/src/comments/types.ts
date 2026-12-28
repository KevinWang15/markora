import type { CommentActionOptions } from "./actions";
import type { MarkdownEditor } from "../editorApi";
import type { MentionSource } from "../mentions/types";

export type HighlightColorPreset = "yellow" | "green" | "blue" | "pink" | "purple";

export type HighlightColor = HighlightColorPreset | (string & {});

export const HIGHLIGHT_COLOR_PRESETS: readonly HighlightColorPreset[] = Object.freeze([
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
]);

/**
 * Overlap policy when creating a new highlight/comment over an existing open
 * highlight (matching `@notelix/web-marker`'s four battle-tested modes):
 * - `"allow"` (default, Google Docs style): overlapping & nested highlights coexist.
 * - `"dontCreateNewHighlight"`: refuse creating a highlight that intersects an existing one.
 * - `"deleteOverlappedHighlight"`: delete intersecting highlights before creating the new one.
 * - `"merge"`: iteratively expand boundaries to encompass intersecting highlights into one unified highlight.
 */
export type OverlappingHighlightPolicy =
  | "allow"
  | "dontCreateNewHighlight"
  | "deleteOverlappedHighlight"
  | "merge";

export type CommentThreadStatus = "open" | "resolved";

export type CommentAuthor = Readonly<{
  name: string;
  id?: string;
  color?: string;
  avatar?: string;
}>;

/**
 * Portable W3C / web-marker–style text-quote anchor so highlights survive
 * document reloads, `reconcileMarkdown()`, `resetMarkdown()`, and external
 * Markdown edits outside Markora.
 */
export type CommentQuote = Readonly<{
  text: string;
  textBefore: string;
  textAfter: string;
}>;

export type CommentMessage = Readonly<{
  id: string;
  author: CommentAuthor;
  body: string;
  createdAt: number;
  updatedAt?: number;
}>;

export type CommentThread = Readonly<{
  id: string;
  /** Current ProseMirror start position (equals `to` when `orphaned` is true). */
  from: number;
  /** Current ProseMirror end position (equals `from` when `orphaned` is true). */
  to: number;
  /** Portable text-quote selector for re-anchoring across reloads/reconciles. */
  quote: CommentQuote;
  /** Plain-text character offset hint used to disambiguate duplicate quotes. */
  offsetHint?: number;
  /** True when the anchored text was deleted or could not be re-anchored. */
  orphaned: boolean;
  /** Highlight color preset or sanitized CSS color. */
  color: HighlightColor;
  status: CommentThreadStatus;
  /** Ordered comment messages. Empty array represents a standalone highlight. */
  comments: readonly CommentMessage[];
  createdAt: number;
  updatedAt: number;
  /** Optional host-defined JSON metadata. */
  metadata?: Readonly<Record<string, unknown>>;
}>;

/** Portable JSON snapshot of a comment thread for database/storage persistence. */
export type SerializedCommentThread = Readonly<{
  id: string;
  quote: CommentQuote;
  offsetHint?: number;
  /** Optional last-known ProseMirror positions (used as hints; re-anchored via `quote`). */
  from?: number;
  to?: number;
  color?: HighlightColor;
  status?: CommentThreadStatus;
  comments?: readonly CommentMessage[];
  createdAt?: number;
  updatedAt?: number;
  metadata?: Readonly<Record<string, unknown>>;
}>;

export type HighlightSegment = Readonly<{
  from: number;
  to: number;
  ids: readonly string[];
  primaryId: string;
  count: number;
  active: boolean;
  hovered: boolean;
  color: HighlightColor;
  hasComments: boolean;
}>;

export type CommentSelectionRect = Readonly<{
  left: number;
  top: number;
  right: number;
  bottom: number;
}>;

export type CommentSelectionSnapshot = Readonly<{
  from: number;
  to: number;
  text: string;
  quote: CommentQuote;
  rect: CommentSelectionRect;
}>;

export type CreateCommentThreadInput = Readonly<{
  /** Optional explicit thread ID (auto-generated when omitted). */
  id?: string;
  /** Explicit ProseMirror start position; defaults to current annotatable selection. */
  from?: number;
  /** Explicit ProseMirror end position; defaults to current annotatable selection. */
  to?: number;
  /** Initial comment text. Omit or leave empty to create a standalone highlight. */
  body?: string;
  /** Author for the initial comment (defaults to extension `currentUser`). */
  author?: CommentAuthor;
  /** Highlight color preset or safe CSS color (defaults to extension `defaultColor`). */
  color?: HighlightColor;
  /** Optional host metadata attached to the thread. */
  metadata?: Readonly<Record<string, unknown>>;
  /** Override whether to immediately focus/activate the created thread. Default: `true`. */
  activate?: boolean;
}>;

export type AddCommentReplyInput = Readonly<{
  id?: string;
  body: string;
  author?: CommentAuthor;
}>;

export type CommentHighlightClickEvent = Readonly<{
  id: string;
  ids: readonly string[];
  thread: CommentThread;
  threads: readonly CommentThread[];
  nativeEvent: Event;
}>;

export type CommentHighlightHoverEvent = Readonly<{
  id: string | null;
  ids: readonly string[];
  thread: CommentThread | null;
  hovering: boolean;
  nativeEvent: Event;
}>;

export type CommentHighlightDeleteReason =
  | "user"
  | "overlap-delete"
  | "overlap-merge"
  | "clear";

export type CommentSelectionActionOptions = Readonly<{
  /** Show the "Comment" / "Reply" action button. Default: `true`. */
  showCommentButton?: boolean;
  /** Show quick highlight color buttons. Default: `true`. */
  showHighlightColors?: boolean;
  /** Show a remove/delete button when inspecting an active highlight. Default: `true`. */
  showDeleteButton?: boolean;
  /** Show the floating pill when an existing highlight is activated. Default: `true`. */
  showOnActiveHighlight?: boolean;
  /** Highlight color presets offered in the floating pill. */
  colors?: readonly HighlightColorPreset[];
  /** Label for the comment button. Default: `"Comment"`. */
  commentLabel?: string;
  /** Label for the comment/reply button when the active highlight already has comments. Default: `"Reply"`. */
  replyLabel?: string;
  /** Placeholder for the inline comment composer textarea. Default: `"Add a comment…"`. */
  composerPlaceholder?: string;
  /** Placeholder when replying to an existing active highlight. Default: `"Add a reply…"`. */
  replyPlaceholder?: string;
  /** Label for the inline composer submit button. Default: `"Comment"`. */
  submitLabel?: string;
  /** Label for the inline composer cancel button. Default: `"Cancel"`. */
  cancelLabel?: string;
}>;

/** Action callbacks return true when submitted. Use accepted to clear a draft after host confirmation. */
export type CommentSelectionActionRenderer = (
  props: Readonly<{
    selection: CommentSelectionSnapshot | null;
    activeThread: CommentThread | null;
    activeThreadRect: CommentSelectionRect | null;
    editor: MarkdownEditor;
    editable: boolean;
    createHighlight: (color?: HighlightColor, target?: CommentSelectionSnapshot) => boolean;
    createComment: (body: string, color?: HighlightColor, target?: CommentSelectionSnapshot, accepted?: () => void) => boolean;
    requestComment: (target?: CommentSelectionSnapshot) => void;
    setThreadColor: (threadId: string, color: HighlightColor) => boolean;
    replyToThread: (threadId: string, body: string, accepted?: () => void) => boolean;
    deleteThread: (threadId: string) => boolean;
    dismiss: () => void;
  }>,
) => void | (() => void);

export type CommentMentionedEvent = Readonly<{
  threadId: string;
  commentId: string;
  handles: readonly string[];
  body: string;
  author: CommentAuthor;
}>;

export type CommentsExtensionOptions = CommentActionOptions & Readonly<{
  /** Initial persisted threads re-anchored onto the document at mount time. */
  initialThreads?: readonly SerializedCommentThread[];
  /** Default author for new comments & replies. */
  currentUser?: CommentAuthor | (() => CommentAuthor);
  /** Overlap handling policy (matching `web-marker`). Default: `"allow"`. */
  overlappingHighlight?: OverlappingHighlightPolicy;
  /** Default highlight color. Default: `"yellow"`. */
  defaultColor?: HighlightColor;
  /** Whether resolved threads keep their highlight visible. Default: `false`. */
  showResolved?: boolean;
  /** Trim leading/trailing whitespace when creating highlights from selections. Default: `true`. */
  trimWhitespace?: boolean;
  /** Allow creating and managing highlights/comments while `editable: false`. Default: `true`. */
  allowInReadOnly?: boolean;
  /** Additional host veto for annotation commands and controls, even in an editable document. */
  canAnnotate?: () => boolean;
  /**
   * Optional mention candidates for `@` autocomplete inside the built-in
   * inline comment composer.
   */
  mentions?: MentionSource;
  /**
   * Built-in floating Google Docs–style selection action pill ("Comment" +
   * quick highlight swatches). Default: `true`. Pass `false` for pure headless
   * mode, or pass `renderSelectionAction` to supply custom UI.
   */
  selectionAction?: boolean | CommentSelectionActionOptions;
  /** Headless hook to render custom floating selection controls. */
  renderSelectionAction?: CommentSelectionActionRenderer;
  /** Portal target for floating overlays. Defaults to ShadowRoot or `document.body`. */
  portalRoot?: HTMLElement | ShadowRoot;
  /** Called whenever threads are added, updated, moved/re-anchored, or deleted. */
  onThreadsChange?: (threads: readonly CommentThread[]) => void;
  /** Called whenever the active/focused thread changes. */
  onActiveThreadChange?: (threadId: string | null, thread: CommentThread | null) => void;
  /** Called when a user clicks a highlight in the editor (ProseMirror or CodeMirror). */
  onHighlightClick?: (event: CommentHighlightClickEvent) => void;
  /** Called when pointer hover enters or leaves a highlight. */
  onHighlightHover?: (event: CommentHighlightHoverEvent) => void;
  /** Called whenever a highlight is removed (including overlap deletion or merge). */
  onHighlightDeleted?: (thread: CommentThread, reason: CommentHighlightDeleteReason) => void;
  /** Called whenever a new comment or reply mentions one or more `@handle`s. */
  onMentioned?: (event: CommentMentionedEvent) => void;
  /**
   * Optional host callback invoked when the user clicks "Comment" in the
   * floating selection pill. When provided, skips the built-in inline composer
   * so your host sidebar/dialog can take focus immediately.
   */
  onRequestCreateComment?: (selection: CommentSelectionSnapshot) => void;
}>;

export type CommentsStateSnapshot = Readonly<{
  threads: readonly CommentThread[];
  activeThreadId: string | null;
  hoveredThreadId: string | null;
  showResolved: boolean;
  selection: CommentSelectionSnapshot | null;
}>;

export type CommentsCommands = Readonly<{
  createThread(input?: CreateCommentThreadInput): boolean;
  addReply(threadId: string, input: AddCommentReplyInput): boolean;
  editComment(threadId: string, commentId: string, body: string): boolean;
  deleteComment(threadId: string, commentId: string): boolean;
  setThreadColor(threadId: string, color: HighlightColor): boolean;
  setThreadStatus(threadId: string, status: CommentThreadStatus): boolean;
  resolveThread(threadId: string): boolean;
  reopenThread(threadId: string): boolean;
  deleteThread(threadId: string): boolean;
  setActiveThread(threadId: string | null): boolean;
  setHoveredThread(threadId: string | null): boolean;
  scrollToThread(threadId: string): boolean;
  setShowResolved(show: boolean): boolean;
  setOverlappingPolicy(policy: OverlappingHighlightPolicy): boolean;
  loadThreads(threads: readonly SerializedCommentThread[]): boolean;
  /**
   * Internal / sync-layer command to replace live thread records directly
   * (e.g. from Yjs CRDT synchronization) without re-running overlap deletion.
   */
  replaceThreads(threads: readonly CommentThread[]): boolean;
  clearThreads(): boolean;
}>;

export type CommentsState = Readonly<{
  canAnnotate(): boolean;
  getThreads(filter?: Readonly<{ status?: CommentThreadStatus | "all"; includeOrphaned?: boolean }>): readonly CommentThread[];
  getThread(threadId: string): CommentThread | null;
  getThreadsAt(pos: number): readonly CommentThread[];
  getThreadsInRange(from: number, to: number): readonly CommentThread[];
  getActiveThreadId(): string | null;
  getActiveThread(): CommentThread | null;
  getHoveredThreadId(): string | null;
  getShowResolved(): boolean;
  getOverlappingPolicy(): OverlappingHighlightPolicy;
  getSelection(): CommentSelectionSnapshot | null;
  getSegments(): readonly HighlightSegment[];
  serializeThreads(): readonly SerializedCommentThread[];
  subscribe(listener: (snapshot: CommentsStateSnapshot) => void): () => void;
}>;
