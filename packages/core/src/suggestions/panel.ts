import type { MarkdownEditor } from "../editorApi";
import type { MarkdownEditorExtension } from "../extension-api";
import {
  sanitizeSuggestionColor,
  type SuggestionRecord,
  type SuggestionsCommands,
  type SuggestionsState,
} from "./types";

export type SuggestionsPanelOptions = Readonly<{
  editor: MarkdownEditor;
  suggestions: MarkdownEditorExtension<SuggestionsCommands, SuggestionsState, unknown>;
  container: HTMLElement;
  /** Heading label shown at the top of the panel. Default: `"Suggestions"`. */
  title?: string;
}>;

export type SuggestionsPanelHandle = Readonly<{
  refresh(): void;
  destroy(): void;
}>;

// Official Lucide `check` and `x` paths (ISC license).
const SUGGESTION_CHECK_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
const SUGGESTION_CLOSE_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;

function formatRelativeTime(timestamp: number): string {
  if (!timestamp || !Number.isFinite(timestamp)) return "";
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

function pickContrastText(color: string): string {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return "#ffffff";
  const hex = match[1]!;
  const r = hex.length === 3 ? Number.parseInt(hex[0]! + hex[0]!, 16) : Number.parseInt(hex.slice(0, 2), 16);
  const g = hex.length === 3 ? Number.parseInt(hex[1]! + hex[1]!, 16) : Number.parseInt(hex.slice(2, 4), 16);
  const b = hex.length === 3 ? Number.parseInt(hex[2]! + hex[2]!, 16) : Number.parseInt(hex.slice(4, 6), 16);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b) > 0.42
    ? "#111827"
    : "#ffffff";
}

/**
 * Mount an optional Google Docs–style Suggestions review panel connected
 * bidirectionally to a Markora editor with `createSuggestionsExtension()`.
 */
