import { isEventInside } from "../overlayTheme";
import { createDefaultMentionMenuRenderer } from "./menuRenderer";
import {
  DEFAULT_MENTION_TRIGGER,
  detectMentionQuery,
  filterMentions,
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
  let requestId = 0;
  let rendererCleanup: (() => void) | null = null;

  const renderState = (next: MentionActiveState | null) => {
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
    requestId += 1;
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
    requestId += 1;
    renderState(null);

    input.value = nextValue;
    input.focus();
    input.setSelectionRange(nextCaret, nextCaret);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    options.onSelect?.(item);
  };

  const evaluate = () => {
    if (destroyed || !input.isConnected) return;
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
    const currentReq = ++requestId;

    if (Array.isArray(options.items)) {
      const filtered = filterMentions(match.query, options.items, maxResults);
      if (filtered.length === 0 && !options.emptyMessage) {
        renderState(null);
        return;
      }
      renderState(Object.freeze({
        trigger,
        query: match.query,
        range: Object.freeze({ from, to }),
        items: filtered,
        loading: false,
        activeIndex: 0,
        coords,
      }));
      return;
    }

    const resolver = options.items as (query: string) => readonly MentionItem[] | Promise<readonly MentionItem[]>;
    const rawResult = resolver(match.query);
    if (Array.isArray(rawResult)) {
      const filtered = filterMentions(match.query, rawResult, maxResults);
      if (filtered.length === 0 && !options.emptyMessage) {
        renderState(null);
        return;
      }
      renderState(Object.freeze({
        trigger,
        query: match.query,
        range: Object.freeze({ from, to }),
        items: filtered,
        loading: false,
        activeIndex: 0,
        coords,
      }));
      return;
    }

    // Async source: show loading state immediately if menu was already open, then resolve.
    renderState(Object.freeze({
      trigger,
      query: match.query,
      range: Object.freeze({ from, to }),
      items: activeState?.items ?? Object.freeze([]),
      loading: true,
      activeIndex: 0,
      coords,
    }));

    void Promise.resolve(rawResult)
      .then((resolved) => {
        if (destroyed || currentReq !== requestId) return;
        const filtered = filterMentions(match.query, Array.isArray(resolved) ? resolved : [], maxResults);
        if (filtered.length === 0 && !options.emptyMessage) {
          renderState(null);
          return;
        }
        renderState(Object.freeze({
          trigger,
          query: match.query,
          range: Object.freeze({ from, to }),
          items: filtered,
          loading: false,
          activeIndex: 0,
          coords: measureInputCoords(input),
        }));
      })
      .catch(() => {
        if (destroyed || currentReq !== requestId) return;
        renderState(null);
      });
  };

  const handleKeyDown = (rawEvent: Event) => {
    const event = rawEvent as KeyboardEvent;
    if (!activeState || event.isComposing || event.keyCode === 229) return;
    const count = activeState.items.length;

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
      return;
    }

    if (count === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopImmediatePropagation();
      renderState(Object.freeze({
        ...activeState,
        activeIndex: (activeState.activeIndex + 1) % count,
      }));
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopImmediatePropagation();
      renderState(Object.freeze({
        ...activeState,
        activeIndex: (activeState.activeIndex - 1 + count) % count,
      }));
      return;
    }

    if (
      (event.key === "Enter" || event.key === "Tab")
      && !event.shiftKey
      && !event.ctrlKey
      && !event.metaKey
      && !event.altKey
    ) {
      const chosen = activeState.items[activeState.activeIndex];
      if (chosen) {
        event.preventDefault();
        event.stopImmediatePropagation();
        selectItem(chosen);
      }
    }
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

  input.addEventListener("input", evaluate);
  input.addEventListener("click", evaluate);
  input.addEventListener("keyup", handleKeyUp);
  input.addEventListener("keydown", handleKeyDown, true);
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
      requestId += 1;
      input.removeEventListener("input", evaluate);
      input.removeEventListener("click", evaluate);
      input.removeEventListener("keyup", handleKeyUp);
      input.removeEventListener("keydown", handleKeyDown, true);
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
