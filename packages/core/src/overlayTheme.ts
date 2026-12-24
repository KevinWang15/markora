/**
 * Shared overlay theming, Shadow DOM containment, portal, scroll-safe focus,
 * container-only scrolling, and viewport-clamped popover helpers used across
 * Markora's floating overlays (`slash`, `mentions`, `comments`, `suggestions`, `alerts`).
 */

function parseOpaqueRgb(bg: string): readonly [number, number, number] | null {
  const match = bg.match(
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*(?:,|\/)\s*([\d.]+))?\s*\)$/i,
  );
  if (!match) return null;
  if (match[4] !== undefined && Number(match[4]) < 0.1) {
    return null;
  }
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
  return [r, g, b];
}

function resolveDarkAppearance(hostElement: HTMLElement): boolean {
  const themed = hostElement.closest<HTMLElement>("[data-mdw-theme], [data-mdw-appearance]");
  if (themed?.dataset.mdwAppearance === "dark") return true;
  if (themed?.dataset.mdwAppearance === "light") return false;

  const win = hostElement.ownerDocument.defaultView;
  if (!win) return false;

  const schemeSource = themed ?? hostElement;
  const colorScheme = win.getComputedStyle(schemeSource).colorScheme ?? "";
  const tokens = colorScheme.toLowerCase().split(/\s+/u).filter(Boolean);
  if (tokens.includes("dark") && !tokens.includes("light")) {
    return true;
  }
  if (tokens.includes("light") && !tokens.includes("dark")) {
    return false;
  }

  // Walk up to find the first opaque painted background (skipping transparent
  // `rgba(0, 0, 0, 0)` so light editors with transparent `.ProseMirror` don't
  // falsely trigger dark mode).
  let current: Element | null = hostElement;
  while (current) {
    const rgb = parseOpaqueRgb(win.getComputedStyle(current).backgroundColor);
    if (rgb) {
      const luma = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
      return luma < 0.45;
    }
    const parent: Element | null = current.parentElement;
    if (parent) {
      current = parent;
    } else {
      const root = current.getRootNode();
      const ShadowCtor = (win as Window & { ShadowRoot?: typeof ShadowRoot }).ShadowRoot;
      current = ShadowCtor && root instanceof ShadowCtor ? root.host : null;
    }
  }

  return false;
}

export function syncOverlayTheme(overlayEl: HTMLElement, hostElement: HTMLElement): void {
  const themed = hostElement.closest<HTMLElement>("[data-mdw-theme]");
  if (themed?.dataset.mdwTheme) {
    overlayEl.dataset.mdwTheme = themed.dataset.mdwTheme;
  } else {
    delete overlayEl.dataset.mdwTheme;
  }
  if (themed?.dataset.mdwThemeId) {
    overlayEl.dataset.mdwThemeId = themed.dataset.mdwThemeId;
  } else {
    delete overlayEl.dataset.mdwThemeId;
  }

  const dirHost = hostElement.closest<HTMLElement>("[dir]");
  if (dirHost?.dir) {
    overlayEl.dir = dirHost.dir;
  } else {
    overlayEl.removeAttribute("dir");
  }

  const langHost = hostElement.closest<HTMLElement>("[lang]");
  if (langHost?.lang) {
    overlayEl.lang = langHost.lang;
  } else {
    overlayEl.removeAttribute("lang");
  }

  if (resolveDarkAppearance(hostElement)) {
    overlayEl.dataset.mdwAppearance = "dark";
  } else {
    delete overlayEl.dataset.mdwAppearance;
  }
}

export function getOverlayPortalRoot(
  hostElement: HTMLElement,
  ownerDocument: Document,
  explicitRoot?: HTMLElement | ShadowRoot,
): HTMLElement | ShadowRoot {
  if (explicitRoot) return explicitRoot;
  const rootNode = hostElement.getRootNode();
  const win = ownerDocument.defaultView as (Window & { ShadowRoot?: typeof ShadowRoot }) | null;
  if (win?.ShadowRoot && rootNode instanceof win.ShadowRoot) {
    return rootNode;
  }
  return ownerDocument.body;
}

export function isEventInside(
  event: Event,
  containers: readonly (Node | null | undefined)[],
  selector?: string,
): boolean {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  if (path.length > 0) {
    for (const entry of path) {
      for (const container of containers) {
        if (container && entry === container) return true;
      }
      if (selector && entry && typeof (entry as Element).matches === "function") {
        if ((entry as Element).matches(selector)) return true;
      }
    }
    return false;
  }
  const target = event.target as Node | null;
  if (!target) return false;
  for (const container of containers) {
    if (container && container.contains(target)) return true;
  }
  if (selector && typeof (target as Element).closest === "function") {
    return Boolean((target as Element).closest(selector));
  }
  return false;
}

