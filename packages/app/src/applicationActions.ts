import type { ContextMenuItem } from "markora-ui";

export type ApplicationActionId =
  | "new"
  | "newWindow"
  | "open"
  | "openFolder"
  | "quickOpen"
  | "commandPalette"
  | "save"
  | "saveAs"
  | "undo"
  | "redo"
  | "exportHtml"
  | "exportPdf"
  | "math"
  | "search"
  | "source"
  | "sidebar"
  | "toolbar"
  | "focus"
  | "typewriter"
  | "splitRight"
  | "splitDown"
  | "toggleZoomPane"
  | "focusNextPane"
  | "focusPreviousPane"
  | "link"
  | "table"
  | "horizontalRule"
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "heading4"
  | "heading5"
  | "heading6"
  | "blockquote"
  | "codeBlock"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "copyMarkdown"
  | "preferences"
  | "shortcuts"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset"
  | "closeTab"
  | "nextTab"
  | "previousTab"
  | "findInFolder";

export type ApplicationAction = Readonly<{
  enabled(): boolean;
  run(): void | Promise<void>;
}>;
export type ApplicationActionBindings = Readonly<
  Record<ApplicationActionId, ApplicationAction>
>;

/** Stable callbacks for all host command surfaces. Availability is read at execution
 * time, including for native menu callbacks installed before the latest render. */
export function createApplicationActions(
  getBindings: () => ApplicationActionBindings,
  canExecute: () => boolean = () => true,
) {
  const can = (id: ApplicationActionId) => getBindings()[id].enabled();
  const run = (id: ApplicationActionId) => {
    const action = getBindings()[id];
    if (!canExecute() || !action.enabled()) return false;
    return action.run();
  };
  const bindHistoryMenu = (
    items: readonly ContextMenuItem[],
  ): readonly ContextMenuItem[] =>
    items.map((item) => {
      if (item.type === "submenu")
        return { ...item, items: bindHistoryMenu(item.items) };
      if (item.type !== "action") return item;
      const id =
        item.id === "history.undo"
          ? "undo"
          : item.id === "history.redo"
            ? "redo"
            : null;
      return id ? { ...item, enabled: can(id), run: () => run(id) } : item;
    });
  return { can, run, bindHistoryMenu };
}

/** Rich-formatting actions that should only claim shortcuts when focused in rich text. */
export const RICH_ONLY_ACTIONS: ReadonlySet<ApplicationActionId> = new Set([
  "paragraph",
  "heading1",
  "heading2",
  "heading3",
  "heading4",
  "heading5",
  "heading6",
  "blockquote",
  "codeBlock",
  "bulletList",
  "orderedList",
  "taskList",
  "table",
  "horizontalRule",
  "copyMarkdown",
]);

/** Match only supported modifier combinations. The host supplies editing-surface
 * ownership so an input or dialog keeps its own Undo/Redo and typing behavior. */
export function matchApplicationShortcut(
  event: Pick<
    KeyboardEvent,
    | "key"
    | "code"
    | "ctrlKey"
    | "metaKey"
    | "altKey"
    | "shiftKey"
    | "isComposing"
  >,
  ownsHistory: boolean,
): ApplicationActionId | null {
  if (event.isComposing || !(event.ctrlKey || event.metaKey))
    return null;
  const key = event.key.toLowerCase();
  if (event.altKey) {
    if (event.shiftKey) return null;
    if (key === "\\" || event.code === "Backslash") return "splitDown";
    if (event.key === "ArrowRight") return "focusNextPane";
    if (event.key === "ArrowLeft") return "focusPreviousPane";
    if (ownsHistory && (key === "0" || event.code === "Digit0")) return "paragraph";
    return null;
  }
  if (event.key === "Tab" && event.ctrlKey) return event.shiftKey ? "previousTab" : "nextTab";
  if (event.key === "PageDown" && !event.shiftKey) return "nextTab";
  if (event.key === "PageUp" && !event.shiftKey) return "previousTab";
  if (ownsHistory && (key === "z" || (key === "y" && !event.shiftKey))) {
    return key === "y" || event.shiftKey ? "redo" : "undo";
  }
  if (event.shiftKey) {
    if (key === "n") return "newWindow";
    if (key === "p") return "commandPalette";
    if (event.key === "Enter") return "toggleZoomPane";
    if (key === "s") return "saveAs";
    if (key === "o") return "openFolder";
    if (key === "m") return "math";
    if (key === "f") return "focus";
    if (key === "h") return "findInFolder";
    if (key === "\\" || key === "|" || event.code === "Backslash" || key === "b") return "sidebar";
    if (key === "?" || event.code === "Slash") return "shortcuts";
    if (key === "+" || event.code === "Equal" || event.code === "NumpadAdd") return "zoomIn";
    if (key === "_" || event.code === "Minus" || event.code === "NumpadSubtract") return "zoomOut";
    if (key === "0" || key === ")" || event.code === "Digit0" || event.code === "Numpad0") return "zoomReset";
    if (ownsHistory) {
      if (key === "q") return "blockquote";
      if (key === "k") return "codeBlock";
      if (key === "]" || key === "}" || event.code === "BracketRight") return "bulletList";
      if (key === "[" || key === "{" || event.code === "BracketLeft") return "orderedList";
      if (key === "l") return "taskList";
      if (key === "c") return "copyMarkdown";
    }
    return null;
  }
  if (event.code === "Slash" || key === "/") return "source";
  if (event.code === "Backslash" || key === "\\") return "splitRight";
  if (event.code === "Equal" || event.code === "NumpadAdd") return "zoomIn";
  if (event.code === "Minus" || event.code === "NumpadSubtract") return "zoomOut";
  if (event.code === "Digit0" || event.code === "Numpad0") return "zoomReset";
  switch (key) {
    case "=":
    case "+":
      return "zoomIn";
    case "-":
      return "zoomOut";
    case "0":
      return "zoomReset";
    case "k":
      return "link";
    case "p":
      return "quickOpen";
    case ",":
      return "preferences";
    case "n":
      return "new";
    case "o":
      return "open";
    case "s":
      return "save";
    case "w":
      return "closeTab";
    case "f":
    case "h":
      return "search";
    default:
      break;
  }
  if (ownsHistory) {
    switch (key) {
      case "1":
        return "heading1";
      case "2":
        return "heading2";
      case "3":
        return "heading3";
      case "4":
        return "heading4";
      case "5":
        return "heading5";
      case "6":
        return "heading6";
      case "t":
        return "table";
      default:
        return null;
    }
  }
  return null;
}
