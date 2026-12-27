import { createFloatingListboxController } from "../floatingListbox";
import {
  resolveMentionHandle,
  sanitizeMentionAvatarUrl,
  sanitizeMentionColor,
  type MentionItem,
  type MentionMenuRenderer,
} from "./types";

let nextMenuId = 0;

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

function sameMentionItems(
  left: readonly MentionItem[] | null,
  right: readonly MentionItem[],
): boolean {
  if (!left || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a.id !== b.id
      || a.handle !== b.handle
      || a.label !== b.label
      || a.description !== b.description
      || a.color !== b.color
      || a.avatarUrl !== b.avatarUrl
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Shared floating `@mention` picker renderer used by both the ProseMirror
 * editor extension (`createMentionsExtension`) and comment `<textarea>`/`<input>`
 * autocomplete (`attachMentionAutocomplete`).
 *
 * Built on `createFloatingListboxController` so arrow-key selection,
 * pointer-motion gating, container-only scrolling (zero page scroll jump),
 * RTL positioning, and theme inheritance match `markora/slash`.
 */
export function createDefaultMentionMenuRenderer(options: Readonly<{
  anchorElement: HTMLElement;
  portalRoot?: HTMLElement | ShadowRoot;
  emptyMessage?: string | null;
  ariaLabel?: string;
}>): MentionMenuRenderer {
  const ownerDoc = options.anchorElement.ownerDocument;
  const listbox = createFloatingListboxController<MentionItem>({
    ownerDocument: ownerDoc,
    hostElement: options.anchorElement,
    portalRoot: options.portalRoot,
    menuClassName: "mdw-mention-menu",
    itemSelector: ".mdw-mention-menu__item",
    ariaLabel: options.ariaLabel ?? "Mentions",
    position: { minWidth: 240, fallbackWidth: 264, maxHeight: 268 },
  });

  const anchor = options.anchorElement;
  const menuId = "mdw-mentions-" + ++nextMenuId;
  let lastItems: readonly MentionItem[] | null = null;
  let lastLoading = false;
  let lastMessage: string | undefined;
  let lastTrigger: string | null = null;

  const teardown = () => {
    if (anchor.getAttribute("aria-controls") === menuId) {
      anchor.removeAttribute("aria-controls");
      anchor.removeAttribute("aria-activedescendant");
    }
    listbox.teardown();
    lastItems = null;
    lastLoading = false;
    lastTrigger = null;
  };

  return (props) => {
    listbox.setHandlers({
      select: props.select,
      setActiveIndex: props.setActiveIndex,
    });

    const state = props.state;
    if (!state) {
      teardown();
      return teardown;
    }

    if (!state.loading && state.items.length === 0 && !state.message && !options.emptyMessage) {
      teardown();
      return teardown;
    }

    const menuEl = listbox.ensureElement();
    menuEl.id = menuId;
    menuEl.setAttribute("aria-busy", String(state.loading));
    anchor.setAttribute("aria-controls", menuId);
    listbox.syncTheme();

    const needsRebuild =
      lastLoading !== state.loading
      || lastMessage !== state.message
      || lastTrigger !== state.trigger
      || !sameMentionItems(lastItems, state.items);

    if (needsRebuild) {
      lastItems = state.items;
      lastLoading = state.loading;
      lastMessage = state.message;
      lastTrigger = state.trigger;
      menuEl.replaceChildren();
      const buttons: HTMLButtonElement[] = [];

      if (state.items.length === 0) {
        const status = ownerDoc.createElement("div");
        status.className = "mdw-mention-menu__empty";
        status.setAttribute("role", "status");
        status.textContent = state.loading ? "Searching…" : state.message ?? options.emptyMessage ?? "No matches";
        menuEl.append(status);
      } else {
        state.items.forEach((item) => {
          const btn = ownerDoc.createElement("button");
          btn.type = "button";
          btn.id = menuId + "-" + buttons.length;
          btn.tabIndex = -1;
          btn.className = "mdw-mention-menu__item";
          btn.setAttribute("role", "option");
          btn.setAttribute("aria-selected", "false");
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
          buttons.push(btn);
          menuEl.append(btn);
        });
      }

      listbox.setRendered(state.items, buttons, true);
    } else {
      listbox.setRendered(state.items, [...listbox.getButtons()], false);
    }

    listbox.position(state.coords);
    listbox.applyActiveIndex(state.activeIndex);
    const active = listbox.getButtons()[state.activeIndex];
    if (active) anchor.setAttribute("aria-activedescendant", active.id);
    else anchor.removeAttribute("aria-activedescendant");
    return teardown;
  };
}
