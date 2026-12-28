import { createPanelMarkdown, type CommentMarkdownOptions } from "./markdown";
import type { MarkdownEditor } from "../editorApi";
import type { MarkdownEditorExtension } from "../extension-api";
import {
  attachMentionAutocomplete,
  type InputMentionAutocompleteHandle,
} from "../mentions/inputAutocomplete";
import type { MentionSource } from "../mentions/types";
import {
  focusWithoutScroll,
  scrollIntoNearestScrollableContainer,
} from "../overlayTheme";
import { sanitizeHighlightColor } from "./anchor";
import {
  bindCommentFormattingShortcuts,
  renderRichCommentBody,
  wrapTextareaSelection,
  type RichCommentMentionClickEvent,
} from "./richText";
import {
  HIGHLIGHT_COLOR_PRESETS,
  type CommentAuthor,
  type CommentMessage,
  type CommentSelectionSnapshot,
  type CommentThread,
  type CommentsCommands,
  type CommentsState,
  type HighlightColor,
  type HighlightColorPreset,
} from "./types";

export type CommentsPanelFilter = "open" | "resolved" | "all";

// Official Lucide `check`, `rotate-ccw`, and `x` paths (ISC license).
const CHECK_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
const REOPEN_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>`;
const CLOSE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;

/** User intent only. Identity, persistence and reconciliation belong to the host. */
export type CommentPanelMutation =
  | { type: "createThread"; selection: CommentSelectionSnapshot; color: HighlightColor; body: string }
  | { type: "reply"; threadId: string; body: string }
  | { type: "editMessage"; threadId: string; messageId: string; body: string }
  | { type: "deleteMessage"; threadId: string; messageId: string }
  | { type: "setStatus"; threadId: string; status: CommentThread["status"] }
  | { type: "setColor"; threadId: string; color: HighlightColor }
  | { type: "deleteThread"; threadId: string };

export type CommentsPanelOptions = Readonly<{
  editor: MarkdownEditor;
  comments: MarkdownEditorExtension<CommentsCommands, CommentsState, unknown>;
  container: HTMLElement;
  /** Current user identity (used for reply authorship and edit/delete permissions). */
  currentUser?: CommentAuthor | (() => CommentAuthor);
  /** Initial status filter tab. Default: `"open"`. */
  initialFilter?: CommentsPanelFilter;
  /** Heading label shown at the top of the panel. Default: `"Comments"`. */
  title?: string;
  /** Highlight colors available in the draft composer and card color menu. */
  colors?: readonly HighlightColorPreset[];
  /** Optional custom permission check for editing/deleting an existing message. */
  canEditMessage?: (message: CommentMessage, thread: CommentThread) => boolean;
  /** Defaults to canEditMessage. */
  canDeleteMessage?: (message: CommentMessage, thread: CommentThread) => boolean;
  canDeleteThread?: (thread: CommentThread) => boolean;
  canChangeThreadColor?: (thread: CommentThread) => boolean;
  /**
   * Controlled panel. Replaces local mutation commands. Apply accepted state with
   * loadThreads/replaceThreads. Return true to clear the submitted draft, false to keep it.
   */
  onMutation?: (action: CommentPanelMutation) => Promise<boolean>;
  onMutationError?: (error: unknown) => void;
  /** Optional `@mention` directory/search source for composer/reply autocomplete & pills. */
  mentions?: MentionSource;
  /** Render safe inline Markdown (`**bold**`, `*italic*`, `` `code` ``, links, `@mentions`). Default: `true`. */
  richBody?: boolean;
  /** Opt into full Markdown for new comments, replies, edits and their read-only bodies. */
  markdown?: CommentMarkdownOptions;
  /** Show compact formatting buttons (`B`, `I`, `<>`, `@`) in the draft composer. Default: `true`. */
  formattingToolbar?: boolean;
  /** Portal container for `@mention` autocomplete popups. Defaults to ShadowRoot or `document.body`. */
  portalRoot?: HTMLElement | ShadowRoot;
  /** Called when a user clicks a rendered `@mention` pill inside a comment body. */
  onMentionClick?: (event: RichCommentMentionClickEvent) => void;
}>;

export type CommentsPanelHandle = Readonly<{
  /** Open a Google Docs–style draft composer card at the top of the panel for a selection. */
  openComposer(selection: CommentSelectionSnapshot): void;
  /** Resolve the mounted visual composer containing a drop or paste target. */
  editorAt(target: Node): MarkdownEditor | null;
  /** Close any open draft composer card. */
  closeComposer(): void;
  /** Change the active status filter (`"open" | "resolved" | "all"`). */
  setFilter(filter: CommentsPanelFilter): void;
  /** Force a re-render (e.g. after updating host user identity). */
  refresh(): void;
  /** Tear down DOM and subscriptions. */
  destroy(): void;
}>;

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 45) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function pickAvatarContrastText(hexOrCss: string): string {
  const trimmed = hexOrCss.trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (!match) return "#ffffff";
  const hex = match[1]!;
  const r = hex.length === 3
    ? Number.parseInt(hex[0]! + hex[0]!, 16)
    : Number.parseInt(hex.slice(0, 2), 16);
  const g = hex.length === 3
    ? Number.parseInt(hex[1]! + hex[1]!, 16)
    : Number.parseInt(hex.slice(2, 4), 16);
  const b = hex.length === 3
    ? Number.parseInt(hex[2]! + hex[2]!, 16)
    : Number.parseInt(hex.slice(4, 6), 16);
  // Relative luminance (WCAG 2.x)
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.42 ? "#111827" : "#ffffff";
}

type FocusRestoreTarget =
  | { kind: "draft"; start: number | null; end: number | null }
  | { kind: "reply"; threadId: string; start: number | null; end: number | null }
  | { kind: "edit"; threadId: string; commentId: string; start: number | null; end: number | null };

/**
 * Mount a framework-agnostic Google Docs–style comments & highlights sidebar
 * connected bidirectionally to a Markora editor with `createCommentsExtension()`.
 */
export function createCommentsPanel(options: CommentsPanelOptions): CommentsPanelHandle {
  const { editor, comments, container } = options;
  const ownerDocument = container.ownerDocument;
  const api = editor.extensions.get(comments);
  const markdown = options.markdown && createPanelMarkdown(options, options.markdown);
  const colors: readonly HighlightColorPreset[] =
    options.colors && options.colors.length > 0 ? options.colors : HIGHLIGHT_COLOR_PRESETS;
  const titleText = options.title ?? "Comments";

  let destroyed = false;
  let filter: CommentsPanelFilter = options.initialFilter ?? "open";
  let draftSelection: CommentSelectionSnapshot | null = null;
  let draftColor: HighlightColor = colors[0] ?? "yellow";
  let draftBody = "";
  let shouldFocusDraft = false;
  let editingMessage: { threadId: string; commentId: string; draft: string } | null = null;
  let shouldFocusEdit = false;
  const replyDrafts = new Map<string, string>();
  let lastScrolledActiveId: string | null = null;
  const activeAutocompletes: InputMentionAutocompleteHandle[] = [];
  const richBodyEnabled = options.richBody !== false;
  const formattingToolbarEnabled = options.formattingToolbar !== false;

  const clearAutocompletes = () => {
    while (activeAutocompletes.length > 0) {
      activeAutocompletes.pop()?.destroy();
    }
  };

  const attachMentionsIfConfigured = (input: HTMLTextAreaElement | HTMLInputElement) => {
    if (!options.mentions) return;
    activeAutocompletes.push(
      attachMentionAutocomplete(input, {
        items: options.mentions,
        portalRoot: options.portalRoot,
      }),
    );
  };

  let lastRenderedThreads = api.state.getThreads({ status: "all", includeOrphaned: true });
  let lastRenderedActiveId = api.state.getActiveThreadId();
  let lastRenderedShowResolved = api.state.getShowResolved();
  let lastRenderedCanAnnotate = api.state.canAnnotate();

  const resolveUser = (): CommentAuthor => {
    if (typeof options.currentUser === "function") {
      return options.currentUser();
    }
    return options.currentUser ?? { name: "Anonymous" };
  };

  const canEditMsg = (msg: CommentMessage, thread: CommentThread): boolean => {
    if (options.canEditMessage) return options.canEditMessage(msg, thread);
    const me = resolveUser();
    if (me.id && msg.author.id) return me.id === msg.author.id;
    return me.name.trim().toLowerCase() === msg.author.name.trim().toLowerCase();
  };

  // Keep the guard across re-renders caused by incoming changes. An unrelated
  // thread remains interactive while a request is pending.
  const pending = new Set<string | null>();
  function busy(card: HTMLElement, id: string | null) {
    if (!pending.has(id)) return;
    card.inert = true;
    card.setAttribute("aria-busy", "true");
  }

  function mutate(action: CommentPanelMutation, local: () => boolean, accepted?: () => void) {
    if (destroyed || !api.state.canAnnotate()) return;
    if (!options.onMutation) {
      if (local()) accepted?.();
      return;
    }
    const key = action.type === "createThread" ? null : action.threadId;
    if (pending.has(key)) return;
    pending.add(key);
    render();
    const submit = options.onMutation;
    void (async () => {
      try {
        if (await submit(action) && !destroyed) accepted?.();
      } catch (error) {
        if (!destroyed) options.onMutationError?.(error);
      } finally {
        pending.delete(key);
        render();
      }
    })();
  }

  const root = ownerDocument.createElement("aside");
  root.className = "mdw-comments-panel";
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", titleText);

  const header = ownerDocument.createElement("div");
  header.className = "mdw-comments-panel__header";

  const titleEl = ownerDocument.createElement("h3");
  titleEl.className = "mdw-comments-panel__title";
  titleEl.textContent = titleText;

  const tabsEl = ownerDocument.createElement("div");
  tabsEl.className = "mdw-comments-panel__tabs";
  tabsEl.setAttribute("role", "tablist");

  header.append(titleEl, tabsEl);

  const bodyEl = ownerDocument.createElement("div");
  bodyEl.className = "mdw-comments-panel__body";

  root.append(header, bodyEl);
  container.replaceChildren(root);

  const captureFocusState = (): FocusRestoreTarget | null => {
    const rootNode = container.getRootNode() as Document | ShadowRoot;
    const active = rootNode.activeElement as HTMLElement | null;
    if (!active || !bodyEl.contains(active)) return null;
    const tag = active.tagName;
    if (tag !== "INPUT" && tag !== "TEXTAREA") return null;
    const field = active as HTMLInputElement | HTMLTextAreaElement;
    if (field.classList.contains("mdw-comment-card__draft-input")) {
      return { kind: "draft", start: field.selectionStart, end: field.selectionEnd };
    }
    if (field.classList.contains("mdw-comment-card__reply-input")) {
      const threadId = field.closest<HTMLElement>("[data-thread-id]")?.dataset.threadId;
      if (threadId) {
        return { kind: "reply", threadId, start: field.selectionStart, end: field.selectionEnd };
      }
    }
    if (field.classList.contains("mdw-comment-msg__edit-input") && editingMessage) {
      return {
        kind: "edit",
        threadId: editingMessage.threadId,
        commentId: editingMessage.commentId,
        start: field.selectionStart,
        end: field.selectionEnd,
      };
    }
    return null;
  };

  const findCardByThreadId = (threadId: string): HTMLElement | null => {
    for (const child of Array.from(bodyEl.children)) {
      if (child instanceof HTMLElement && child.dataset.threadId === threadId) {
        return child;
      }
    }
    return null;
  };

  const renderTabs = (allThreads: readonly CommentThread[]) => {
    const openCount = allThreads.filter((t) => t.status === "open").length;
    const resolvedCount = allThreads.filter((t) => t.status === "resolved").length;
    const defs: Array<{ key: CommentsPanelFilter; label: string; count: number }> = [
      { key: "open", label: "Open", count: openCount },
      { key: "resolved", label: "Resolved", count: resolvedCount },
      { key: "all", label: "All", count: allThreads.length },
    ];

    tabsEl.replaceChildren();
    for (const tab of defs) {
      const btn = ownerDocument.createElement("button");
      btn.type = "button";
      btn.className = "mdw-comments-panel__tab";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(filter === tab.key));
      btn.dataset.active = filter === tab.key ? "true" : "false";
      btn.textContent = `${tab.label} (${tab.count})`;
      btn.addEventListener("click", () => {
        filter = tab.key;
        api.commands.setShowResolved(filter !== "open");
        render();
      });
      tabsEl.append(btn);
    }
  };

  const renderDraftCard = () => {
    if (!draftSelection || !api.state.canAnnotate()) return null;
    const selection = draftSelection;
    const card = ownerDocument.createElement("form");
    card.className = "mdw-comment-card mdw-comment-card--draft";
    card.dataset.mdwHighlightColor = HIGHLIGHT_COLOR_PRESETS.includes(draftColor as HighlightColorPreset)
      ? draftColor
      : "custom";

    const quote = ownerDocument.createElement("div");
    quote.className = "mdw-comment-card__quote";
    const text = selection.text.replace(/\s+/g, " ").trim();
    quote.textContent = text.length > 120 ? `${text.slice(0, 120)}…` : text;

    const textarea = markdown ? null : ownerDocument.createElement("textarea");
    if (textarea) {
      textarea.className = "mdw-comment-card__textarea mdw-comment-card__draft-input";
      textarea.rows = 3;
      textarea.placeholder = options.mentions
        ? "Add a comment… (**bold**, `code`, @mention)"
        : "Add a comment… (**bold**, `code`)";
      textarea.value = draftBody;
      textarea.setAttribute("aria-label", "New comment");
      bindCommentFormattingShortcuts(textarea);
      attachMentionsIfConfigured(textarea);
    }

    let formatBar: HTMLDivElement | null = null;
    if (textarea && formattingToolbarEnabled) {
      formatBar = ownerDocument.createElement("div");
      formatBar.className = "mdw-comment-format-bar";
      formatBar.setAttribute("role", "toolbar");
      formatBar.setAttribute("aria-label", "Comment formatting");

      const addFmtBtn = (label: string, title: string, onClick: () => void, extraClass = "") => {
        const b = ownerDocument.createElement("button");
        b.type = "button";
        b.className = `mdw-comment-format-btn${extraClass ? ` ${extraClass}` : ""}`;
        b.textContent = label;
        b.title = title;
        b.setAttribute("aria-label", title);
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", (e) => {
          e.preventDefault();
          onClick();
        });
        formatBar!.append(b);
      };

      addFmtBtn("B", "Bold (Ctrl+B)", () => wrapTextareaSelection(textarea, "**", "**", "bold"), "mdw-comment-format-btn--bold");
      addFmtBtn("I", "Italic (Ctrl+I)", () => wrapTextareaSelection(textarea, "*", "*", "italic"), "mdw-comment-format-btn--italic");
      addFmtBtn("</>", "Inline code (Ctrl+E)", () => wrapTextareaSelection(textarea, "`", "`", "code"), "mdw-comment-format-btn--code");
      if (options.mentions) {
        addFmtBtn("@", "Mention someone", () => {
          const pos = textarea.selectionEnd ?? textarea.value.length;
          const before = textarea.value.slice(0, pos);
          const prefix = before.length > 0 && !/\s$/.test(before) ? " @" : "@";
          textarea.value = `${before}${prefix}${textarea.value.slice(pos)}`;
          const next = pos + prefix.length;
          focusWithoutScroll(textarea);
          textarea.setSelectionRange(next, next);
          textarea.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
    }

    const footer = ownerDocument.createElement("div");
    footer.className = "mdw-comment-card__composer-footer";

    const colorRow = ownerDocument.createElement("div");
    colorRow.className = "mdw-comment-composer__colors";
    for (const color of colors) {
      const dot = ownerDocument.createElement("button");
      dot.type = "button";
      dot.className = "mdw-comment-popover__swatch";
      dot.dataset.mdwHighlightColor = color;
      dot.dataset.selected = color === draftColor ? "true" : "false";
      dot.setAttribute("aria-label", `Highlight ${color}`);
      dot.addEventListener("click", () => {
        draftColor = color;
        card.dataset.mdwHighlightColor = color;
        for (const el of colorRow.querySelectorAll<HTMLButtonElement>("button")) {
          el.dataset.selected = el.dataset.mdwHighlightColor === color ? "true" : "false";
        }
      });
      colorRow.append(dot);
    }

    const actions = ownerDocument.createElement("div");
    actions.className = "mdw-comment-composer__actions";

    const cancelBtn = ownerDocument.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "mdw-comment-btn mdw-comment-btn--ghost";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => {
      draftSelection = null;
      draftBody = "";
      shouldFocusDraft = false;
      render();
    });

    const submitBtn = ownerDocument.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "mdw-comment-btn mdw-comment-btn--primary";
    submitBtn.textContent = "Comment";
    submitBtn.disabled = draftBody.trim().length === 0;

    const field = markdown?.field({
      key: "draft", label: "New comment", placeholder: "Add a comment…", value: draftBody,
      submit: submitBtn, change(value) { draftBody = value; },
    });
    textarea?.addEventListener("input", () => {
      draftBody = textarea.value;
      submitBtn.disabled = draftBody.trim().length === 0;
    });

    const submit = () => {
      const clean = field?.read() ?? textarea!.value.trim();
      if (!clean.trim() || submitBtn.disabled) return;
      mutate({ type: "createThread", selection, body: clean, color: draftColor }, () =>
        api.commands.createThread({
          from: selection.from, to: selection.to, body: clean, author: resolveUser(),
          color: draftColor, activate: true,
        }), () => {
          draftSelection = null;
          draftBody = "";
          shouldFocusDraft = false;
          if (filter === "resolved") filter = "open";
          render();
        });
    };

    textarea?.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        submit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        draftSelection = null;
        draftBody = "";
        shouldFocusDraft = false;
        render();
      }
    });

    card.addEventListener("submit", (event) => {
      event.preventDefault();
      submit();
    });

    actions.append(cancelBtn, submitBtn);
    footer.append(colorRow, actions);
    const input = field?.shell ?? textarea!;
    card.append(quote, input);
    if (formatBar) card.append(formatBar);
    card.append(footer);

    if (shouldFocusDraft) {
      shouldFocusDraft = false;
      queueMicrotask(() => {
        if (!destroyed && input.isConnected) {
          scrollIntoNearestScrollableContainer(card, 10);
          const rect = card.getBoundingClientRect();
          const vh = ownerDocument.defaultView?.innerHeight ?? 768;
          if (rect.top < 0 || rect.bottom > vh) {
            card.scrollIntoView?.({ block: "nearest" });
          }
          if (field) field.focus();
          else focusWithoutScroll(input);
        }
      });
    }

    busy(card, null);
    return card;
  };

  const renderThreadCard = (
    thread: CommentThread,
    activeThreadId: string | null,
    allowMutations: boolean,
  ): HTMLElement => {
    const isActive = thread.id === activeThreadId;
    const card = ownerDocument.createElement("article");
    card.className = "mdw-comment-card";
    card.dataset.threadId = thread.id;
    card.dataset.active = isActive ? "true" : "false";
    card.dataset.status = thread.status;
    card.dataset.orphaned = thread.orphaned ? "true" : "false";

    const safeColor = sanitizeHighlightColor(thread.color, "yellow");
    if (HIGHLIGHT_COLOR_PRESETS.includes(safeColor as HighlightColorPreset)) {
      card.dataset.mdwHighlightColor = safeColor;
    } else {
      card.dataset.mdwHighlightColor = "custom";
      card.style.setProperty("--mdw-highlight-custom", safeColor);
    }

    card.addEventListener("mouseenter", () => {
      if (!thread.orphaned) {
        api.commands.setHoveredThread(thread.id);
      }
    });
    card.addEventListener("mouseleave", () => {
      if (api.state.getHoveredThreadId() === thread.id) {
        api.commands.setHoveredThread(null);
      }
    });

    const activateCard = () => {
      api.commands.setActiveThread(thread.id);
      if (!thread.orphaned) {
        api.commands.scrollToThread(thread.id);
      }
    };

    card.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("button, a, textarea, input, form, video")) return;
      activateCard();
    });

    // Header row: keyboard-accessible quote button + action controls
    const topRow = ownerDocument.createElement("div");
    topRow.className = "mdw-comment-card__top";

    const quoteBtn = ownerDocument.createElement("button");
    quoteBtn.type = "button";
    quoteBtn.className = "mdw-comment-card__quote mdw-comment-card__quote-btn";
    const snippet = thread.quote.text.replace(/\s+/g, " ").trim();
    quoteBtn.textContent = snippet.length > 96 ? `${snippet.slice(0, 96)}…` : snippet;
    quoteBtn.title = thread.orphaned ? "Select thread" : "Jump to highlight in document";
    quoteBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      activateCard();
    });

    topRow.append(quoteBtn);

    if (allowMutations) {
      const topActions = ownerDocument.createElement("div");
      topActions.className = "mdw-comment-card__top-actions";

      const statusBtn = ownerDocument.createElement("button");
      statusBtn.type = "button";
      statusBtn.className = "mdw-comment-card__icon-btn";
      statusBtn.title = thread.status === "open" ? "Resolve thread" : "Reopen thread";
      statusBtn.setAttribute("aria-label", statusBtn.title);
      statusBtn.innerHTML = thread.status === "open" ? CHECK_ICON_SVG : REOPEN_ICON_SVG;
      statusBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        const status = thread.status === "open" ? "resolved" : "open";
        mutate({ type: "setStatus", threadId: thread.id, status }, () =>
          api.commands.setThreadStatus(thread.id, status));
      });

      const deleteBtn = ownerDocument.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "mdw-comment-card__icon-btn mdw-comment-card__icon-btn--danger";
      deleteBtn.title = "Delete highlight and thread";
      deleteBtn.setAttribute("aria-label", "Delete thread");
      deleteBtn.innerHTML = CLOSE_ICON_SVG;
      deleteBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        mutate({ type: "deleteThread", threadId: thread.id }, () => api.commands.deleteThread(thread.id));
      });

      topActions.append(statusBtn);
      if (options.canDeleteThread?.(thread) ?? true) topActions.append(deleteBtn);
      topRow.append(topActions);
    }

    card.append(topRow);

    if (thread.orphaned || thread.status === "resolved") {
      const badges = ownerDocument.createElement("div");
      badges.className = "mdw-comment-card__badges";
      if (thread.status === "resolved") {
        const resolvedBadge = ownerDocument.createElement("span");
        resolvedBadge.className = "mdw-comment-card__badge mdw-comment-card__badge--resolved";
        resolvedBadge.textContent = "Resolved";
        badges.append(resolvedBadge);
      }
      if (thread.orphaned) {
        const orphanBadge = ownerDocument.createElement("span");
        orphanBadge.className = "mdw-comment-card__badge mdw-comment-card__badge--orphaned";
        orphanBadge.textContent = "Anchored text removed";
        badges.append(orphanBadge);
      }
      card.append(badges);
    }

    // Messages list (or standalone highlight note)
    if (thread.comments.length === 0) {
      const emptyNote = ownerDocument.createElement("div");
      emptyNote.className = "mdw-comment-card__highlight-only";
      emptyNote.textContent = "Highlight";
      card.append(emptyNote);
    } else {
      const list = ownerDocument.createElement("div");
      list.className = "mdw-comment-card__messages";

      for (const msg of thread.comments) {
        const row = ownerDocument.createElement("div");
        row.className = "mdw-comment-msg";

        const meta = ownerDocument.createElement("div");
        meta.className = "mdw-comment-msg__meta";

        const avatar = ownerDocument.createElement("span");
        avatar.className = "mdw-comment-msg__avatar";
        avatar.textContent = getInitials(msg.author.name);
        if (msg.author.color) {
          const safeAuthorColor = sanitizeHighlightColor(msg.author.color, "");
          if (safeAuthorColor) {
            avatar.style.backgroundColor = safeAuthorColor;
            avatar.style.color = pickAvatarContrastText(safeAuthorColor);
          }
        }

        const authorName = ownerDocument.createElement("span");
        authorName.className = "mdw-comment-msg__author";
        authorName.textContent = msg.author.name;

        const time = ownerDocument.createElement("span");
        time.className = "mdw-comment-msg__time";
        time.textContent = msg.updatedAt
          ? `${formatRelativeTime(msg.createdAt)} (edited)`
          : formatRelativeTime(msg.createdAt);

        meta.append(avatar, authorName, time);

        const open = allowMutations && thread.status === "open";
        const canEdit = open && canEditMsg(msg, thread);
        const canDelete = open && (options.canDeleteMessage?.(msg, thread) ?? canEdit);
        if (canEdit || canDelete) {
          const msgActions = ownerDocument.createElement("span");
          msgActions.className = "mdw-comment-msg__actions";

          const editBtn = ownerDocument.createElement("button");
          editBtn.type = "button";
          editBtn.className = "mdw-comment-msg__action";
          editBtn.textContent = "Edit";
          editBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            editingMessage = { threadId: thread.id, commentId: msg.id, draft: msg.body };
            shouldFocusEdit = true;
            render();
          });

          const removeBtn = ownerDocument.createElement("button");
          removeBtn.type = "button";
          removeBtn.className = "mdw-comment-msg__action";
          removeBtn.textContent = "Delete";
          removeBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            mutate({ type: "deleteMessage", threadId: thread.id, messageId: msg.id }, () =>
              api.commands.deleteComment(thread.id, msg.id));
          });

          if (canEdit) msgActions.append(editBtn);
          if (canDelete) msgActions.append(removeBtn);
          meta.append(msgActions);
        }

        row.append(meta);

        if (
          canEdit
          && editingMessage
          && editingMessage.threadId === thread.id
          && editingMessage.commentId === msg.id
        ) {
          const editForm = ownerDocument.createElement("form");
          editForm.className = "mdw-comment-msg__edit-form";
          const input = markdown ? null : ownerDocument.createElement("textarea");
          if (input) {
            input.className = "mdw-comment-card__textarea mdw-comment-msg__edit-input";
            input.rows = 2;
            input.value = editingMessage.draft;
            input.setAttribute("aria-label", "Edit comment");
            bindCommentFormattingShortcuts(input);
            attachMentionsIfConfigured(input);
            input.addEventListener("input", () => {
              if (editingMessage) editingMessage.draft = input.value;
            });
          }

          const editBtns = ownerDocument.createElement("div");
          editBtns.className = "mdw-comment-composer__actions";
          const cancelEdit = ownerDocument.createElement("button");
          cancelEdit.type = "button";
          cancelEdit.className = "mdw-comment-btn mdw-comment-btn--ghost";
          cancelEdit.textContent = "Cancel";
          cancelEdit.addEventListener("click", () => {
            editingMessage = null;
            shouldFocusEdit = false;
            render();
          });

          const saveEdit = ownerDocument.createElement("button");
          saveEdit.type = "submit";
          saveEdit.className = "mdw-comment-btn mdw-comment-btn--primary";
          saveEdit.textContent = "Save";

          const field = markdown?.field({
            key: JSON.stringify(["edit", thread.id, msg.id]),
            label: "Edit comment", placeholder: "Edit comment…", value: editingMessage.draft,
            submit: saveEdit, change(value) { if (editingMessage) editingMessage.draft = value; },
          });
          editForm.addEventListener("submit", (event) => {
            event.preventDefault();
            const next = field?.read() ?? input!.value.trim();
            if (!next.trim() || saveEdit.disabled) return;
            const close = () => {
              if (editingMessage?.commentId !== msg.id || editingMessage.threadId !== thread.id) return;
              editingMessage = null;
              shouldFocusEdit = false;
              render();
            };
            if (next === msg.body) return close();
            mutate({ type: "editMessage", threadId: thread.id, messageId: msg.id, body: next }, () =>
              api.commands.editComment(thread.id, msg.id, next), close);
          });

          input?.addEventListener("keydown", (event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              editForm.requestSubmit?.();
            } else if (event.key === "Escape") {
              event.preventDefault();
              editingMessage = null;
              shouldFocusEdit = false;
              render();
            }
          });

          editBtns.append(cancelEdit, saveEdit);
          editForm.append(field?.shell ?? input!, editBtns);
          row.append(editForm);

          if (shouldFocusEdit) {
            shouldFocusEdit = false;
            queueMicrotask(() => {
              if (!destroyed && field?.shell.isConnected) field.focus();
              else if (!destroyed && input?.isConnected) {
                focusWithoutScroll(input);
                input.setSelectionRange(input.value.length, input.value.length);
              }
            });
          }
        } else {
          const textEl = ownerDocument.createElement("div");
          textEl.className = "mdw-comment-msg__body";
          if (markdown) {
            markdown.renderMessage(JSON.stringify(["body", thread.id, msg.id]), msg.body, textEl);
          } else if (richBodyEnabled) {
            textEl.append(
              renderRichCommentBody(ownerDocument, msg.body, {
                mentions: options.mentions,
                onMentionClick: options.onMentionClick,
              }),
            );
          } else {
            textEl.textContent = msg.body;
          }
          row.append(textEl);
        }

        list.append(row);
      }

      card.append(list);
    }

    // Active card gets color picker & reply composer when annotation is permitted
    if (allowMutations && isActive && thread.status === "open") {
      const replyForm = ownerDocument.createElement("form");
      replyForm.className = "mdw-comment-card__reply";

      const placeholder = thread.comments.length === 0
        ? "Add a comment…"
        : options.mentions ? "Reply… (type @ to mention)" : "Reply…";
      const value = replyDrafts.get(thread.id) ?? "";
      const sendBtn = ownerDocument.createElement("button");
      sendBtn.type = "submit";
      sendBtn.className = "mdw-comment-btn mdw-comment-btn--primary mdw-comment-btn--sm";
      sendBtn.textContent = thread.comments.length === 0 ? "Comment" : "Reply";
      sendBtn.disabled = value.trim().length === 0;

      const key = JSON.stringify(["reply", thread.id]);
      const field = markdown?.field({
        key, label: "Reply", placeholder, value, submit: sendBtn,
        change(text) { replyDrafts.set(thread.id, text); },
      });
      if (field) {
        replyForm.append(field.shell);
      } else {
        const input = ownerDocument.createElement("input");
        input.type = "text";
        input.className = "mdw-comment-card__reply-input";
        input.placeholder = placeholder;
        input.value = value;
        input.setAttribute("aria-label", placeholder);
        attachMentionsIfConfigured(input);
        input.addEventListener("input", () => {
          replyDrafts.set(thread.id, input.value);
          sendBtn.disabled = input.value.trim().length === 0;
        });
        replyForm.append(input);
      }

      replyForm.addEventListener("submit", (event) => {
        event.preventDefault();
        const body = field?.read() ?? replyDrafts.get(thread.id)?.trim() ?? "";
        if (!body.trim() || sendBtn.disabled) return;
        mutate({ type: "reply", threadId: thread.id, body }, () =>
          api.commands.addReply(thread.id, { body, author: resolveUser() }), () => {
            replyDrafts.delete(thread.id);
            markdown?.discard(key);
            render();
          });
      });
      replyForm.append(sendBtn);
      card.append(replyForm);
    }

    if (allowMutations && isActive && thread.status === "open" && (options.canChangeThreadColor?.(thread) ?? true)) {
      const colorBar = ownerDocument.createElement("div");
      colorBar.className = "mdw-comment-card__color-bar";
      for (const color of colors) {
        const dot = ownerDocument.createElement("button");
        dot.type = "button";
        dot.className = "mdw-comment-popover__swatch mdw-comment-popover__swatch--sm";
        dot.dataset.mdwHighlightColor = color;
        dot.dataset.selected = thread.color === color ? "true" : "false";
        dot.setAttribute("aria-label", `Change highlight color to ${color}`);
        dot.addEventListener("click", (event) => {
          event.stopPropagation();
          mutate({ type: "setColor", threadId: thread.id, color }, () =>
            api.commands.setThreadColor(thread.id, color));
        });
        colorBar.append(dot);
      }
      card.append(colorBar);
    }

    busy(card, thread.id);
    return card;
  };

  const render = () => {
    if (destroyed || editor.isDestroyed) return;
    const allThreads = api.state.getThreads({ status: "all", includeOrphaned: true });
    const activeThreadId = api.state.getActiveThreadId();
    const allowMutations = api.state.canAnnotate();

    lastRenderedThreads = allThreads;
    lastRenderedActiveId = activeThreadId;
    lastRenderedShowResolved = api.state.getShowResolved();
    lastRenderedCanAnnotate = allowMutations;

    // Prune stale draft/edit entries for deleted threads or messages.
    const existingIds = new Set(allThreads.map((t) => t.id));
    for (const id of [...replyDrafts.keys()]) {
      if (!existingIds.has(id)) replyDrafts.delete(id);
    }
    if (editingMessage) {
      const target = allThreads.find((t) => t.id === editingMessage!.threadId);
      if (!target || !target.comments.some((m) => m.id === editingMessage!.commentId)) {
        editingMessage = null;
      }
    }

    markdown?.begin();
    const focusToRestore = markdown ? null : captureFocusState();
    clearAutocompletes();
    renderTabs(allThreads);

    const filtered = allThreads.filter((thread) => {
      if (filter === "open") return thread.status === "open";
      if (filter === "resolved") return thread.status === "resolved";
      return true;
    });

    bodyEl.replaceChildren();

    const draftCard = renderDraftCard();
    if (draftCard) {
      bodyEl.append(draftCard);
    }

    if (filtered.length === 0 && !draftCard) {
      const empty = ownerDocument.createElement("div");
      empty.className = "mdw-comments-panel__empty";
      empty.textContent = filter === "resolved"
        ? "No resolved threads yet."
        : allowMutations
          ? "Select any text in the document to highlight or add a comment."
          : "No comments on this document yet.";
      bodyEl.append(empty);
      markdown?.finish();
      return;
    }

    for (const thread of filtered) {
      bodyEl.append(renderThreadCard(thread, activeThreadId, allowMutations));
    }

    markdown?.finish();
    if (focusToRestore) {
      let targetInput: HTMLInputElement | HTMLTextAreaElement | null = null;
      if (focusToRestore.kind === "draft") {
        targetInput = bodyEl.querySelector<HTMLTextAreaElement>(".mdw-comment-card__draft-input");
      } else if (focusToRestore.kind === "reply") {
        const card = findCardByThreadId(focusToRestore.threadId);
        targetInput = card?.querySelector<HTMLInputElement>(".mdw-comment-card__reply-input") ?? null;
      } else if (focusToRestore.kind === "edit") {
        const card = findCardByThreadId(focusToRestore.threadId);
        targetInput = card?.querySelector<HTMLTextAreaElement>(".mdw-comment-msg__edit-input") ?? null;
      }
      if (targetInput && targetInput.isConnected) {
        focusWithoutScroll(targetInput);
        if (focusToRestore.start !== null && focusToRestore.end !== null) {
          targetInput.setSelectionRange(focusToRestore.start, focusToRestore.end);
        }
      }
    } else if (activeThreadId && activeThreadId !== lastScrolledActiveId) {
      lastScrolledActiveId = activeThreadId;
      const card = findCardByThreadId(activeThreadId);
      if (card) {
        scrollIntoNearestScrollableContainer(card, 10);
      }
    } else if (!activeThreadId) {
      lastScrolledActiveId = null;
    }
  };

  // Only re-render when panel-relevant state changes (skip hover/selection ticks
  // so hovering highlights never tears down edit/reply inputs or kills IME!).
  const unsubscribe = api.state.subscribe((snapshot) => {
    if (destroyed || editor.isDestroyed) return;
    const canNowAnnotate = api.state.canAnnotate();
    if (
      snapshot.threads === lastRenderedThreads
      && snapshot.activeThreadId === lastRenderedActiveId
      && snapshot.showResolved === lastRenderedShowResolved
      && canNowAnnotate === lastRenderedCanAnnotate
    ) {
      return;
    }
    render();
  });

  render();

  return Object.freeze({
    editorAt(target: Node) {
      return markdown?.editorAt(target) ?? null;
    },
    openComposer(selection: CommentSelectionSnapshot) {
      if (destroyed || pending.has(null) || !api.state.canAnnotate()) return;
      markdown?.discard("draft");
      draftSelection = selection;
      draftBody = "";
      shouldFocusDraft = true;
      render();
    },
    closeComposer() {
      if (destroyed || pending.has(null) || !draftSelection) return;
      draftSelection = null;
      draftBody = "";
      shouldFocusDraft = false;
      render();
    },
    setFilter(next: CommentsPanelFilter) {
      if (destroyed) return;
      filter = next;
      api.commands.setShowResolved(filter !== "open");
      render();
    },
    refresh() {
      render();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearAutocompletes();
      unsubscribe();
      markdown?.destroy();
      replyDrafts.clear();
      root.remove();
    },
  });
}
