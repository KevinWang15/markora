import { getOverlayPortalRoot, syncOverlayTheme } from "../overlayTheme";
import { createSlashCommandIcon } from "./icons";
import type {
  SlashCommandActiveState,
  SlashCommandItem,
  SlashCommandMenuRenderer,
} from "./index";

function sameRenderedItemList(
  left: readonly SlashCommandItem[] | null,
  right: readonly SlashCommandItem[],
): boolean {
  if (!left || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a.id !== b.id
      || a.label !== b.label
      || a.description !== b.description
      || a.shortcut !== b.shortcut
      || a.group !== b.group
      || a.icon !== b.icon
      || a.tone !== b.tone
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Default floating popover renderer for `markora/slash`.
 *
 * Updates active highlight in O(1) without rebuilding item DOM on arrow-key
 * navigation, gates hover activation on actual pointer movement so a stationary
 * mouse never fights keyboard selection, and inherits Markora theme attributes.
 */
export function createDefaultSlashMenuRenderer(options: Readonly<{
  ownerDocument: Document;
  hostElement: HTMLElement;
  portalRoot?: HTMLElement | ShadowRoot;
  ariaLabel: string;
  emptyMessage: string | null;
}>): SlashCommandMenuRenderer {
  let menuEl: HTMLDivElement | null = null;
  let renderedItems: readonly SlashCommandItem[] | null = null;
  let renderedShowGroups: boolean | null = null;
  let renderedButtons: HTMLButtonElement[] = [];
  let renderedActiveIndex = -1;
  let lastPointerX = -1;
  let lastPointerY = -1;
  let currentSelect: ((item: SlashCommandItem) => void) | null = null;
  let currentSetActiveIndex: ((index: number) => void) | null = null;

  const teardownMenu = () => {
    menuEl?.remove();
    menuEl = null;
    renderedItems = null;
    renderedShowGroups = null;
    renderedButtons = [];
    renderedActiveIndex = -1;
    lastPointerX = -1;
    lastPointerY = -1;
  };

  const ensureMenu = () => {
    if (menuEl) return menuEl;
    const el = options.ownerDocument.createElement("div");
    el.className = "mdw-slash-menu";
    el.setAttribute("role", "listbox");
    el.setAttribute("aria-label", options.ariaLabel);
    el.addEventListener("mousedown", (event) => {
      // Keep ProseMirror focus/selection intact while clicking a command.
      event.preventDefault();
    });
    el.addEventListener("pointermove", (event) => {
      // Only let real pointer motion change the active item, so a stationary
      // cursor never fights ArrowUp/ArrowDown navigation (even while scrolling).
      if (event.clientX === lastPointerX && event.clientY === lastPointerY) return;
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      const target = typeof (event.target as Element | null)?.closest === "function"
        ? (event.target as Element).closest<HTMLButtonElement>(".mdw-slash-item")
        : null;
      if (!target || target.disabled) return;
      const idx = renderedButtons.indexOf(target);
      if (idx >= 0 && idx !== renderedActiveIndex) {
        currentSetActiveIndex?.(idx);
      }
    });
    el.addEventListener("click", (event) => {
      const target = typeof (event.target as Element | null)?.closest === "function"
        ? (event.target as Element).closest<HTMLButtonElement>(".mdw-slash-item")
        : null;
      if (!target || target.disabled || !renderedItems) return;
      const idx = renderedButtons.indexOf(target);
      const item = idx >= 0 ? renderedItems[idx] : undefined;
      if (item) {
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

  const positionMenu = (
    el: HTMLDivElement,
    coords: SlashCommandActiveState["coords"],
  ) => {
    const win = options.ownerDocument.defaultView;
    const vv = win?.visualViewport;
    const viewportW = vv?.width ?? win?.innerWidth ?? 1024;
    const viewportH = vv?.height ?? win?.innerHeight ?? 768;
    const rect = el.getBoundingClientRect();
    const menuWidth = Math.max(224, rect.width || 240);
    const menuHeight = Math.min(320, rect.height || 260);
    const isRtl = el.dir === "rtl";
    const anchorX = isRtl ? coords.right - menuWidth : coords.left;
    const left = Math.max(10, Math.min(viewportW - menuWidth - 10, Math.round(anchorX)));
    const spaceBelow = viewportH - coords.bottom - 10;
    const spaceAbove = coords.top - 10;
    const placeAbove = spaceBelow < menuHeight && spaceAbove > spaceBelow;

    el.style.left = `${left}px`;
    if (placeAbove) {
      el.dataset.above = "true";
      el.style.top = "";
      el.style.bottom = `${Math.max(10, Math.round(viewportH - coords.top + 6))}px`;
      el.style.maxHeight = `${Math.max(120, Math.min(320, Math.floor(spaceAbove - 6)))}px`;
    } else {
      delete el.dataset.above;
      el.style.bottom = "";
      el.style.top = `${Math.round(coords.bottom + 6)}px`;
      el.style.maxHeight = `${Math.max(120, Math.min(320, Math.floor(spaceBelow - 6)))}px`;
    }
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
      if (menuEl && menuEl.clientHeight > 0) {
        const itemTop = nextBtn.offsetTop;
        const itemBottom = itemTop + nextBtn.offsetHeight;
        const pad = 6;
        if (itemTop - pad < menuEl.scrollTop) {
          menuEl.scrollTop = Math.max(0, itemTop - pad);
        } else if (itemBottom + pad > menuEl.scrollTop + menuEl.clientHeight) {
          menuEl.scrollTop = itemBottom + pad - menuEl.clientHeight;
        }
      } else if (typeof nextBtn.scrollIntoView === "function") {
        nextBtn.scrollIntoView({ block: "nearest" });
      }
    }
    renderedActiveIndex = nextIndex;
  };

  return ({ state, editor, select, setActiveIndex }) => {
    currentSelect = select;
    currentSetActiveIndex = setActiveIndex;

    if (!state || (state.items.length === 0 && !options.emptyMessage)) {
      teardownMenu();
      return;
    }

    const el = ensureMenu();
    syncOverlayTheme(el, options.hostElement);

    if (state.items.length === 0) {
      if (renderedItems === null || renderedItems.length > 0) {
        el.replaceChildren();
        const empty = options.ownerDocument.createElement("div");
        empty.className = "mdw-slash-empty";
        empty.textContent = options.emptyMessage ?? "";
        el.append(empty);
        renderedItems = [];
        renderedShowGroups = null;
        renderedButtons = [];
        renderedActiveIndex = -1;
      }
      positionMenu(el, state.coords);
      return teardownMenu;
    }

    const showGroups = state.query.trim().length === 0;
    const needsRebuild =
      renderedShowGroups !== showGroups
      || !sameRenderedItemList(renderedItems, state.items);

    if (needsRebuild) {
      el.replaceChildren();
      renderedButtons = [];
      renderedActiveIndex = -1;
      let lastGroup: string | null = null;

      state.items.forEach((item) => {
        const group = item.group ?? "";
        if (showGroups && group && group !== lastGroup) {
          const heading = options.ownerDocument.createElement("div");
          heading.className = "mdw-slash-group-label";
          heading.setAttribute("role", "presentation");
          heading.textContent = group;
          el.append(heading);
        }
        lastGroup = group;

        const enabled = item.isEnabled
          ? item.isEnabled({ editor, state: editor.view.state })
          : true;
        const btn = options.ownerDocument.createElement("button");
        btn.type = "button";
        btn.className = "mdw-slash-item";
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", "false");
        btn.dataset.slashId = item.id;
        if (!enabled) {
          btn.disabled = true;
          btn.setAttribute("aria-disabled", "true");
        }

        const iconWrap = options.ownerDocument.createElement("span");
        iconWrap.className = "mdw-slash-icon";
        iconWrap.dataset.tone = item.tone ?? "neutral";
        iconWrap.setAttribute("aria-hidden", "true");
        iconWrap.append(createSlashCommandIcon(options.ownerDocument, item.icon));

        const copy = options.ownerDocument.createElement("span");
        copy.className = "mdw-slash-copy";
        const label = options.ownerDocument.createElement("span");
        label.className = "mdw-slash-label";
        label.textContent = item.label;
        copy.append(label);

        if (item.description) {
          const desc = options.ownerDocument.createElement("span");
          desc.className = "mdw-slash-description";
          desc.textContent = item.description;
          copy.append(desc);
        }

        btn.append(iconWrap, copy);

        if (item.shortcut) {
          const badge = options.ownerDocument.createElement("span");
          badge.className = "mdw-slash-shortcut";
          badge.textContent = item.shortcut;
          btn.append(badge);
        }

        renderedButtons.push(btn);
        el.append(btn);
      });

      renderedItems = state.items;
      renderedShowGroups = showGroups;
    } else {
      // Refresh dynamic enabled states & live item references without rebuilding DOM.
      renderedItems = state.items;
      state.items.forEach((item, index) => {
        const btn = renderedButtons[index];
        if (!btn) return;
        const enabled = item.isEnabled
          ? item.isEnabled({ editor, state: editor.view.state })
          : true;
        btn.disabled = !enabled;
        if (enabled) {
          btn.removeAttribute("aria-disabled");
        } else {
          btn.setAttribute("aria-disabled", "true");
        }
      });
    }

    applyActiveIndex(state.activeIndex);
    positionMenu(el, state.coords);

    return teardownMenu;
  };
}
