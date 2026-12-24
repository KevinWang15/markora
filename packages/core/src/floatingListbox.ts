import { getOverlayPortalRoot, syncOverlayTheme } from "./overlayTheme";

export type FloatingMenuCoords = Readonly<{
  left: number;
  top: number;
  bottom: number;
  right: number;
}>;

export type PositionFloatingMenuOptions = Readonly<{
  minWidth?: number;
  fallbackWidth?: number;
  maxHeight?: number;
  margin?: number;
  offset?: number;
}>;

/**
 * Position a `position: fixed` floating menu anchored to `coords`, flipping
 * cleanly above or below based on available viewport space and respecting RTL
 * direction without ever resetting to flow layout or scrolling the page.
 */
export function positionFloatingMenu(
  el: HTMLElement,
  coords: FloatingMenuCoords,
  options: PositionFloatingMenuOptions = {},
): void {
  const win = el.ownerDocument.defaultView;
  const vv = win?.visualViewport;
  const viewportW = vv?.width ?? win?.innerWidth ?? 1024;
  const viewportH = vv?.height ?? win?.innerHeight ?? 768;
  const margin = options.margin ?? 10;
  const offset = options.offset ?? 6;
  const minWidth = options.minWidth ?? 224;
  const fallbackWidth = options.fallbackWidth ?? 248;
  const maxAllowedHeight = options.maxHeight ?? 320;

  el.style.position = "fixed";
  const rect = el.getBoundingClientRect();
  const menuWidth = Math.max(minWidth, rect.width || fallbackWidth);
  const menuHeight = Math.min(maxAllowedHeight, rect.height || Math.min(maxAllowedHeight, 240));
  const isRtl = el.dir === "rtl";
  const anchorX = isRtl ? coords.right - menuWidth : coords.left;
  const left = Math.max(margin, Math.min(viewportW - menuWidth - margin, Math.round(anchorX)));
  const spaceBelow = viewportH - coords.bottom - margin;
  const spaceAbove = coords.top - margin;
  const placeAbove = spaceBelow < menuHeight && spaceAbove > spaceBelow;

  el.style.left = `${left}px`;
  if (placeAbove) {
    el.dataset.above = "true";
    el.style.top = "";
    el.style.bottom = `${Math.max(margin, Math.round(viewportH - coords.top + offset))}px`;
    el.style.maxHeight = `${Math.max(120, Math.min(maxAllowedHeight, Math.floor(spaceAbove - offset)))}px`;
  } else {
    delete el.dataset.above;
    el.style.bottom = "";
    el.style.top = `${Math.round(coords.bottom + offset)}px`;
    el.style.maxHeight = `${Math.max(120, Math.min(maxAllowedHeight, Math.floor(spaceBelow - offset)))}px`;
  }
}

/**
 * Keep an active listbox option visible strictly inside its own scrollable menu
 * container. Never calls `Element.scrollIntoView()`, which would otherwise
 * scroll ancestor containers and abruptly jump the browser viewport.
 */
export function scrollListboxItemIntoView(
  menuEl: HTMLElement,
  itemEl: HTMLElement,
  pad = 6,
): void {
  if (menuEl.clientHeight <= 0) return;
  const itemTop = itemEl.offsetTop;
  const itemBottom = itemTop + itemEl.offsetHeight;
  if (itemTop - pad < menuEl.scrollTop) {
    menuEl.scrollTop = Math.max(0, itemTop - pad);
  } else if (itemBottom + pad > menuEl.scrollTop + menuEl.clientHeight) {
    menuEl.scrollTop = itemBottom + pad - menuEl.clientHeight;
  }
}

export type FloatingListboxOptions = Readonly<{
  ownerDocument: Document;
  hostElement: HTMLElement;
  portalRoot?: HTMLElement | ShadowRoot;
  menuClassName: string;
  itemSelector: string;
  ariaLabel: string;
  position?: PositionFloatingMenuOptions;
}>;

export type FloatingListboxHandlers<TItem> = Readonly<{
  select: (item: TItem) => void;
  setActiveIndex: (index: number) => void;
}>;

export type FloatingListboxController<TItem> = Readonly<{
  ensureElement(): HTMLDivElement;
  getElement(): HTMLDivElement | null;
  setHandlers(handlers: FloatingListboxHandlers<TItem>): void;
  syncTheme(): void;
  setRendered(items: readonly TItem[], buttons: HTMLButtonElement[], resetActiveIndex?: boolean): void;
  getButtons(): readonly HTMLButtonElement[];
  applyActiveIndex(nextIndex: number): void;
  position(coords: FloatingMenuCoords): void;
  teardown(): void;
}>;

/**
 * Shared floating autocomplete listbox controller used by `markora/slash` and
 * `markora/mentions`.
 *
 * Centralizes fixed-portal mounting (never enters document flow), theme sync,
 * pointer-motion-gated hover (so a stationary cursor never fights ArrowUp /
 * ArrowDown navigation), O(1) active-index updates, container-only scrolling,
 * and viewport-aware positioning.
 */
