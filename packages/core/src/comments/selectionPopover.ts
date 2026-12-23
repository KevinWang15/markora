import {
  attachMentionAutocomplete,
  type InputMentionAutocompleteHandle,
} from "../mentions/inputAutocomplete";
import type { MentionSource } from "../mentions/types";
import { getOverlayPortalRoot, isEventInside, syncOverlayTheme } from "../overlayTheme";
import { bindCommentFormattingShortcuts } from "./richText";
import {
  HIGHLIGHT_COLOR_PRESETS,
  type CommentSelectionActionOptions,
  type CommentSelectionActionRenderer,
  type CommentSelectionSnapshot,
  type HighlightColor,
  type HighlightColorPreset,
} from "./types";

const COMMENT_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 3.25C2.5 2.56 3.06 2 3.75 2h8.5c.69 0 1.25.56 1.25 1.25v6.5c0 .69-.56 1.25-1.25 1.25H6.15l-2.6 2.34A.5.5 0 0 1 2.7 13v-2h-.2a.75.75 0 0 1 0-1.5h.0V3.25Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>`;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function createDefaultSelectionActionRenderer(
  options: Readonly<{
    actionOptions?: CommentSelectionActionOptions;
    portalRoot?: HTMLElement | ShadowRoot;
    useInlineComposer: boolean;
    mentions?: MentionSource;
  }>,
): CommentSelectionActionRenderer {
  const showCommentButton = options.actionOptions?.showCommentButton !== false;
  const showHighlightColors = options.actionOptions?.showHighlightColors !== false;
  const colors: readonly HighlightColorPreset[] =
    options.actionOptions?.colors && options.actionOptions.colors.length > 0
      ? options.actionOptions.colors
      : HIGHLIGHT_COLOR_PRESETS;
  const commentLabel = options.actionOptions?.commentLabel ?? "Comment";
  const composerPlaceholder = options.actionOptions?.composerPlaceholder ?? "Add a comment…";
  const submitLabel = options.actionOptions?.submitLabel ?? "Comment";
  const cancelLabel = options.actionOptions?.cancelLabel ?? "Cancel";

  let rootEl: HTMLDivElement | null = null;
  let composerOpen = false;
  let composerSelection: CommentSelectionSnapshot | null = null;
  let composerColor: HighlightColor = colors[0] ?? "yellow";
  let currentProps: Parameters<CommentSelectionActionRenderer>[0] | null = null;
  let cleanupListeners: (() => void) | null = null;
  let mentionCleanup: InputMentionAutocompleteHandle | null = null;

  const teardown = (restoreFocus = false) => {
    const editorDom = currentProps?.editor.view.dom ?? null;
    const focusWasInside = Boolean(
      rootEl && (rootEl.getRootNode() as Document | ShadowRoot).activeElement
      && rootEl.contains((rootEl.getRootNode() as Document | ShadowRoot).activeElement),
    );
    mentionCleanup?.destroy();
    mentionCleanup = null;
    cleanupListeners?.();
    cleanupListeners = null;
    rootEl?.remove();
    rootEl = null;
    composerOpen = false;
    composerSelection = null;
    if (restoreFocus && focusWasInside && editorDom && editorDom.isConnected) {
      editorDom.focus?.();
    }
  };

  const positionOverlay = (el: HTMLElement, rect: CommentSelectionSnapshot["rect"], isComposer: boolean): boolean => {
    const ownerWindow = el.ownerDocument.defaultView;
    const vw = ownerWindow?.innerWidth ?? 1024;
    const vh = ownerWindow?.innerHeight ?? 768;
    const margin = 10;

    // Hide non-composer toolbar pill when the selection has scrolled completely off-screen.
    if (!isComposer && (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw)) {
      return false;
    }

    el.style.position = "fixed";
    el.style.left = "0px";
    el.style.top = "0px";
    const measured = el.getBoundingClientRect();
    const width = measured.width || (isComposer ? 300 : 196);
    const height = measured.height || (isComposer ? 148 : 38);

    const centerX = (rect.left + rect.right) / 2;
    const left = clamp(Math.round(centerX - width / 2), margin, Math.max(margin, vw - width - margin));

    let top = Math.round(rect.top - height - 8);
    if (isComposer || top < margin) {
      top = Math.round(rect.bottom + 8);
    }
    if (top + height > vh - margin) {
      top = Math.round(rect.top - height - 8);
    }
    top = clamp(top, margin, Math.max(margin, vh - height - margin));

    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    return true;
  };

  const renderOverlay = (props: Parameters<CommentSelectionActionRenderer>[0]) => {
    currentProps = props;

    // Preserve the mounted inline composer while the user is typing in its textarea
    // (avoiding DOM teardown from focus/selectionchange/scroll ticks).
    if (composerOpen && composerSelection && rootEl && rootEl.dataset.mode === "composer") {
      syncOverlayTheme(rootEl, props.editor.view.dom);
      positionOverlay(rootEl, composerSelection.rect, true);
      return;
    }

    const activeSelection = composerOpen ? composerSelection : props.selection;

    if (!activeSelection || (!showCommentButton && !showHighlightColors)) {
      teardown();
      return;
    }

    const editorDom = props.editor.view.dom;
    const ownerDocument = editorDom.ownerDocument;
    const portal = options.portalRoot ?? getOverlayPortalRoot(editorDom, ownerDocument);

    if (!rootEl) {
      rootEl = ownerDocument.createElement("div");
      rootEl.className = "mdw-comment-popover";
      portal.append(rootEl);

      const handleOutsidePointer = (event: Event) => {
        if (!rootEl) return;
        if (composerOpen) {
          if (isEventInside(event, [rootEl], ".mdw-mention-menu")) return;
          currentProps?.dismiss();
          teardown();
        } else {
          if (isEventInside(event, [rootEl, editorDom], ".mdw-mention-menu")) return;
          currentProps?.dismiss();
          teardown();
        }
      };

      const handleKeyDown = (event: KeyboardEvent) => {
        if (!rootEl || event.key !== "Escape" || event.isComposing || event.keyCode === 229) {
          return;
        }
        // Let an open @mention autocomplete dropdown consume Escape first without tearing down the composer.
        if (mentionCleanup?.isOpen()) {
          return;
        }
        const rootNode = rootEl.getRootNode() as Document | ShadowRoot;
        const focusInside = Boolean(rootNode.activeElement && rootEl.contains(rootNode.activeElement));
        if (composerOpen || focusInside) {
          event.preventDefault();
          event.stopPropagation();
          currentProps?.dismiss();
          teardown(focusInside);
        } else {
          // Dismiss toolbar pill passively without blocking Escape for other surfaces.
          currentProps?.dismiss();
          teardown();
        }
      };

      ownerDocument.addEventListener("pointerdown", handleOutsidePointer, true);
      ownerDocument.addEventListener("keydown", handleKeyDown, true);
      cleanupListeners = () => {
        ownerDocument.removeEventListener("pointerdown", handleOutsidePointer, true);
        ownerDocument.removeEventListener("keydown", handleKeyDown, true);
      };
    }

    syncOverlayTheme(rootEl, editorDom);
    rootEl.dataset.mode = composerOpen ? "composer" : "toolbar";
    rootEl.setAttribute("role", composerOpen ? "dialog" : "toolbar");
    rootEl.setAttribute("aria-label", composerOpen ? "Add a comment" : "Highlight and comment actions");
    rootEl.replaceChildren();

    if (!composerOpen) {
      const bar = ownerDocument.createElement("div");
      bar.className = "mdw-comment-popover__bar";
      bar.addEventListener("mousedown", (event) => {
        // Keep the user's browser text selection intact in both editing and read-only modes.
        event.preventDefault();
      });

      if (showCommentButton) {
        const btn = ownerDocument.createElement("button");
        btn.type = "button";
        btn.className = "mdw-comment-popover__btn mdw-comment-popover__btn--comment";
        btn.dataset.mdwCommentAction = "comment";
        btn.innerHTML = `${COMMENT_ICON_SVG}<span></span>`;
        btn.querySelector("span")!.textContent = commentLabel;
        btn.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!options.useInlineComposer) {
            currentProps?.requestComment(activeSelection);
            teardown();
            return;
          }
          composerOpen = true;
          composerSelection = activeSelection;
          composerColor = colors[0] ?? "yellow";
          renderOverlay(currentProps ?? props);
        });
        bar.append(btn);
      }

      if (showCommentButton && showHighlightColors) {
        const sep = ownerDocument.createElement("span");
        sep.className = "mdw-comment-popover__sep";
        sep.setAttribute("aria-hidden", "true");
        bar.append(sep);
      }

      if (showHighlightColors) {
        const swatches = ownerDocument.createElement("div");
        swatches.className = "mdw-comment-popover__swatches";
        swatches.setAttribute("role", "group");
        swatches.setAttribute("aria-label", "Highlight colors");
        for (const color of colors) {
          const swatch = ownerDocument.createElement("button");
          swatch.type = "button";
          swatch.className = "mdw-comment-popover__swatch";
          swatch.dataset.mdwHighlightColor = color;
          swatch.dataset.mdwCommentAction = `highlight-${color}`;
          swatch.setAttribute("aria-label", `Highlight ${color}`);
          swatch.title = `Highlight ${color}`;
          swatch.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            currentProps?.createHighlight(color, activeSelection);
            teardown();
          });
          swatches.append(swatch);
        }
        bar.append(swatches);
      }

      rootEl.append(bar);
      const visible = positionOverlay(rootEl, activeSelection.rect, false);
      if (!visible) {
        teardown();
      }
      return;
    }

    // Inline Google Docs–style quick comment composer
    const capturedSelection = activeSelection;
    const composer = ownerDocument.createElement("form");
    composer.className = "mdw-comment-composer";

    const quoteEl = ownerDocument.createElement("div");
    quoteEl.className = "mdw-comment-composer__quote";
    const snippet = capturedSelection.text.replace(/\s+/g, " ").trim();
    quoteEl.textContent = snippet.length > 96 ? `${snippet.slice(0, 96)}…` : snippet;

    const textarea = ownerDocument.createElement("textarea");
    textarea.className = "mdw-comment-composer__input";
    textarea.rows = 3;
    textarea.placeholder = composerPlaceholder;
    textarea.setAttribute("aria-label", composerPlaceholder);
    bindCommentFormattingShortcuts(textarea);

    mentionCleanup?.destroy();
    mentionCleanup = options.mentions
      ? attachMentionAutocomplete(textarea, {
          items: options.mentions,
          portalRoot: options.portalRoot,
        })
      : null;

    const footer = ownerDocument.createElement("div");
    footer.className = "mdw-comment-composer__footer";

    const colorRow = ownerDocument.createElement("div");
    colorRow.className = "mdw-comment-composer__colors";
    for (const color of colors) {
      const dot = ownerDocument.createElement("button");
      dot.type = "button";
      dot.className = "mdw-comment-popover__swatch";
      dot.dataset.mdwHighlightColor = color;
      dot.dataset.selected = color === composerColor ? "true" : "false";
      dot.setAttribute("aria-label", `Color ${color}`);
      dot.addEventListener("click", () => {
        composerColor = color;
        for (const child of colorRow.querySelectorAll<HTMLButtonElement>("button")) {
          child.dataset.selected = child.dataset.mdwHighlightColor === color ? "true" : "false";
        }
      });
      colorRow.append(dot);
    }

    const actions = ownerDocument.createElement("div");
    actions.className = "mdw-comment-composer__actions";

    const cancelBtn = ownerDocument.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "mdw-comment-btn mdw-comment-btn--ghost";
    cancelBtn.textContent = cancelLabel;
    cancelBtn.addEventListener("click", () => {
      currentProps?.dismiss();
      teardown(true);
    });

    const submitBtn = ownerDocument.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "mdw-comment-btn mdw-comment-btn--primary";
    submitBtn.textContent = submitLabel;
    submitBtn.disabled = true;

    textarea.addEventListener("input", () => {
      submitBtn.disabled = textarea.value.trim().length === 0;
    });

    const submit = () => {
      const body = textarea.value.trim();
      if (!body) return;
      currentProps?.createComment(body, composerColor, capturedSelection);
      teardown(true);
    };

    textarea.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        submit();
      }
    });

    composer.addEventListener("submit", (event) => {
      event.preventDefault();
      submit();
    });

    actions.append(cancelBtn, submitBtn);
    footer.append(colorRow, actions);
    composer.append(quoteEl, textarea, footer);
    rootEl.append(composer);

    positionOverlay(rootEl, capturedSelection.rect, true);
    queueMicrotask(() => {
      if (rootEl && textarea.isConnected) {
        textarea.focus();
      }
    });
  };

  const destroy = () => teardown(false);

  return (props) => {
    renderOverlay(props);
    return destroy;
  };
}