/**
 * Focus an element without scrolling the browser viewport or ancestor scroll
 * containers. Safe in jsdom and older engines that ignore focus options.
 */
export function focusWithoutScroll(el: HTMLElement | null | undefined): void {
  if (!el || !el.isConnected || typeof el.focus !== "function") return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
}

/**
 * Keep `child` visible strictly inside `container` by adjusting ONLY
 * `container.scrollTop`. Never calls `Element.scrollIntoView()`, which would
 * otherwise scroll ancestor containers including `window`.
 */
export function scrollChildIntoContainer(
  container: HTMLElement,
  child: HTMLElement,
  pad = 8,
): void {
  if (container.clientHeight <= 0) return;
  const containerRect = container.getBoundingClientRect();
  const childRect = child.getBoundingClientRect();
  if (containerRect.height <= 0 || childRect.height <= 0) {
    const itemTop = child.offsetTop;
    const itemBottom = itemTop + child.offsetHeight;
    if (itemTop - pad < container.scrollTop) {
      container.scrollTop = Math.max(0, itemTop - pad);
    } else if (itemBottom + pad > container.scrollTop + container.clientHeight) {
      container.scrollTop = itemBottom + pad - container.clientHeight;
    }
    return;
  }
  const relTop = childRect.top - containerRect.top + container.scrollTop;
  const relBottom = childRect.bottom - containerRect.top + container.scrollTop;
  if (relTop - pad < container.scrollTop) {
    container.scrollTop = Math.max(0, relTop - pad);
  } else if (relBottom + pad > container.scrollTop + container.clientHeight) {
    container.scrollTop = relBottom + pad - container.clientHeight;
  }
}

/**
 * Scroll `el` into view strictly inside its nearest scrollable non-viewport
 * ancestor (e.g. a sticky comments sidebar with `overflow-y: auto`), never
 * jumping `window.scrollY`.
 */
export function scrollIntoNearestScrollableContainer(el: HTMLElement, pad = 10): void {
  const win = el.ownerDocument.defaultView;
  if (!win) return;
  let parent = el.parentElement;
  while (parent && parent !== el.ownerDocument.body && parent !== el.ownerDocument.documentElement) {
    const overflowY = win.getComputedStyle(parent).overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay")
      && parent.scrollHeight > parent.clientHeight + 1
    ) {
      scrollChildIntoContainer(parent, el, pad);
      return;
    }
    parent = parent.parentElement;
  }
}

export type AnchoredPopoverRect = Readonly<{
  left: number;
  top: number;
  right: number;
  bottom: number;
}>;

export type PositionAnchoredPopoverOptions = Readonly<{
  preferredPlacement: "above" | "below";
  fallbackWidth?: number;
  fallbackHeight?: number;
  margin?: number;
  gap?: number;
  hideWhenAnchorOffscreen?: boolean;
}>;

/**
 * Position a `position: fixed` popover horizontally centered on `anchorRect`
 * without resetting to flow layout or moving viewport scroll. Returns `false`
 * when `hideWhenAnchorOffscreen` is enabled and `anchorRect` is completely
 * outside the viewport.
 */
export function positionAnchoredPopover(
  el: HTMLElement,
  anchorRect: AnchoredPopoverRect,
  options: PositionAnchoredPopoverOptions,
): boolean {
  const win = el.ownerDocument.defaultView;
  const vv = win?.visualViewport;
  const vw = vv?.width ?? win?.innerWidth ?? 1024;
  const vh = vv?.height ?? win?.innerHeight ?? 768;
  const margin = options.margin ?? 10;
  const gap = options.gap ?? 8;

  if (
    options.hideWhenAnchorOffscreen
    && (anchorRect.bottom < 0 || anchorRect.top > vh || anchorRect.right < 0 || anchorRect.left > vw)
  ) {
    return false;
  }

  el.style.position = "fixed";
  const measured = el.getBoundingClientRect();
  const width = measured.width || options.fallbackWidth || 240;
  const height = measured.height || options.fallbackHeight || 48;

  const centerX = (anchorRect.left + anchorRect.right) / 2;
  const left = Math.max(margin, Math.min(Math.max(margin, vw - width - margin), Math.round(centerX - width / 2)));

  let top = options.preferredPlacement === "above"
    ? Math.round(anchorRect.top - height - gap)
    : Math.round(anchorRect.bottom + gap);

  if (options.preferredPlacement === "above") {
    if (top < margin) {
      top = Math.round(anchorRect.bottom + gap);
    }
    if (top + height > vh - margin) {
      top = Math.round(anchorRect.top - height - gap);
    }
  } else {
    if (top + height > vh - margin) {
      top = Math.round(anchorRect.top - height - gap);
    }
    if (top < margin) {
      top = Math.round(anchorRect.bottom + gap);
    }
  }

  top = Math.max(margin, Math.min(Math.max(margin, vh - height - margin), top));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  return true;
}
