import { afterEach, expect, it, vi } from "vitest";
import { buildApplicationMenuTemplate, buildContextMenuTemplate, toElectronAccelerator } from "../electron/menuModel";
import type { MarkoraDesktopBridge, NativeMenuCommand, NativeMenuState } from "../electron/protocol";
import { desktop, type DesktopMenuActions } from "../src/desktop";

function menuActions(overrides: Partial<DesktopMenuActions> = {}): DesktopMenuActions {
  return {
    newDocument: vi.fn(), newWindow: vi.fn(), openDocument: vi.fn(), openFolder: vi.fn(), quickOpen: vi.fn(),
    recentFiles: [], openRecentFile: vi.fn(), clearRecentFiles: vi.fn(),
    saveDocument: vi.fn(), saveDocumentAs: vi.fn(), closeTab: vi.fn(), findInFolder: vi.fn(),
    exportPdf: vi.fn(), exportHtml: vi.fn(), canExport: true,
    undo: vi.fn(), canUndo: true, redo: vi.fn(), canRedo: false,
    find: vi.fn(), copyMarkdown: vi.fn(), pastePlainText: vi.fn(), canFormat: true,
    toggleBold: vi.fn(), toggleItalic: vi.fn(), toggleStrike: vi.fn(), toggleCode: vi.fn(),
    setParagraph: vi.fn(), setHeading: vi.fn(), toggleBlockquote: vi.fn(), setCodeBlock: vi.fn(),
    toggleBulletList: vi.fn(), toggleOrderedList: vi.fn(), toggleTaskList: vi.fn(),
    insertAlert: vi.fn(), insertTable: vi.fn(), insertHorizontalRule: vi.fn(), insertFrontmatter: vi.fn(),
    insertMath: vi.fn(), canInsertMath: true, insertLink: vi.fn(), canInsertLink: true,
    toggleSidebar: vi.fn(), showToolbar: true, toggleToolbar: vi.fn(), toggleSourceMode: vi.fn(), toggleFocusMode: vi.fn(),
    typewriterMode: false, toggleTypewriterMode: vi.fn(),
    splitRight: vi.fn(), splitDown: vi.fn(), toggleZoomPane: vi.fn(),
    focusNextPane: vi.fn(), focusPreviousPane: vi.fn(),
    showPreferences: vi.fn(), showShortcuts: vi.fn(),
    zoomIn: vi.fn(), zoomOut: vi.fn(), zoomReset: vi.fn(),
    themes: [{ id: "newsprint", label: "Newsprint" }, { id: "night", label: "Night" }],
    theme: "newsprint", setTheme: vi.fn(),
    ...overrides,
  };
}

function menuState(overrides: Partial<NativeMenuState> = {}): NativeMenuState {
  return {
    canExport: true, canUndo: true, canRedo: false, canFormat: true,
    canInsertMath: true, canInsertLink: true, showToolbar: true, typewriterMode: false,
    theme: "newsprint",
    themes: [{ id: "newsprint", label: "Newsprint" }, { id: "night", label: "Night" }],
    recentFiles: [
      { name: "guide.md", path: "/docs/a/guide.md" },
      { name: "guide.md", path: "/docs/b/guide.md" },
      { name: "notes.md", path: "/docs/notes.md" },
    ],
    ...overrides,
  };
}

afterEach(() => { delete window.markoraDesktop; });

