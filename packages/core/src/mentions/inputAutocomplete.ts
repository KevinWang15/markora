import { createMentionLookup } from "./lookup";
import { handleAutocompleteMenuKeyDown } from "../floatingListbox";
import { focusWithoutScroll, isEventInside } from "../overlayTheme";
import { createDefaultMentionMenuRenderer } from "./menuRenderer";
import {
  DEFAULT_MENTION_TRIGGER,
  detectMentionQuery,
  resolveMentionHandle,
  type MentionActiveState,
  type MentionCoords,
  type MentionItem,
  type MentionMenuRenderer,
  type MentionSource,
} from "./types";

export type InputMentionAutocompleteOptions = Readonly<{
  items: MentionSource;
  trigger?: string;
  maxResults?: number;
  insertSpace?: boolean;
  emptyMessage?: string | null;
  portalRoot?: HTMLElement | ShadowRoot;
  renderMenu?: MentionMenuRenderer;
  ariaLabel?: string;
  onSelect?: (item: MentionItem) => void;
}>;

export type InputMentionAutocompleteHandle = Readonly<{
  isOpen(): boolean;
  close(): void;
  destroy(): void;
}>;

function measureInputCoords(el: HTMLTextAreaElement | HTMLInputElement): MentionCoords {
  const rect = el.getBoundingClientRect();
  const doc = el.ownerDocument;
  // A tall, scrolled textarea can span the viewport. Anchor to its current line
  // by mirroring the same wrapping and typography outside the document flow.
  if (el.tagName === "TEXTAREA" && rect.height > 100 && doc.defaultView) {
    const style = doc.defaultView.getComputedStyle(el);
    const mirror = doc.createElement("div");
    const marker = doc.createElement("span");
    mirror.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;overflow:hidden;box-sizing:border-box";
    for (const key of ["font", "lineHeight", "letterSpacing", "wordSpacing", "tabSize", "textIndent",
      "textAlign", "direction", "padding", "whiteSpace", "overflowWrap", "wordBreak"] as const) {
      mirror.style[key] = style[key];
    }
    mirror.style.left = rect.left + el.clientLeft + "px";
    mirror.style.top = rect.top + el.clientTop - el.scrollTop + "px";
    mirror.style.width = el.clientWidth + "px";
    const caret = el.selectionStart ?? 0;
    mirror.textContent = el.value.slice(0, caret);
    marker.textContent = "\u200b";
    mirror.append(marker, el.value.slice(caret));
    doc.body.append(mirror);
    const pos = marker.getBoundingClientRect();
    mirror.remove();
    return { left: pos.left - el.scrollLeft, right: pos.right - el.scrollLeft, top: pos.top, bottom: pos.bottom };
  }
  return Object.freeze({
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
  });
}

/**
 * Attach extensible `@mention` autocomplete to any `<textarea>` or `<input>`
 * (used by `markora/comments` composers/reply boxes and available for host forms).
 * Supports both synchronous arrays and async `MentionSource` resolvers with
 * automatic stale-request cancellation and keyboard navigation.
 */