export function createSuggestionsPanel(options: SuggestionsPanelOptions): SuggestionsPanelHandle {
  const { editor, suggestions, container } = options;
  const ownerDoc = container.ownerDocument;
  const api = editor.extensions.get(suggestions);
  const titleText = options.title ?? "Suggestions";

  let destroyed = false;
  let lastRenderedMode = api.state.getMode();
  let lastRenderedList = api.state.getSuggestions();
  let lastRenderedActiveId = api.state.getActiveSuggestionId();
  let lastRenderedEditable = !editor.isDestroyed && editor.view.editable;

  const root = ownerDoc.createElement("aside");
  root.className = "mdw-suggestions-panel";
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", titleText);

  const header = ownerDoc.createElement("div");
  header.className = "mdw-suggestions-panel__header";

  const titleRow = ownerDoc.createElement("div");
  titleRow.className = "mdw-suggestions-panel__title-row";

  const titleEl = ownerDoc.createElement("h3");
  titleEl.className = "mdw-suggestions-panel__title";
  titleEl.textContent = titleText;

  const countEl = ownerDoc.createElement("span");
  countEl.className = "mdw-suggestions-panel__count";

  titleRow.append(titleEl, countEl);

  const bulkActions = ownerDoc.createElement("div");
  bulkActions.className = "mdw-suggestions-panel__bulk";

  header.append(titleRow, bulkActions);

  const bodyEl = ownerDoc.createElement("div");
  bodyEl.className = "mdw-suggestions-panel__body";

  root.append(header, bodyEl);
  container.replaceChildren(root);

  const renderCard = (item: SuggestionRecord, isActive: boolean, editable: boolean): HTMLElement => {
    const card = ownerDoc.createElement("article");
    card.className = "mdw-suggestion-card";
    card.dataset.suggestionId = item.id;
    card.dataset.active = isActive ? "true" : "false";
    card.dataset.kind = item.kind;

    card.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("button")) return;
      api.commands.scrollToSuggestion(item.id);
    });
    card.addEventListener("mouseenter", () => {
      api.commands.setHoveredSuggestion(item.id);
    });
    card.addEventListener("mouseleave", () => {
      if (api.state.getHoveredSuggestionId() === item.id) {
        api.commands.setHoveredSuggestion(null);
      }
    });

    const cardHeader = ownerDoc.createElement("div");
    cardHeader.className = "mdw-suggestion-card__header";

    const authorWrap = ownerDoc.createElement("div");
    authorWrap.className = "mdw-suggestion-card__author-wrap";

    const avatar = ownerDoc.createElement("span");
    avatar.className = "mdw-suggestion-card__avatar";
    const bg = sanitizeSuggestionColor(item.author.color) ?? "#16a34a";
    avatar.style.background = bg;
    avatar.style.color = pickContrastText(bg);
    avatar.textContent = getInitials(item.author.name);

    const meta = ownerDoc.createElement("div");
    meta.className = "mdw-suggestion-card__meta";

    const authorName = ownerDoc.createElement("span");
    authorName.className = "mdw-suggestion-card__author";
    authorName.textContent = item.author.name;

    const actionLabel = ownerDoc.createElement("span");
    actionLabel.className = "mdw-suggestion-card__action-label";
    const time = formatRelativeTime(item.createdAt);
    const verb = item.kind === "replace" ? "Replace" : item.kind === "insert" ? "Add" : "Delete";
    actionLabel.textContent = time ? `${verb} · ${time}` : verb;

    meta.append(authorName, actionLabel);
    authorWrap.append(avatar, meta);
    cardHeader.append(authorWrap);

    if (editable) {
      const actions = ownerDoc.createElement("div");
      actions.className = "mdw-suggestion-card__actions";

      const acceptBtn = ownerDoc.createElement("button");
      acceptBtn.type = "button";
      acceptBtn.className = "mdw-suggestion-icon-btn mdw-suggestion-icon-btn--accept";
      acceptBtn.dataset.mdwSuggestionAction = "accept";
      acceptBtn.title = "Accept suggestion";
      acceptBtn.setAttribute("aria-label", "Accept suggestion");
      acceptBtn.innerHTML = SUGGESTION_CHECK_SVG;
      acceptBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        api.commands.acceptSuggestion(item.id);
      });

      const rejectBtn = ownerDoc.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "mdw-suggestion-icon-btn mdw-suggestion-icon-btn--reject";
      rejectBtn.dataset.mdwSuggestionAction = "reject";
      rejectBtn.title = "Reject suggestion";
      rejectBtn.setAttribute("aria-label", "Reject suggestion");
      rejectBtn.innerHTML = SUGGESTION_CLOSE_SVG;
      rejectBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        api.commands.rejectSuggestion(item.id);
      });

      actions.append(acceptBtn, rejectBtn);
      cardHeader.append(actions);
    }

    card.append(cardHeader);

    const diff = ownerDoc.createElement("div");
    diff.className = "mdw-suggestion-card__diff";

    if (item.deletedText) {
      const del = ownerDoc.createElement("span");
      del.className = "mdw-suggestion-card__chip mdw-suggestion-card__chip--delete";
      del.textContent = item.deletedText;
      diff.append(del);
    }
    if (item.insertedText) {
      const ins = ownerDoc.createElement("span");
      ins.className = "mdw-suggestion-card__chip mdw-suggestion-card__chip--insert";
      ins.textContent = item.insertedText;
      diff.append(ins);
    }

    card.append(diff);
    return card;
  };

  const render = () => {
    if (destroyed || editor.isDestroyed) return;
    const list = api.state.getSuggestions();
    const activeId = api.state.getActiveSuggestionId();
    const editable = !editor.view.isDestroyed && editor.view.editable;

    lastRenderedMode = api.state.getMode();
    lastRenderedList = list;
    lastRenderedActiveId = activeId;
    lastRenderedEditable = editable;

    countEl.textContent = String(list.length);
    bulkActions.replaceChildren();

    if (editable && list.length > 0) {
      const acceptAllBtn = ownerDoc.createElement("button");
      acceptAllBtn.type = "button";
      acceptAllBtn.className = "mdw-suggestion-btn mdw-suggestion-btn--accept";
      acceptAllBtn.dataset.mdwSuggestionAction = "accept-all";
      acceptAllBtn.textContent = "Accept all";
      acceptAllBtn.addEventListener("click", () => {
        api.commands.acceptAll();
      });

      const rejectAllBtn = ownerDoc.createElement("button");
      rejectAllBtn.type = "button";
      rejectAllBtn.className = "mdw-suggestion-btn mdw-suggestion-btn--reject";
      rejectAllBtn.dataset.mdwSuggestionAction = "reject-all";
      rejectAllBtn.textContent = "Reject all";
      rejectAllBtn.addEventListener("click", () => {
        api.commands.rejectAll();
      });

      bulkActions.append(acceptAllBtn, rejectAllBtn);
    }

    bodyEl.replaceChildren();
    if (list.length === 0) {
      const empty = ownerDoc.createElement("div");
      empty.className = "mdw-suggestions-panel__empty";
      empty.textContent = api.state.isSuggesting()
        ? "Type or delete anywhere in the document to propose tracked edits."
        : "No pending suggestions. Switch to Suggesting mode to propose edits.";
      bodyEl.append(empty);
      return;
    }

    for (const item of list) {
      bodyEl.append(renderCard(item, item.id === activeId, editable));
    }
  };

  const unsubscribe = api.state.subscribe((snapshot) => {
    if (destroyed || editor.isDestroyed) return;
    const editable = !editor.view.isDestroyed && editor.view.editable;
    if (
      snapshot.mode === lastRenderedMode
      && snapshot.suggestions === lastRenderedList
      && snapshot.activeSuggestionId === lastRenderedActiveId
      && editable === lastRenderedEditable
    ) {
      return;
    }
    render();
  });

  const unsubscribeEditor = editor.subscribe("state", () => {
    if (destroyed || editor.isDestroyed) return;
    const editable = !editor.view.isDestroyed && editor.view.editable;
    if (editable !== lastRenderedEditable) {
      render();
    }
  });

  render();

  return Object.freeze({
    refresh() {
      render();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribe();
      unsubscribeEditor();
      root.remove();
    },
  });
}
