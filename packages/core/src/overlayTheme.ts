/**
 * Shared overlay theming, Shadow DOM containment, and portal helpers used by
 * Markora's floating popovers (`markora/slash` and `markora/alerts`).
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
