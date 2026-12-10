import { afterEach, expect, it, vi } from "vitest";
import { desktop, type DesktopMenuActions } from "../src/desktop";

class MenuItem {
  checked?: boolean;
  label?: string;
  submenu?: Menu;
  click?: () => void;
  enabled?: boolean;
  modifiers?: string;
  constructor(options: Record<string, unknown>) { Object.assign(this, options); }
}
class Menu {
  items: MenuItem[] = [];
  append(item: MenuItem) { this.items.push(item); }
  insert(item: MenuItem, index: number) { this.items.splice(index, 0, item); }
  createMacBuiltin = vi.fn(() => {
    for (const label of ["Markora", "Edit", "Window"]) this.append(new MenuItem({ label, submenu: new Menu() }));
  });
}

function menuActions(overrides: Partial<DesktopMenuActions> = {}): DesktopMenuActions {
  return {
    newDocument: vi.fn(), openDocument: vi.fn(), openFolder: vi.fn(), quickOpen: vi.fn(),
    saveDocument: vi.fn(), saveDocumentAs: vi.fn(),
    exportPdf: vi.fn(), exportHtml: vi.fn(), canExport: true,
    undo: vi.fn(), canUndo: true, redo: vi.fn(), canRedo: false,
    find: vi.fn(), copyMarkdown: vi.fn(), pastePlainText: vi.fn(), canFormat: true,
    toggleBold: vi.fn(), toggleItalic: vi.fn(), toggleStrike: vi.fn(), toggleCode: vi.fn(),
    setParagraph: vi.fn(), setHeading: vi.fn(), toggleBlockquote: vi.fn(), setCodeBlock: vi.fn(),
    toggleBulletList: vi.fn(), toggleOrderedList: vi.fn(), toggleTaskList: vi.fn(),
    insertAlert: vi.fn(), insertTable: vi.fn(), insertHorizontalRule: vi.fn(), insertFrontmatter: vi.fn(),
    insertMath: vi.fn(), canInsertMath: true, insertLink: vi.fn(), canInsertLink: true,
    toggleSidebar: vi.fn(), toggleSourceMode: vi.fn(), toggleFocusMode: vi.fn(),
    typewriterMode: false, toggleTypewriterMode: vi.fn(),
    showPreferences: vi.fn(), showShortcuts: vi.fn(),
    zoomIn: vi.fn(), zoomOut: vi.fn(), zoomReset: vi.fn(),
    themes: [], theme: "night", setTheme: vi.fn(),
    ...overrides,
  };
}

afterEach(() => { delete window.nw; });

it.each(["win32", "darwin"])("keeps native theme selection and its checkmark consistent on %s", platform => {
  const nativeWindow = { menu: null as Menu | null };
  window.nw = {
    Menu, MenuItem, Window: { get: () => nativeWindow }, process: { platform },
  } as unknown as NonNullable<Window["nw"]>;
  const actions = menuActions({
    themes: [{ id: "newsprint", label: "Newsprint" }, { id: "night", label: "Night" }],
    theme: "newsprint",
  });
  desktop.installMenu(actions);
  const items = nativeWindow.menu!.items.find(item => item.label === "Themes")!.submenu!.items;
  expect(items.map(item => item.checked)).toEqual([true, false]);
  // NW.js toggles a checkbox before dispatching its callback, including an already selected one.
  items[0].checked = false;
  items[0].click!();
  expect(items[0].checked).toBe(true);
  expect(actions.setTheme).toHaveBeenLastCalledWith("newsprint");
  items[1].checked = true;
  items[1].click!();
  expect(actions.setTheme).toHaveBeenLastCalledWith("night");
  desktop.installMenu({ ...actions, theme: "night" });
  const selected = nativeWindow.menu!.items.find(item => item.label === "Themes")!.submenu!.items;
  expect(selected.map(item => item.checked)).toEqual([false, true]);
});