it.each([false, true])("builds full native menubar template for isMac=%s", (isMac) => {
  const sent: NativeMenuCommand[] = [];
  const template = buildApplicationMenuTemplate(menuState(), isMac, (command) => sent.push(command));
  expect(template.map((entry) => entry.label)).toEqual(
    isMac
      ? ["Markora", "File", "Edit", "Paragraph", "Format", "Insert", "View", "Window", "Themes"]
      : ["File", "Edit", "Paragraph", "Format", "Insert", "View", "Themes"],
  );

  const themes = template.find((entry) => entry.label === "Themes")!.submenu as Electron.MenuItemConstructorOptions[];
  expect(themes.map((item) => [item.label, item.type, item.checked])).toEqual([
    ["Newsprint", "radio", true],
    ["Night", "radio", false],
    [undefined, "separator", undefined],
    ["Open Themes Folder…", undefined, undefined],
    ["Reload Custom Themes", undefined, undefined],
  ]);
  themes[1].click!(undefined as never, undefined as never, undefined as never);
  expect(sent).toContainEqual({ kind: "setTheme", themeId: "night" });
  themes[3].click!(undefined as never, undefined as never, undefined as never);
  expect(sent).toContainEqual({ kind: "openThemesFolder" });

  const fileMenu = template.find((entry) => entry.label === "File")!.submenu as Electron.MenuItemConstructorOptions[];
  const recentMenu = fileMenu.find((item) => item.label === "Recent Files")!.submenu as Electron.MenuItemConstructorOptions[];
  expect(recentMenu.map((item) => [item.label ?? "---", item.enabled])).toEqual([
    ["guide.md — a", undefined],
    ["guide.md — b", undefined],
    ["notes.md", undefined],
    ["---", undefined],
    ["Clear List", true],
  ]);
  recentMenu[0].click!(undefined as never, undefined as never, undefined as never);
  expect(sent).toContainEqual({ kind: "openRecentFile", path: "/docs/a/guide.md" });
  recentMenu[4].click!(undefined as never, undefined as never, undefined as never);
  expect(sent).toContainEqual({ kind: "clearRecentFiles" });

  const emptyTemplate = buildApplicationMenuTemplate(menuState({ recentFiles: [] }), isMac, () => {});
  const emptyFileMenu = emptyTemplate.find((entry) => entry.label === "File")!.submenu as Electron.MenuItemConstructorOptions[];
  const emptyRecentMenu = emptyFileMenu.find((item) => item.label === "Recent Files")!.submenu as Electron.MenuItemConstructorOptions[];
  expect(emptyRecentMenu.map((item) => [item.label ?? "---", item.enabled])).toEqual([
    ["No Recent Files", false],
    ["---", undefined],
    ["Clear List", false],
  ]);

  const exportMenu = fileMenu.find((item) => item.label === "Export")!.submenu as Electron.MenuItemConstructorOptions[];
  expect(exportMenu.map((item) => item.label ?? "---")).toEqual([
    "PDF…",
    "HTML…",
    "---",
    "Word (.docx)…",
    "EPUB (.epub)…",
    "LaTeX (.tex)…",
  ]);
  exportMenu[3].click!(undefined as never, undefined as never, undefined as never);
  expect(sent).toContainEqual({ kind: "exportDocx" });

  const insert = template.find((entry) => entry.label === "Insert")!.submenu as Electron.MenuItemConstructorOptions[];
  expect(insert.map((item) => item.label)).toEqual(["Math", "Link…", "Table…", "Horizontal Rule", "YAML Front Matter"]);
  insert[0].click!(undefined as never, undefined as never, undefined as never);
  expect(sent).toContainEqual({ kind: "insertMath" });

  const paragraph = template.find((entry) => entry.label === "Paragraph")!.submenu as Electron.MenuItemConstructorOptions[];
  paragraph.find((item) => item.label === "Heading 2")!.click!(undefined as never, undefined as never, undefined as never);
  expect(sent).toContainEqual({ kind: "setHeading", level: 2 });

  const alerts = paragraph.find((item) => item.label === "Alert")!.submenu as Electron.MenuItemConstructorOptions[];
  alerts.find((item) => item.label === "Warning")!.click!(undefined as never, undefined as never, undefined as never);
  expect(sent).toContainEqual({ kind: "insertAlert", alertKind: "warning" });
});

it("syncs menu state to Electron and routes native menu commands to the latest action callbacks", () => {
  let commandListener: ((command: NativeMenuCommand) => void) | null = null;
  const syncMenu = vi.fn();
  const onMenuCommand = vi.fn((listener: (command: NativeMenuCommand) => void) => {
    commandListener = listener;
    return () => { commandListener = null; };
  });
  window.markoraDesktop = { syncMenu, onMenuCommand } as unknown as MarkoraDesktopBridge;

  const firstUndo = vi.fn();
  const secondUndo = vi.fn();
  const first = menuActions({ undo: firstUndo, canUndo: false });
  desktop.installMenu(first);
  expect(onMenuCommand).toHaveBeenCalledOnce();
  expect(syncMenu).toHaveBeenCalledWith(expect.objectContaining({ canUndo: false, theme: "newsprint" }));

  const second = menuActions({ undo: secondUndo, canUndo: true, theme: "night", typewriterMode: true });
  desktop.installMenu(second);
  // Reuses the existing IPC command listener without re-subscribing.
  expect(onMenuCommand).toHaveBeenCalledOnce();
  expect(syncMenu).toHaveBeenLastCalledWith(expect.objectContaining({ canUndo: true, theme: "night", typewriterMode: true }));

  commandListener!({ kind: "undo" });
  expect(firstUndo).not.toHaveBeenCalled();
  expect(secondUndo).toHaveBeenCalledOnce();

  commandListener!({ kind: "setTheme", themeId: "night" });
  expect(second.setTheme).toHaveBeenCalledWith("night");

  commandListener!({ kind: "openRecentFile", path: "/docs/notes.md" });
  expect(second.openRecentFile).toHaveBeenCalledWith("/docs/notes.md");

  commandListener!({ kind: "clearRecentFiles" });
  expect(second.clearRecentFiles).toHaveBeenCalledOnce();
});