export function createFloatingListboxController<TItem>(
  options: FloatingListboxOptions,
): FloatingListboxController<TItem> {
  let menuEl: HTMLDivElement | null = null;
  let renderedItems: readonly TItem[] = [];
  let renderedButtons: HTMLButtonElement[] = [];
  let renderedActiveIndex = -1;
  let lastPointerX = -1;
  let lastPointerY = -1;
  let currentSelect: ((item: TItem) => void) | null = null;
  let currentSetActiveIndex: ((index: number) => void) | null = null;

  const ensureElement = () => {
    if (menuEl) return menuEl;
    const el = options.ownerDocument.createElement("div");
    el.className = options.menuClassName;
    el.style.position = "fixed";
    el.setAttribute("role", "listbox");
    el.setAttribute("aria-label", options.ariaLabel);
    el.addEventListener("mousedown", (event) => {
      // Keep focus and selection intact inside the editor or textarea.
      event.preventDefault();
    });
    el.addEventListener("pointermove", (event) => {
      // Only let real pointer motion change the active item, so a stationary
      // cursor never fights ArrowUp/ArrowDown navigation (even while scrolling).
      if (event.clientX === lastPointerX && event.clientY === lastPointerY) return;
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      const target = typeof (event.target as Element | null)?.closest === "function"
        ? (event.target as Element).closest<HTMLButtonElement>(options.itemSelector)
        : null;
      if (!target || target.disabled) return;
      const idx = renderedButtons.indexOf(target);
      if (idx >= 0 && idx !== renderedActiveIndex) {
        currentSetActiveIndex?.(idx);
      }
    });
    el.addEventListener("click", (event) => {
      const target = typeof (event.target as Element | null)?.closest === "function"
        ? (event.target as Element).closest<HTMLButtonElement>(options.itemSelector)
        : null;
      if (!target || target.disabled) return;
      const idx = renderedButtons.indexOf(target);
      const item = idx >= 0 ? renderedItems[idx] : undefined;
      if (item !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        currentSelect?.(item);
      }
    });
    const portal = getOverlayPortalRoot(
      options.hostElement,
      options.ownerDocument,
      options.portalRoot,
    );
    portal.append(el);
    menuEl = el;
    return el;
  };

  const applyActiveIndex = (nextIndex: number) => {
    if (renderedActiveIndex === nextIndex) return;
    const prevBtn = renderedButtons[renderedActiveIndex];
    if (prevBtn) {
      delete prevBtn.dataset.active;
      prevBtn.setAttribute("aria-selected", "false");
    }
    const nextBtn = renderedButtons[nextIndex];
    if (nextBtn) {
      nextBtn.dataset.active = "true";
      nextBtn.setAttribute("aria-selected", "true");
      if (menuEl) {
        scrollListboxItemIntoView(menuEl, nextBtn);
      }
    }
    renderedActiveIndex = nextIndex;
  };

  const teardown = () => {
    menuEl?.remove();
    menuEl = null;
    renderedItems = [];
    renderedButtons = [];
    renderedActiveIndex = -1;
    lastPointerX = -1;
    lastPointerY = -1;
  };

  return {
    ensureElement,
    getElement: () => menuEl,
    setHandlers(handlers) {
      currentSelect = handlers.select;
      currentSetActiveIndex = handlers.setActiveIndex;
    },
    syncTheme() {
      if (menuEl) {
        syncOverlayTheme(menuEl, options.hostElement);
      }
    },
    setRendered(items, buttons, resetActiveIndex = true) {
      renderedItems = items;
      renderedButtons = buttons;
      if (resetActiveIndex) {
        renderedActiveIndex = -1;
      }
    },
    getButtons: () => renderedButtons,
    applyActiveIndex,
    position(coords) {
      if (menuEl) {
        positionFloatingMenu(menuEl, coords, options.position);
      }
    },
    teardown,
  };
}

export type AutocompleteMenuKeyDownOptions = Readonly<{
  isOpen: boolean;
  itemCount: number;
  hasSelectableActiveItem: boolean;
  isComposing?: boolean;
  lastCompositionEndAt?: number;
  stopImmediate?: boolean;
  onMove: (delta: 1 | -1) => void;
  onSelect: () => void;
  onClose: () => void;
}>;

/**
 * Shared keyboard interaction handler for floating autocomplete menus
 * (`Escape`, `ArrowDown`, `ArrowUp`, `Enter`, `Tab`), including IME guards and
 * Safari's post-`compositionend` `Enter` confirmation window.
 */
export function handleAutocompleteMenuKeyDown(
  event: KeyboardEvent,
  options: AutocompleteMenuKeyDownOptions,
): boolean {
  if (
    !options.isOpen
    || event.defaultPrevented
    || options.isComposing
    || event.isComposing
    || event.keyCode === 229
    || event.altKey
    || event.ctrlKey
    || event.metaKey
    || event.shiftKey
  ) {
    return false;
  }

  // Safari fires `compositionend` immediately before the confirming `Enter`
  // keydown (`isComposing === false`); skip menu selection in that window.
  if (
    event.key === "Enter"
    && options.lastCompositionEndAt
    && Date.now() - options.lastCompositionEndAt < 50
  ) {
    return false;
  }

  const consume = () => {
    event.preventDefault();
    if (options.stopImmediate) {
      event.stopImmediatePropagation();
    } else {
      event.stopPropagation();
    }
  };

  if (event.key === "Escape") {
    consume();
    options.onClose();
    return true;
  }

  if (options.itemCount === 0 || !options.hasSelectableActiveItem) {
    return false;
  }

  if (event.key === "ArrowDown") {
    consume();
    options.onMove(1);
    return true;
  }

  if (event.key === "ArrowUp") {
    consume();
    options.onMove(-1);
    return true;
  }

  if (event.key === "Enter" || event.key === "Tab") {
    consume();
    options.onSelect();
    return true;
  }

  return false;
}
