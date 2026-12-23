import { getOverlayPortalRoot, syncOverlayTheme } from "../overlayTheme";
import {
  resolveMentionHandle,
  sanitizeMentionAvatarUrl,
  sanitizeMentionColor,
  type MentionActiveState,
  type MentionItem,
  type MentionMenuRenderer,
} from "./types";

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getInitials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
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
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.42 ? "#111827" : "#ffffff";
}

function hashColor(seed: string): string {
  const palette = ["#2563eb", "#7c3aed", "#0d9488", "#db2777", "#d97706", "#0284c7", "#059669"];
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return palette[Math.abs(h) % palette.length]!;
}

/**
 * Shared floating `@mention` picker renderer used by both the ProseMirror
 * editor extension (`createMentionsExtension`) and comment `<textarea>`/`<input>`
 * autocomplete (`attachMentionAutocomplete`).
 */
export function createDefaultMentionMenuRenderer(options: Readonly<{
  anchorElement: HTMLElement;
  portalRoot?: HTMLElement | ShadowRoot;
  emptyMessage?: string | null;
  ariaLabel?: string;
}>): MentionMenuRenderer {
  const ariaLabel = options.ariaLabel ?? "Mentions";
  let menuEl: HTMLDivElement | null = null;
  let lastItemsRef: readonly MentionItem[] | null = null;
  let lastLoading = false;
  let lastActiveIndex = -1;
  let optionEls: HTMLButtonElement[] = [];

  const teardown = () => {
    menuEl?.remove();
    menuEl = null;
    lastItemsRef = null;
    lastLoading = false;
    lastActiveIndex = -1;
    optionEls = [];
  };

  const positionMenu = (el: HTMLElement, coords: MentionActiveState["coords"]) => {
    const win = el.ownerDocument.defaultView;
    const vw = win?.innerWidth ?? 1024;
    const vh = win?.innerHeight ?? 768;
    const margin = 10;

    el.style.position = "fixed";
    el.style.left = "0px";
    el.style.top = "0px";
    const rect = el.getBoundingClientRect();
    const width = rect.width || 248;
    const height = rect.height || 180;

    const left = clamp(Math.round(coords.left), margin, Math.max(margin, vw - width - margin));
    let top = Math.round(coords.bottom + 6);
    if (top + height > vh - margin) {
      const above = Math.round(coords.top - height - 6);
      if (above >= margin) {
        top = above;
      } else {
        top = clamp(top, margin, Math.max(margin, vh - height - margin));
      }
    }

    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  };

  return (props) => {
    const state = props.state;
    if (!state) {
      teardown();
      return teardown;
    }

    if (!state.loading && state.items.length === 0 && !options.emptyMessage) {
      teardown();
      return teardown;
    }

    const ownerDoc = options.anchorElement.ownerDocument;
    const portal = options.portalRoot ?? getOverlayPortalRoot(options.anchorElement, ownerDoc);

    if (!menuEl) {
      menuEl = ownerDoc.createElement("div");
      menuEl.className = "mdw-mention-menu";
      menuEl.setAttribute("role", "listbox");
      menuEl.setAttribute("aria-label", ariaLabel);
      menuEl.addEventListener("mousedown", (event) => {
        // Keep focus & selection intact inside the editor or textarea.
        event.preventDefault();
      });
      portal.append(menuEl);
    }

    syncOverlayTheme(menuEl, options.anchorElement);

    // Avoid rebuilding option DOM on pure ArrowUp/ArrowDown activeIndex updates.
    if (lastItemsRef !== state.items || lastLoading !== state.loading) {
      lastItemsRef = state.items;
      lastLoading = state.loading;
      optionEls = [];
      menuEl.replaceChildren();

      if (state.loading && state.items.length === 0) {
        const loadingEl = ownerDoc.createElement("div");
        loadingEl.className = "mdw-mention-menu__empty";
        loadingEl.textContent = "Searching…";
        menuEl.append(loadingEl);
      } else if (state.items.length === 0) {
        const emptyEl = ownerDoc.createElement("div");
        emptyEl.className = "mdw-mention-menu__empty";
        emptyEl.textContent = options.emptyMessage ?? "No matches";
        menuEl.append(emptyEl);
      } else {
        state.items.forEach((item, index) => {
          const btn = ownerDoc.createElement("button");
          btn.type = "button";
          btn.className = "mdw-mention-menu__item";
          btn.setAttribute("role", "option");
          btn.dataset.mdwMentionOption = item.id;

          const avatarUrl = sanitizeMentionAvatarUrl(item.avatarUrl);
          const avatar = ownerDoc.createElement("span");
          avatar.className = "mdw-mention-menu__avatar";
          if (avatarUrl) {
            const img = ownerDoc.createElement("img");
            img.src = avatarUrl;
            img.alt = "";
            img.className = "mdw-mention-menu__avatar-img";
            avatar.append(img);
          } else {
            const bg = sanitizeMentionColor(item.color) ?? hashColor(item.id || item.label);
            avatar.style.background = bg;
            avatar.style.color = pickContrastText(bg);
            avatar.textContent = getInitials(item.label);
          }

          const meta = ownerDoc.createElement("span");
          meta.className = "mdw-mention-menu__meta";

          const primaryRow = ownerDoc.createElement("span");
          primaryRow.className = "mdw-mention-menu__primary";

          const labelEl = ownerDoc.createElement("span");
          labelEl.className = "mdw-mention-menu__label";
          labelEl.textContent = item.label;

          const handleEl = ownerDoc.createElement("span");
          handleEl.className = "mdw-mention-menu__handle";
          handleEl.textContent = `${state.trigger}${resolveMentionHandle(item)}`;

          primaryRow.append(labelEl, handleEl);
          meta.append(primaryRow);

          if (item.description) {
            const descEl = ownerDoc.createElement("span");
            descEl.className = "mdw-mention-menu__desc";
            descEl.textContent = item.description;
            meta.append(descEl);
          }

          btn.append(avatar, meta);
          btn.addEventListener("mouseenter", () => {
            props.setActiveIndex(index);
          });
          btn.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            props.select(item);
          });

          optionEls.push(btn);
          menuEl!.append(btn);
        });
      }
    }

    const activeChanged = state.activeIndex !== lastActiveIndex;
    lastActiveIndex = state.activeIndex;
    optionEls.forEach((btn, idx) => {
      const selected = idx === state.activeIndex;
      btn.setAttribute("aria-selected", String(selected));
      btn.dataset.active = selected ? "true" : "false";
      if (selected && activeChanged) {
        btn.scrollIntoView?.({ block: "nearest" });
      }
    });

    positionMenu(menuEl, state.coords);
    return teardown;
  };
}
