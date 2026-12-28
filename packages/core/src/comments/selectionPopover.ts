import type { CommentActions } from "./actions";
import {
  attachMentionAutocomplete,
  type InputMentionAutocompleteHandle,
} from "../mentions/inputAutocomplete";
import type { MentionSource } from "../mentions/types";
import {
  focusWithoutScroll,
  getOverlayPortalRoot,
  isEventInside,
  positionAnchoredPopover,
  syncOverlayTheme,
} from "../overlayTheme";
import { bindCommentFormattingShortcuts } from "./richText";
import {
  HIGHLIGHT_COLOR_PRESETS,
  type CommentSelectionActionOptions,
  type CommentSelectionActionRenderer,
  type CommentSelectionRect,
  type CommentSelectionSnapshot,
  type CommentThread,
  type HighlightColor,
  type HighlightColorPreset,
} from "./types";

// Official Lucide `message-square` and `trash-2` paths (ISC license).
const COMMENT_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/></svg>`;

const TRASH_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;

type ComposerTarget =
  | { kind: "selection"; selection: CommentSelectionSnapshot }
  | { kind: "thread"; thread: CommentThread; rect: CommentSelectionRect };

export function createDefaultSelectionActionRenderer(
  options: Readonly<{
    actions: CommentActions;
    actionOptions?: CommentSelectionActionOptions;
    portalRoot?: HTMLElement | ShadowRoot;
    useInlineComposer: boolean;
    mentions?: MentionSource;
  }>,
): CommentSelectionActionRenderer {
  const { actions, actionOptions } = options;
  const showOnActiveHighlight = options.actionOptions?.showOnActiveHighlight !== false;
  const colors: readonly HighlightColorPreset[] =
    options.actionOptions?.colors && options.actionOptions.colors.length > 0
      ? options.actionOptions.colors
      : HIGHLIGHT_COLOR_PRESETS;
  const commentLabel = options.actionOptions?.commentLabel ?? "Comment";
  const replyLabel = options.actionOptions?.replyLabel ?? "Reply";
  const composerPlaceholder = options.actionOptions?.composerPlaceholder ?? "Add a comment…";
  const replyPlaceholder = options.actionOptions?.replyPlaceholder ?? "Add a reply…";
  const submitLabel = options.actionOptions?.submitLabel ?? "Comment";
  const cancelLabel = options.actionOptions?.cancelLabel ?? "Cancel";

  let rootEl: HTMLDivElement | null = null;
  let composerOpen = false;
  let composerTarget: ComposerTarget | null = null;
  let composerColor: HighlightColor = colors[0] ?? "yellow";
  let returnFocusTarget: HTMLElement | null = null;
  let currentProps: Parameters<CommentSelectionActionRenderer>[0] | null = null;
  let cleanupListeners: (() => void) | null = null;
  let mentionCleanup: InputMentionAutocompleteHandle | null = null;

  const captureReturnFocus = (editorDom: HTMLElement) => {
    const rootNode = editorDom.getRootNode() as Document | ShadowRoot;
    const active = rootNode.activeElement;
    if (active instanceof HTMLElement && editorDom.contains(active)) {
      returnFocusTarget = active;
    } else {
      returnFocusTarget = null;
    }
  };

  const teardown = (restoreFocus = false) => {
    const editorDom = currentProps?.editor.view.dom ?? null;
    const editable = Boolean(currentProps?.editable);
    const savedFocusTarget = returnFocusTarget;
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
    composerTarget = null;
    returnFocusTarget = null;
    if (restoreFocus && focusWasInside && editable && editorDom && editorDom.isConnected) {
      const target = savedFocusTarget && savedFocusTarget.isConnected && editorDom.contains(savedFocusTarget)
        ? savedFocusTarget
        : editorDom;
      focusWithoutScroll(target);
    }
  };

  const positionOverlay = (el: HTMLElement, rect: CommentSelectionRect, isComposer: boolean): boolean =>
    positionAnchoredPopover(el, rect, {
      preferredPlacement: isComposer ? "below" : "above",
      fallbackWidth: isComposer ? 300 : 196,
      fallbackHeight: isComposer ? 148 : 38,
      hideWhenAnchorOffscreen: !isComposer,
    });

  function updateBusy(el: HTMLElement, target: ComposerTarget) {
    el.inert = actions.isPending(target.kind === "thread" ? target.thread.id : null);
    if (el.inert) el.setAttribute("aria-busy", "true");
    else el.removeAttribute("aria-busy");
  }

  const renderOverlay = (props: Parameters<CommentSelectionActionRenderer>[0]) => {
    currentProps = props;

    // Preserve the mounted inline composer while the user is typing in its textarea
    // (avoiding DOM teardown from focus/selectionchange/scroll ticks).
    if (composerOpen && composerTarget && rootEl && rootEl.dataset.mode === "composer") {
      if (
        composerTarget.kind === "thread"
        && props.activeThread?.id === composerTarget.thread.id
        && props.activeThreadRect
      ) {
        composerTarget = {
          kind: "thread",
          thread: props.activeThread,
          rect: props.activeThreadRect,
        };
      }
      if (composerTarget.kind === "thread") {
        const { thread } = composerTarget;
        if (!actions.canReply(thread)) {
          teardown();
          return;
        }
        const row = rootEl.querySelector<HTMLElement>(".mdw-comment-composer__colors");
        if (row) {
          row.hidden = !actions.canChangeColor(thread);
          for (const dot of row.querySelectorAll<HTMLButtonElement>("button")) {
            dot.dataset.selected = String(dot.dataset.mdwHighlightColor === thread.color);
          }
        }
      }
      const rect = composerTarget.kind === "selection"
        ? composerTarget.selection.rect
        : composerTarget.rect;
      updateBusy(rootEl, composerTarget);
      syncOverlayTheme(rootEl, props.editor.view.dom);
      positionOverlay(rootEl, rect, true);
      return;
    }

    const activeSelection = props.selection;
    const activeThread = !activeSelection && showOnActiveHighlight ? props.activeThread : null;
    const activeThreadRect = activeThread ? props.activeThreadRect : null;

    const target: ComposerTarget | null = composerOpen
      ? composerTarget
      : activeSelection
        ? { kind: "selection", selection: activeSelection }
        : activeThread && activeThreadRect
          ? { kind: "thread", thread: activeThread, rect: activeThreadRect }
          : null;

    const thread = target?.kind === "thread" ? target.thread : null;
    const showCommentButton = actionOptions?.showCommentButton !== false && (!thread || actions.canReply(thread));
    const showHighlightColors = actionOptions?.showHighlightColors !== false && (!thread || actions.canChangeColor(thread));
    const showDeleteButton = actionOptions?.showDeleteButton !== false && thread && actions.canDeleteThread(thread);

    if (!target || !(showCommentButton || showHighlightColors || showDeleteButton)) {
      teardown();
      return;
    }

    const editorDom = props.editor.view.dom;
    const ownerDocument = editorDom.ownerDocument;
    const portal = options.portalRoot ?? getOverlayPortalRoot(editorDom, ownerDocument);

    if (!rootEl) {
      rootEl = ownerDocument.createElement("div");
      rootEl.className = "mdw-comment-popover";
      rootEl.style.position = "fixed";
      portal.append(rootEl);

      const handleOutsidePointer = (event: Event) => {
        if (!rootEl || (composerOpen && rootEl.inert)) return;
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
        if (!rootEl || rootEl.inert || event.key !== "Escape" || event.isComposing || event.keyCode === 229) {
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

    updateBusy(rootEl, target);
    syncOverlayTheme(rootEl, editorDom);
    rootEl.dataset.mode = composerOpen ? "composer" : "toolbar";
    rootEl.dataset.targetKind = target.kind;
    if (target.kind === "thread") {
      rootEl.dataset.mdwThreadId = target.thread.id;
    } else {
      delete rootEl.dataset.mdwThreadId;
    }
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

      const isThreadTarget = target.kind === "thread";
      const hasExistingComments = isThreadTarget && target.thread.comments.length > 0;
      const appendSeparator = () => {
        const sep = ownerDocument.createElement("span");
        sep.className = "mdw-comment-popover__sep";
        sep.setAttribute("aria-hidden", "true");
        bar.append(sep);
      };

      if (showCommentButton) {
        const btn = ownerDocument.createElement("button");
        btn.type = "button";
        btn.className = "mdw-comment-popover__btn mdw-comment-popover__btn--comment";
        btn.dataset.mdwCommentAction = hasExistingComments ? "reply" : "comment";
        btn.innerHTML = `${COMMENT_ICON_SVG}<span></span>`;
        btn.querySelector("span")!.textContent = hasExistingComments ? replyLabel : commentLabel;
        btn.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (target.kind === "selection") {
            if (!options.useInlineComposer) {
              currentProps?.requestComment(target.selection);
              teardown();
              return;
            }
            captureReturnFocus(editorDom);
            composerOpen = true;
            composerTarget = target;
            composerColor = colors[0] ?? "yellow";
            renderOverlay(currentProps ?? props);
            return;
          }
          // Active highlight: open inline composer to attach a comment or reply directly.
          captureReturnFocus(editorDom);
          composerOpen = true;
          composerTarget = target;
          composerColor = target.thread.color;
          renderOverlay(currentProps ?? props);
        });
        bar.append(btn);
      }

      if (showCommentButton && showHighlightColors) {
        appendSeparator();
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
          if (isThreadTarget) {
            const isSelected = target.thread.color === color;
            swatch.dataset.selected = isSelected ? "true" : "false";
            swatch.setAttribute("aria-pressed", isSelected ? "true" : "false");
            swatch.setAttribute("aria-label", `Change highlight color to ${color}`);
            swatch.title = `Change highlight color to ${color}`;
          } else {
            swatch.setAttribute("aria-label", `Highlight ${color}`);
            swatch.title = `Highlight ${color}`;
          }
          swatch.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (target.kind === "selection") {
              if (currentProps?.createHighlight(color, target.selection)) teardown();
            } else {
              currentProps?.setThreadColor(target.thread.id, color);
            }
          });
          swatches.append(swatch);
        }
        bar.append(swatches);
      }

      if (isThreadTarget && showDeleteButton) {
        if (showCommentButton || showHighlightColors) {
          appendSeparator();
        }
        const delBtn = ownerDocument.createElement("button");
        delBtn.type = "button";
        delBtn.className = "mdw-comment-popover__btn mdw-comment-popover__btn--icon mdw-comment-popover__btn--danger";
        delBtn.dataset.mdwCommentAction = "delete";
        const deleteLabel = hasExistingComments ? "Delete thread" : "Remove highlight";
        delBtn.setAttribute("aria-label", deleteLabel);
        delBtn.title = deleteLabel;
        delBtn.innerHTML = TRASH_ICON_SVG;
        delBtn.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (currentProps?.deleteThread(target.thread.id)) teardown();
        });
        bar.append(delBtn);
      }

      rootEl.append(bar);
      const anchorRect = target.kind === "selection" ? target.selection.rect : target.rect;
      const visible = positionOverlay(rootEl, anchorRect, false);
      if (!visible) {
        teardown();
      }
      return;
    }

    // Inline Google Docs–style quick comment / reply composer
    const capturedTarget = target;
    const isThreadReply = capturedTarget.kind === "thread";
    const hasExistingComments = isThreadReply && capturedTarget.thread.comments.length > 0;
    const quoteText = capturedTarget.kind === "selection"
      ? capturedTarget.selection.text
      : capturedTarget.thread.quote.text;
    const anchorRect = capturedTarget.kind === "selection"
      ? capturedTarget.selection.rect
      : capturedTarget.rect;

    const composer = ownerDocument.createElement("form");
    composer.className = "mdw-comment-composer";

    const quoteEl = ownerDocument.createElement("div");
    quoteEl.className = "mdw-comment-composer__quote";
    const snippet = quoteText.replace(/\s+/g, " ").trim();
    quoteEl.textContent = snippet.length > 96 ? `${snippet.slice(0, 96)}…` : snippet;

    const textarea = ownerDocument.createElement("textarea");
    textarea.className = "mdw-comment-composer__input";
    textarea.rows = 3;
    const activePlaceholder = hasExistingComments ? replyPlaceholder : composerPlaceholder;
    textarea.placeholder = activePlaceholder;
    textarea.setAttribute("aria-label", activePlaceholder);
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
    for (const color of showHighlightColors ? colors : []) {
      const dot = ownerDocument.createElement("button");
      dot.type = "button";
      dot.className = "mdw-comment-popover__swatch";
      dot.dataset.mdwHighlightColor = color;
      dot.dataset.selected = color === composerColor ? "true" : "false";
      dot.setAttribute("aria-label", `Color ${color}`);
      dot.addEventListener("click", () => {
        if (capturedTarget.kind === "thread") {
          currentProps?.setThreadColor(capturedTarget.thread.id, color);
          return;
        }
        composerColor = color;
        for (const child of colorRow.querySelectorAll<HTMLButtonElement>("button")) {
          child.dataset.selected = String(child.dataset.mdwHighlightColor === color);
        }
      });
      colorRow.append(dot);
    }

    const buttons = ownerDocument.createElement("div");
    buttons.className = "mdw-comment-composer__actions";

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
    submitBtn.textContent = hasExistingComments ? replyLabel : submitLabel;
    submitBtn.disabled = true;

    textarea.addEventListener("input", () => {
      submitBtn.disabled = textarea.value.trim().length === 0;
    });

    const accepted = () => {
      if (composer.isConnected) teardown(true);
    };
    const submit = () => {
      if (!composer.isConnected || rootEl?.inert) return;
      const body = textarea.value.trim();
      if (!body) return;
      if (capturedTarget.kind === "selection") {
        currentProps?.createComment(body, composerColor, capturedTarget.selection, accepted);
      } else {
        currentProps?.replyToThread(capturedTarget.thread.id, body, accepted);
      }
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

    buttons.append(cancelBtn, submitBtn);
    footer.append(colorRow, buttons);
    composer.append(quoteEl, textarea, footer);
    rootEl.append(composer);

    positionOverlay(rootEl, anchorRect, true);
    queueMicrotask(() => {
      if (rootEl && textarea.isConnected) {
        focusWithoutScroll(textarea);
      }
    });
  };

  const destroy = () => teardown(false);

  return (props) => {
    renderOverlay(props);
    return destroy;
  };
}