it("converts context menu items and shortcuts to native Electron templates", () => {
  expect(toElectronAccelerator("⌘⇧X")).toBe("Cmd+Shift+X");
  expect(toElectronAccelerator("Ctrl+B")).toBe("Ctrl+B");

  const picked: string[] = [];
  const template = buildContextMenuTemplate([
    { type: "action", id: "format.bold", label: "Bold", shortcut: "Ctrl+B", checked: true },
    { type: "separator" },
    {
      type: "submenu",
      id: "table",
      label: "Table",
      items: [{ type: "action", id: "table.delete", label: "Delete table", enabled: false }],
    },
  ], (id) => picked.push(id));

  expect(template[0]).toMatchObject({ label: "Bold", type: "checkbox", checked: true, accelerator: "Ctrl+B", registerAccelerator: false });
  expect(template[1]).toEqual({ type: "separator" });
  expect((template[2].submenu as Electron.MenuItemConstructorOptions[])[0]).toMatchObject({ label: "Delete table", enabled: false });
  template[0].click!(undefined as never, undefined as never, undefined as never);
  expect(picked).toEqual(["format.bold"]);
});

it("bridges native message boxes and context menus when running in Electron", async () => {
  expect(desktop.showMessageBox({ title: "T", message: "M", buttons: ["OK"] })).toBeNull();
  expect(desktop.showContextMenu([{ type: "action", id: "a", label: "A", run: () => {} }])).toBeNull();

  const showMessageBox = vi.fn().mockResolvedValue(1);
  const showContextMenu = vi.fn().mockResolvedValue("a");
  const stageContextMenu = vi.fn().mockResolvedValue("format.bold");
  window.markoraDesktop = { showMessageBox, showContextMenu, stageContextMenu } as unknown as MarkoraDesktopBridge;

  await expect(desktop.showMessageBox({ title: "Save?", message: "Save?", buttons: ["Save", "Cancel"] })).resolves.toBe(1);
  await expect(desktop.showContextMenu([{ type: "action", id: "a", label: "A", run: () => {} }], 12, 34)).resolves.toBe("a");
  expect(showContextMenu).toHaveBeenCalledWith([{ type: "action", id: "a", label: "A" }], 12, 34);

  const pointerPresentation = desktop.presentEditorContextMenu(
    [{ type: "action", id: "format.bold", label: "Bold", run: () => {} }],
    50,
    60,
    "pointer",
  );
  expect(pointerPresentation).not.toBeNull();
  expect(pointerPresentation && "preventDefault" in pointerPresentation ? pointerPresentation.preventDefault : true).toBe(false);
  await expect(pointerPresentation && "result" in pointerPresentation ? pointerPresentation.result : pointerPresentation).resolves.toBe("format.bold");
  expect(stageContextMenu).toHaveBeenCalledWith([{ type: "action", id: "format.bold", label: "Bold" }], 50, 60);

  await expect(desktop.presentEditorContextMenu(
    [{ type: "action", id: "a", label: "A", run: () => {} }],
    10,
    20,
    "keyboard",
  )).resolves.toBe("a");

  const listDictionaryWords = vi.fn().mockResolvedValue(["Markora"]);
  const addDictionaryWord = vi.fn().mockResolvedValue(["Markora", "ProseMirror"]);
  const removeDictionaryWord = vi.fn().mockResolvedValue(["Markora"]);
  const exportHtml = vi.fn().mockResolvedValue("/exports/demo.html");
  const exportPdf = vi.fn().mockResolvedValue("/exports/demo.pdf");
  window.markoraDesktop = {
    listDictionaryWords,
    addDictionaryWord,
    removeDictionaryWord,
    exportHtml,
    exportPdf,
  } as unknown as MarkoraDesktopBridge;

  await expect(desktop.listDictionaryWords()).resolves.toEqual(["Markora"]);
  await expect(desktop.addDictionaryWord("ProseMirror")).resolves.toEqual(["Markora", "ProseMirror"]);
  await expect(desktop.removeDictionaryWord("ProseMirror")).resolves.toEqual(["Markora"]);
  await expect(desktop.exportHtml("demo.html", "<h1>Hi</h1>", "/docs/demo.md")).resolves.toBe("/exports/demo.html");
  expect(exportHtml).toHaveBeenCalledWith("demo.html", "<h1>Hi</h1>", "/docs/demo.md");
  await expect(desktop.exportPdf("demo.pdf", "/docs/demo.md")).resolves.toBe("/exports/demo.pdf");
  expect(exportPdf).toHaveBeenCalledWith("demo.pdf", "/docs/demo.md");
});