it.each(["win32", "darwin"])("installs File, Edit, Paragraph, Format, Insert, View and Themes menus on %s", platform => {
  const nativeWindow = { menu: null as Menu | null };
  window.nw = {
    Menu, MenuItem, Window: { get: () => nativeWindow }, process: { platform },
  } as unknown as NonNullable<Window["nw"]>;
  const actions = menuActions();
  desktop.installMenu(actions);
  expect(nativeWindow.menu!.items.map(item => item.label)).toEqual(platform === "darwin"
    ? ["Markora", "File", "Edit", "Paragraph", "Format", "Insert", "View", "Window", "Themes"]
    : ["File", "Edit", "Paragraph", "Format", "Insert", "View", "Themes"]);

  const insertItems = nativeWindow.menu!.items.find(item => item.label === "Insert")!.submenu!.items;
  const math = () => nativeWindow.menu!.items.find(item => item.label === "Insert")!.submenu!.items[0];
  expect(math().label).toBe("Math");
  expect(math().modifiers).toBe(platform === "darwin" ? "cmd-shift" : "ctrl-shift");
  math().click!();
  expect(actions.insertMath).toHaveBeenCalledOnce();
  expect(insertItems.map(item => item.label)).toEqual(["Math", "Link…", "Table…", "Horizontal Rule", "YAML Front Matter"]);
  insertItems[1].click!();
  expect(actions.insertLink).toHaveBeenCalledOnce();
  insertItems[2].click!();
  expect(actions.insertTable).toHaveBeenCalledOnce();
  insertItems[4].click!();
  expect(actions.insertFrontmatter).toHaveBeenCalledOnce();

  const paragraphItems = nativeWindow.menu!.items.find(item => item.label === "Paragraph")!.submenu!.items;
  paragraphItems.find(item => item.label === "Heading 2")!.click!();
  expect(actions.setHeading).toHaveBeenCalledWith(2);
  const alertsSubmenu = paragraphItems.find(item => item.label === "Alert")!.submenu!.items;
  alertsSubmenu.find(item => item.label === "Warning")!.click!();
  expect(actions.insertAlert).toHaveBeenCalledWith("warning");

  const formatItems = nativeWindow.menu!.items.find(item => item.label === "Format")!.submenu!.items;
  formatItems.find(item => item.label === "Bold")!.click!();
  expect(actions.toggleBold).toHaveBeenCalledOnce();

  const viewItems = nativeWindow.menu!.items.find(item => item.label === "View")!.submenu!.items;
  viewItems.find(item => item.label === "Focus Mode")!.click!();
  expect(actions.toggleFocusMode).toHaveBeenCalledOnce();
  viewItems.find(item => item.label === "Typewriter Mode")!.click!();
  expect(actions.toggleTypewriterMode).toHaveBeenCalledOnce();
  viewItems.find(item => item.label === "Keyboard Shortcuts")!.click!();
  expect(actions.showShortcuts).toHaveBeenCalledOnce();
  viewItems.find(item => item.label === "Zoom In")!.click!();
  expect(actions.zoomIn).toHaveBeenCalledOnce();

  const file = () => nativeWindow.menu!.items.find(item => item.label === "File")!.submenu!;
  expect(file().items.find(item => item.label === "Save")!.modifiers).toBe(platform === "darwin" ? "cmd" : "ctrl");
  file().items.find(item => item.label === "Open Folder…")!.click!();
  expect(actions.openFolder).toHaveBeenCalledOnce();
  file().items.find(item => item.label === "Quick Open…")!.click!();
  expect(actions.quickOpen).toHaveBeenCalledOnce();
  file().items.find(item => item.label === "Preferences…")!.click!();
  expect(actions.showPreferences).toHaveBeenCalledOnce();

  const exports = () => file().items.find(item => item.label === "Export")!.submenu!.items;
  expect(exports().map(item => [item.label, item.enabled])).toEqual([["PDF…", true], ["HTML…", true]]);
  exports()[0].click!();
  expect(actions.exportPdf).toHaveBeenCalledOnce();
  expect(actions.exportHtml).not.toHaveBeenCalled();
  exports()[1].click!();
  expect(actions.exportHtml).toHaveBeenCalledOnce();
  desktop.installMenu({ ...actions, canExport: false, canInsertMath: false, canFormat: false });
  expect(math().enabled).toBe(false);
  expect(exports().map(item => item.enabled)).toEqual([false, false]);
});