export function attachMentionAutocomplete(
  input: HTMLTextAreaElement | HTMLInputElement,
  options: InputMentionAutocompleteOptions,
): InputMentionAutocompleteHandle {
  const trigger = options.trigger ?? DEFAULT_MENTION_TRIGGER;
  const maxResults = options.maxResults ?? 8;
  const insertSpace = options.insertSpace !== false;
  const ownerDoc = input.ownerDocument;
  const ownerWin = ownerDoc.defaultView;

  const renderer: MentionMenuRenderer =
    options.renderMenu
    ?? createDefaultMentionMenuRenderer({
      anchorElement: input,
      portalRoot: options.portalRoot,
      emptyMessage: options.emptyMessage,
      ariaLabel: options.ariaLabel,
    });

  let destroyed = false;
  let activeState: MentionActiveState | null = null;
  let dismissedFrom: number | null = null;
  const lookup = createMentionLookup(maxResults, options.emptyMessage, (next) => renderState(next));
  let lastCompositionEndAt = 0;
  let rendererCleanup: (() => void) | null = null;

  const renderState = (next: MentionActiveState | null) => {
    if (!next) lookup.cancel();
    activeState = next;
    const cleanup = renderer({
      state: next,
      select: selectItem,
      setActiveIndex: (index) => {
        if (!activeState || activeState.items.length === 0) return;
        const clamped = Math.max(0, Math.min(activeState.items.length - 1, index));
        if (clamped === activeState.activeIndex) return;
        renderState(Object.freeze({ ...activeState, activeIndex: clamped }));
      },
      close,
    });
    if (typeof cleanup === "function") {
      rendererCleanup = cleanup;
    }
  };

  const close = () => {
    if (activeState) {
      dismissedFrom = activeState.range.from;
    }
    renderState(null);
  };

  const selectItem = (item: MentionItem) => {
    if (destroyed || !activeState) return;
    const { from, to } = activeState.range;
    const val = input.value;
    const handle = resolveMentionHandle(item);
    const after = val.slice(to);
    const needsSpace = insertSpace && !after.startsWith(" ");
    const insertion = `${trigger}${handle}${needsSpace ? " " : ""}`;
    const nextValue = `${val.slice(0, from)}${insertion}${after}`;
    const nextCaret = from + insertion.length;

    // Dismiss at `from` before dispatching synthetic `input` so selecting with
    // `insertSpace: false` or before an existing space does not immediately reopen the menu.
    dismissedFrom = from;
    renderState(null);

    // Dispatch a real value change even when a controlled input tracks its own setter.
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
    if (setter) setter.call(input, nextValue);
    else input.value = nextValue;
    focusWithoutScroll(input);
    input.setSelectionRange(nextCaret, nextCaret);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    options.onSelect?.(item);
  };

  const evaluate = () => {
    if (destroyed || !input.isConnected || input.readOnly || input.disabled) return;
    const caret = input.selectionStart;
    const selEnd = input.selectionEnd;
    if (caret === null || selEnd === null || caret !== selEnd) {
      dismissedFrom = null;
      if (activeState) renderState(null);
      return;
    }

    const before = input.value.slice(0, caret);
    const match = detectMentionQuery(before, trigger);
    if (!match) {
      dismissedFrom = null;
      if (activeState) renderState(null);
      return;
    }

    const from = caret - match.triggerLength;
    const to = caret;
    if (dismissedFrom === from) {
      if (activeState) renderState(null);
      return;
    }

    const coords = measureInputCoords(input);
    lookup.search(options.items, { query: match.query, trigger, range: { from, to }, coords });
  };

  const handleKeyDown = (rawEvent: Event) => {
    const event = rawEvent as KeyboardEvent;
    if (!activeState) return;
    const current = activeState;
    handleAutocompleteMenuKeyDown(event, {
      isOpen: true,
      itemCount: current.items.length,
      pending: current.loading,
      hasSelectableActiveItem: current.activeIndex >= 0 && current.activeIndex < current.items.length,
      lastCompositionEndAt,
      stopImmediate: true,
      onClose: close,
      onMove: (delta) => {
        const count = current.items.length;
        if (count === 0) return;
        renderState(Object.freeze({
          ...current,
          activeIndex: (current.activeIndex + delta + count) % count,
        }));
      },
      onSelect: () => {
        const chosen = current.items[current.activeIndex];
        if (chosen) {
          selectItem(chosen);
        }
      },
    });
  };

  const handleInput = (event: Event) => {
    if ((event as InputEvent).isComposing) {
      if (activeState) renderState(null);
      return;
    }
    evaluate();
  };

  const handleCompositionEnd = () => {
    lastCompositionEndAt = Date.now();
    queueMicrotask(evaluate);
  };

  const handleBlur = () => {
    // Allow click events on the floating menu (which preventDefault mousedown)
    // to finish before closing on real focus exit.
    queueMicrotask(() => {
      if (destroyed) return;
      const rootNode = input.getRootNode() as Document | ShadowRoot;
      if (rootNode.activeElement !== input && activeState) {
        renderState(null);
      }
    });
  };

  const handleOutsidePointer = (event: Event) => {
    if (!activeState) return;
    if (isEventInside(event, [input], ".mdw-mention-menu")) return;
    renderState(null);
  };

  const handleReposition = (event: Event) => {
    if (!activeState || destroyed) return;
    if (event.type === "scroll" && isEventInside(event, [], ".mdw-mention-menu")) return;
    renderState(Object.freeze({
      ...activeState,
      coords: measureInputCoords(input),
    }));
  };

  const handleKeyUp = (rawEvent: Event) => {
    const event = rawEvent as KeyboardEvent;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
      evaluate();
    }
  };

  input.addEventListener("input", handleInput);
  input.addEventListener("click", evaluate);
  input.addEventListener("keyup", handleKeyUp);
  input.addEventListener("keydown", handleKeyDown, true);
  input.addEventListener("compositionend", handleCompositionEnd);
  input.addEventListener("blur", handleBlur);
  ownerDoc.addEventListener("pointerdown", handleOutsidePointer, true);
  ownerWin?.addEventListener("scroll", handleReposition, true);
  ownerWin?.addEventListener("resize", handleReposition);

  return Object.freeze({
    isOpen: () => activeState !== null,
    close,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      lookup.cancel();
      input.removeEventListener("input", handleInput);
      input.removeEventListener("click", evaluate);
      input.removeEventListener("keyup", handleKeyUp);
      input.removeEventListener("keydown", handleKeyDown, true);
      input.removeEventListener("compositionend", handleCompositionEnd);
      input.removeEventListener("blur", handleBlur);
      ownerDoc.removeEventListener("pointerdown", handleOutsidePointer, true);
      ownerWin?.removeEventListener("scroll", handleReposition, true);
      ownerWin?.removeEventListener("resize", handleReposition);
      rendererCleanup?.();
      rendererCleanup = null;
      activeState = null;
    },
  });
}
