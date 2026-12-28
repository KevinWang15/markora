import { createFloatingListboxController } from "../floatingListbox";
import { createSlashCommandIcon } from "./icons";
import type {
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
 * Built on the shared `createFloatingListboxController` so arrow-key selection,
 * pointer-motion gating, container-only scrolling, RTL positioning, and theme
 * inheritance stay consistent across all Markora autocomplete menus.
 */
export function createDefaultSlashMenuRenderer(options: Readonly<{
  ownerDocument: Document;
  hostElement: HTMLElement;
  portalRoot?: HTMLElement | ShadowRoot;
  ariaLabel: string;
  emptyMessage: string | null;
}>): SlashCommandMenuRenderer {
  const listbox = createFloatingListboxController<SlashCommandItem>({
    ownerDocument: options.ownerDocument,
    hostElement: options.hostElement,
    portalRoot: options.portalRoot,
    menuClassName: "mdw-slash-menu",
    itemSelector: ".mdw-slash-item",
    ariaLabel: options.ariaLabel,
    position: { minWidth: 224, fallbackWidth: 240, maxHeight: 320 },
  });

  let renderedItems: readonly SlashCommandItem[] | null = null;
  let renderedShowGroups: boolean | null = null;
  let renderedFilter = "";

  const teardownMenu = () => {
    listbox.teardown();
    renderedItems = null;
    renderedShowGroups = null;
    renderedFilter = "";
  };

  return ({ state, editor, select, setActiveIndex }) => {
    listbox.setHandlers({ select, setActiveIndex });

    if (!state || (state.blockPos === undefined && state.items.length === 0 && !options.emptyMessage)) {
      teardownMenu();
      return;
    }

    const el = listbox.ensureElement();
    listbox.syncTheme();

    const filter = state.blockPos === undefined ? "" : state.query;
    const filterChanged = filter !== renderedFilter;
    renderedFilter = filter;
    if (state.items.length === 0) {
      if (renderedItems === null || renderedItems.length > 0 || filterChanged) {
        el.replaceChildren();
        const empty = options.ownerDocument.createElement("div");
        empty.className = "mdw-slash-empty";
        empty.textContent = options.emptyMessage ?? (filter ? `No matches for “${filter}”` : "No commands available");
        el.append(empty);
        renderedItems = [];
        renderedShowGroups = null;
        listbox.setRendered([], []);
      }
      listbox.position(state.coords);
      return teardownMenu;
    }

    const showGroups = state.query.trim().length === 0;
    const needsRebuild =
      filterChanged
      || renderedShowGroups !== showGroups
      || !sameRenderedItemList(renderedItems, state.items);

    if (needsRebuild) {
      el.replaceChildren();
      if (filter) {
        const query = options.ownerDocument.createElement("div");
        query.className = "mdw-slash-group-label";
        query.textContent = filter;
        el.append(query);
      }
      const buttons: HTMLButtonElement[] = [];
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

        buttons.push(btn);
        el.append(btn);
      });

      renderedItems = state.items;
      renderedShowGroups = showGroups;
      listbox.setRendered(state.items, buttons, true);
    } else {
      // Refresh dynamic enabled states & live item references without rebuilding DOM.
      renderedItems = state.items;
      const buttons = listbox.getButtons();
      listbox.setRendered(state.items, [...buttons], false);
      state.items.forEach((item, index) => {
        const btn = buttons[index];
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

    listbox.position(state.coords);
    listbox.applyActiveIndex(state.activeIndex);

    return teardownMenu;
  };
}
