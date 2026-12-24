import {
  getOverlayPortalRoot,
  isEventInside,
  positionAnchoredPopover,
  syncOverlayTheme,
} from "../overlayTheme";
import type { SuggestionPopoverRect, SuggestionRecord, SuggestionsPopoverRenderer } from "./types";

function summarizeSuggestion(s: SuggestionRecord): string {
  const clean = (t: string) => {
    const normalized = t.replace(/\s+/g, " ").trim();
    return normalized.length > 44 ? `${normalized.slice(0, 44)}…` : normalized;
  };
  if (s.kind === "replace") {
    return `Replace "${clean(s.deletedText)}" with "${clean(s.insertedText)}"`;
  }
  if (s.kind === "insert") {
    return `Insert "${clean(s.insertedText)}"`;
  }
  return `Delete "${clean(s.deletedText)}"`;
}

export function createDefaultSuggestionPopoverRenderer(options: Readonly<{
  portalRoot?: HTMLElement | ShadowRoot;
}>): SuggestionsPopoverRenderer {
  let rootEl: HTMLDivElement | null = null;
  let cleanupListeners: (() => void) | null = null;
  let currentProps: Parameters<SuggestionsPopoverRenderer>[0] | null = null;
  let lastRenderKey: string | null = null;

  const teardown = () => {
    cleanupListeners?.();
    cleanupListeners = null;
    rootEl?.remove();
    rootEl = null;
    lastRenderKey = null;
  };

  const positionPopover = (el: HTMLElement, rect: SuggestionPopoverRect): boolean =>
    positionAnchoredPopover(el, rect, {
      preferredPlacement: "below",
      fallbackWidth: 290,
      fallbackHeight: 84,
      hideWhenAnchorOffscreen: true,
    });

  const destroy = () => teardown();

  return (props) => {
    currentProps = props;
    if (!props.suggestion || !props.rect) {
      teardown();
      return destroy;
    }

    const suggestion = props.suggestion;
    const editorDom = props.editor.view.dom;
    const ownerDoc = editorDom.ownerDocument;
    const portal = options.portalRoot ?? getOverlayPortalRoot(editorDom, ownerDoc);

    if (!rootEl) {
      rootEl = ownerDoc.createElement("div");
      rootEl.className = "mdw-suggestion-popover";
      rootEl.style.position = "fixed";
      rootEl.setAttribute("role", "dialog");
      rootEl.setAttribute("aria-label", "Suggested edit");
      rootEl.addEventListener("mousedown", (event) => {
        event.preventDefault();
      });
      portal.append(rootEl);

      const handleOutsidePointer = (event: Event) => {
        if (!rootEl) return;
        if (isEventInside(event, [rootEl], ".mdw-suggestion")) return;
        currentProps?.dismiss();
        teardown();
      };

      const handleKeyDown = (event: KeyboardEvent) => {
        if (!rootEl || event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
        currentProps?.dismiss();
        teardown();
      };

      ownerDoc.addEventListener("pointerdown", handleOutsidePointer, true);
      ownerDoc.addEventListener("keydown", handleKeyDown, true);
      cleanupListeners = () => {
        ownerDoc.removeEventListener("pointerdown", handleOutsidePointer, true);
        ownerDoc.removeEventListener("keydown", handleKeyDown, true);
      };
    }

    syncOverlayTheme(rootEl, editorDom);
    const renderKey = `${suggestion.id}|${suggestion.kind}|${suggestion.insertedText}|${suggestion.deletedText}|${suggestion.author.name}|${props.editable}`;

    // Avoid rebuilding buttons/DOM on pure scroll/resize repositions.
    if (lastRenderKey === renderKey) {
      if (!positionPopover(rootEl, props.rect)) {
        rootEl.style.display = "none";
      } else {
        rootEl.style.display = "";
      }
      return destroy;
    }

    lastRenderKey = renderKey;
    rootEl.style.display = "";
    rootEl.dataset.mdwSuggestionId = suggestion.id;
    rootEl.replaceChildren();

    const header = ownerDoc.createElement("div");
    header.className = "mdw-suggestion-popover__header";

    const author = ownerDoc.createElement("span");
    author.className = "mdw-suggestion-popover__author";
    author.textContent = suggestion.author.name;

    const kindBadge = ownerDoc.createElement("span");
    kindBadge.className = `mdw-suggestion-popover__badge mdw-suggestion-popover__badge--${suggestion.kind}`;
    kindBadge.textContent = suggestion.kind === "replace"
      ? "Replace"
      : suggestion.kind === "insert"
        ? "Insert"
        : "Delete";

    header.append(author, kindBadge);

    const summary = ownerDoc.createElement("div");
    summary.className = "mdw-suggestion-popover__summary";
    summary.textContent = summarizeSuggestion(suggestion);

    rootEl.append(header, summary);

    if (props.editable) {
      const actions = ownerDoc.createElement("div");
      actions.className = "mdw-suggestion-popover__actions";

      const rejectBtn = ownerDoc.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "mdw-suggestion-btn mdw-suggestion-btn--reject";
      rejectBtn.dataset.mdwSuggestionAction = "reject";
      rejectBtn.textContent = "Reject";
      rejectBtn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        props.reject(suggestion.id);
        teardown();
      });

      const acceptBtn = ownerDoc.createElement("button");
      acceptBtn.type = "button";
      acceptBtn.className = "mdw-suggestion-btn mdw-suggestion-btn--accept";
      acceptBtn.dataset.mdwSuggestionAction = "accept";
      acceptBtn.textContent = "Accept";
      acceptBtn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        props.accept(suggestion.id);
        teardown();
      });

      actions.append(rejectBtn, acceptBtn);
      rootEl.append(actions);
    }

    if (!positionPopover(rootEl, props.rect)) {
      rootEl.style.display = "none";
    }
    return destroy;
  };
}
