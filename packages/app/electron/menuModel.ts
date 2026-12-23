import type { MenuItemConstructorOptions } from "electron";
import type { AlertKind } from "markora";
import type { NativeContextMenuItem, NativeMenuCommand, NativeMenuState, NativeRecentFile } from "./protocol";

function formatRecentFileMenuLabels(files: readonly NativeRecentFile[]): readonly string[] {
  const counts = new Map<string, number>();
  for (const file of files) {
    const key = file.name.toLocaleLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return files.map((file) => {
    if ((counts.get(file.name.toLocaleLowerCase()) ?? 0) <= 1) return file.name;
    const parts = file.path.split(/[\\/]/u).filter(Boolean);
    const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
    return parent ? `${file.name} — ${parent}` : file.path;
  });
}

const ALERT_KINDS: readonly (readonly [AlertKind, string])[] = [
  ["note", "Note"],
  ["tip", "Tip"],
  ["important", "Important"],
  ["warning", "Warning"],
  ["caution", "Caution"],
];

export const FORMAT_MENU_ITEM_IDS: readonly string[] = [
  "edit.copyMarkdown",
  "edit.pastePlainText",
  "paragraph.heading1",
  "paragraph.heading2",
  "paragraph.heading3",
  "paragraph.heading4",
  "paragraph.heading5",
  "paragraph.heading6",
  "paragraph.normal",
  "paragraph.blockquote",
  "paragraph.codeBlock",
  "paragraph.bulletList",
  "paragraph.orderedList",
  "paragraph.taskList",
  "paragraph.alert.note",
  "paragraph.alert.tip",
  "paragraph.alert.important",
  "paragraph.alert.warning",
  "paragraph.alert.caution",
  "format.bold",
  "format.italic",
  "format.strike",
  "format.code",
  "insert.table",
  "insert.hr",
  "insert.frontmatter",
];

/**
 * Build the native Electron application menubar template.
 * Shortcuts already handled by Markora's renderer keydown/ProseMirror layer use
 * `registerAccelerator: false` so native text inputs keep OS Undo/Cut/Copy/Paste
 * and shortcuts never double-fire while still displaying cleanly in OS menus.
 */
export function buildApplicationMenuTemplate(
  state: NativeMenuState,
  isMac: boolean,
  send: (command: NativeMenuCommand) => void,
): MenuItemConstructorOptions[] {
  const item = (
    id: string,
    label: string,
    command: NativeMenuCommand,
    options: Partial<MenuItemConstructorOptions> = {},
  ): MenuItemConstructorOptions => ({
    id,
    label,
    registerAccelerator: false,
    click: () => send(command),
    ...options,
  });

  const template: MenuItemConstructorOptions[] = [];

  if (isMac) {
    template.push({
      label: "Markora",
      submenu: [
        { role: "about" },
        item("app.checkUpdates", "Check for Updates…", { kind: "checkForUpdates" }),
        { type: "separator" },
        item("app.preferences", "Settings…", { kind: "showPreferences" }, { accelerator: "CmdOrCtrl+," }),
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    });
  }

  const recentLabels = formatRecentFileMenuLabels(state.recentFiles);
  const recentSubmenu: MenuItemConstructorOptions[] = [
    ...(state.recentFiles.length > 0
      ? state.recentFiles.map((file, index) =>
          item(`file.recent.${index}`, recentLabels[index], { kind: "openRecentFile", path: file.path }),
        )
      : [{ id: "file.recent.empty", label: "No Recent Files", enabled: false }]),
    { type: "separator" },
    item("file.clearRecents", "Clear List", { kind: "clearRecentFiles" }, { enabled: state.recentFiles.length > 0 }),
  ];

  template.push({
    label: "File",
    submenu: [
      item("file.new", "New", { kind: "newDocument" }, { accelerator: "CmdOrCtrl+N" }),
      item("file.newWindow", "New Window", { kind: "newWindow" }, { accelerator: "CmdOrCtrl+Shift+N" }),
      item("file.open", "Open…", { kind: "openDocument" }, { accelerator: "CmdOrCtrl+O" }),
      item("file.openFolder", "Open Folder…", { kind: "openFolder" }, { accelerator: "CmdOrCtrl+Shift+O" }),
      {
        id: "file.recentFiles",
        label: "Recent Files",
        submenu: recentSubmenu,
      },
      item("file.quickOpen", "Quick Open…", { kind: "quickOpen" }, { accelerator: "CmdOrCtrl+P" }),
      { type: "separator" },
      item("file.save", "Save", { kind: "saveDocument" }, { accelerator: "CmdOrCtrl+S" }),
      item("file.saveAs", "Save As…", { kind: "saveDocumentAs" }, { accelerator: "CmdOrCtrl+Shift+S" }),
      item("file.closeTab", "Close Tab", { kind: "closeTab" }, { accelerator: "CmdOrCtrl+W" }),
      { type: "separator" },
      {
        label: "Export",
        submenu: [
          item("export.pdf", "PDF…", { kind: "exportPdf" }, { enabled: state.canExport }),
          item("export.html", "HTML…", { kind: "exportHtml" }, { enabled: state.canExport }),
          { type: "separator" },
          item("export.docx", "Word (.docx)…", { kind: "exportDocx" }, { enabled: state.canExport }),
          item("export.epub", "EPUB (.epub)…", { kind: "exportEpub" }, { enabled: state.canExport }),
          item("export.latex", "LaTeX (.tex)…", { kind: "exportLatex" }, { enabled: state.canExport }),
        ],
      },
      ...(isMac
        ? []
        : [
            { type: "separator" as const },
            item("file.preferences", "Preferences…", { kind: "showPreferences" }, { accelerator: "CmdOrCtrl+," }),
          ]),
      { type: "separator" },
      { role: isMac ? "close" : "quit", ...(isMac ? { accelerator: "CmdOrCtrl+Shift+W" } : {}) },
    ],
  });

  template.push({
    label: "Edit",
    submenu: [
      item("edit.undo", "Undo", { kind: "undo" }, { accelerator: "CmdOrCtrl+Z", enabled: state.canUndo }),
      item("edit.redo", "Redo", { kind: "redo" }, { accelerator: "CmdOrCtrl+Shift+Z", enabled: state.canRedo }),
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
      { type: "separator" },
      item("edit.copyMarkdown", "Copy as Markdown", { kind: "copyMarkdown" }, {
        accelerator: "CmdOrCtrl+Shift+C",
        enabled: state.canFormat,
      }),
      item("edit.pastePlainText", "Paste as Plain Text", { kind: "pastePlainText" }, {
        accelerator: "CmdOrCtrl+Shift+V",
        registerAccelerator: true,
        enabled: state.canFormat,
      }),
      { type: "separator" },
      item("edit.find", "Find and Replace…", { kind: "find" }, { accelerator: "CmdOrCtrl+F" }),
      item("edit.findInFolder", "Find in Folder…", { kind: "findInFolder" }, { accelerator: "CmdOrCtrl+Shift+H" }),
    ],
  });

  template.push({
    label: "Paragraph",
    submenu: [
      ...([1, 2, 3, 4, 5, 6] as const).map((level) =>
        item(`paragraph.heading${level}`, `Heading ${level}`, { kind: "setHeading", level }, {
          accelerator: `CmdOrCtrl+${level}`,
          enabled: state.canFormat,
        }),
      ),
      item("paragraph.normal", "Paragraph", { kind: "setParagraph" }, {
        accelerator: "CmdOrCtrl+Alt+0",
        enabled: state.canFormat,
      }),
      { type: "separator" },
      item("paragraph.blockquote", "Blockquote", { kind: "toggleBlockquote" }, {
        accelerator: "CmdOrCtrl+Shift+Q",
        enabled: state.canFormat,
      }),
      item("paragraph.codeBlock", "Code Block", { kind: "setCodeBlock" }, {
        accelerator: "CmdOrCtrl+Shift+K",
        enabled: state.canFormat,
      }),
      item("paragraph.bulletList", "Bullet List", { kind: "toggleBulletList" }, {
        accelerator: "CmdOrCtrl+Shift+]",
        enabled: state.canFormat,
      }),
      item("paragraph.orderedList", "Numbered List", { kind: "toggleOrderedList" }, {
        accelerator: "CmdOrCtrl+Shift+[",
        enabled: state.canFormat,
      }),
      item("paragraph.taskList", "Task List", { kind: "toggleTaskList" }, {
        accelerator: "CmdOrCtrl+Shift+L",
        enabled: state.canFormat,
      }),
      { type: "separator" },
      {
        label: "Alert",
        submenu: ALERT_KINDS.map(([alertKind, label]) =>
          item(`paragraph.alert.${alertKind}`, label, { kind: "insertAlert", alertKind }, {
            enabled: state.canInsertAlert ?? state.canFormat,
          }),
        ),
      },
    ],
  });

  template.push({
    label: "Format",
    submenu: [
      item("format.bold", "Bold", { kind: "toggleBold" }, { accelerator: "CmdOrCtrl+B", enabled: state.canFormat }),
      item("format.italic", "Italic", { kind: "toggleItalic" }, { accelerator: "CmdOrCtrl+I", enabled: state.canFormat }),
      item("format.strike", "Strikethrough", { kind: "toggleStrike" }, {
        accelerator: "CmdOrCtrl+Shift+X",
        enabled: state.canFormat,
      }),
      item("format.code", "Inline Code", { kind: "toggleCode" }, { accelerator: "CmdOrCtrl+E", enabled: state.canFormat }),
    ],
  });

  template.push({
    label: "Insert",
    submenu: [
      item("insert.math", "Math", { kind: "insertMath" }, {
        accelerator: "CmdOrCtrl+Shift+M",
        enabled: state.canInsertMath,
      }),
      item("insert.link", "Link…", { kind: "insertLink" }, {
        accelerator: "CmdOrCtrl+K",
        enabled: state.canInsertLink,
      }),
      item("insert.table", "Table…", { kind: "insertTable" }, {
        accelerator: "CmdOrCtrl+T",
        enabled: state.canFormat,
      }),
      item("insert.hr", "Horizontal Rule", { kind: "insertHorizontalRule" }, { enabled: state.canFormat }),
      item("insert.frontmatter", "YAML Front Matter", { kind: "insertFrontmatter" }, { enabled: state.canFormat }),
    ],
  });

  template.push({
    label: "View",
    submenu: [
      item("view.sidebar", "Toggle Sidebar", { kind: "toggleSidebar" }, { accelerator: "CmdOrCtrl+Shift+\\" }),
      {
        id: "view.toolbar",
        label: "Toolbar",
        type: "checkbox",
        checked: state.showToolbar,
        click: () => send({ kind: "toggleToolbar" }),
      },
      item("view.source", "Source Mode", { kind: "toggleSourceMode" }, { accelerator: "CmdOrCtrl+/" }),
      item("view.focus", "Focus Mode", { kind: "toggleFocusMode" }, { accelerator: "CmdOrCtrl+Shift+F" }),
      {
        id: "view.typewriter",
        label: "Typewriter Mode",
        type: "checkbox",
        checked: state.typewriterMode,
        click: () => send({ kind: "toggleTypewriterMode" }),
      },
      { type: "separator" },
      item("view.splitRight", "Split Right", { kind: "splitRight" }, { accelerator: "CmdOrCtrl+\\" }),
      item("view.splitDown", "Split Down", { kind: "splitDown" }, { accelerator: "CmdOrCtrl+Alt+\\" }),
      item("view.zoomPane", "Maximize / Restore Pane", { kind: "toggleZoomPane" }, { accelerator: "CmdOrCtrl+Shift+Return" }),
      item("view.nextPane", "Focus Next Pane", { kind: "focusNextPane" }, { accelerator: "CmdOrCtrl+Alt+Right" }),
      item("view.prevPane", "Focus Previous Pane", { kind: "focusPreviousPane" }, { accelerator: "CmdOrCtrl+Alt+Left" }),
      { type: "separator" },
      item("view.zoomIn", "Zoom In", { kind: "zoomIn" }, { accelerator: "CmdOrCtrl+=" }),
      item("view.zoomOut", "Zoom Out", { kind: "zoomOut" }, { accelerator: "CmdOrCtrl+-" }),
      item("view.zoomReset", "Actual Size", { kind: "zoomReset" }, { accelerator: "CmdOrCtrl+0" }),
      { type: "separator" },
      item("view.commandPalette", "Quick Actions…", { kind: "commandPalette" }, { accelerator: "CmdOrCtrl+Shift+P" }),
      item("view.shortcuts", "Keyboard Shortcuts", { kind: "showShortcuts" }, { accelerator: "CmdOrCtrl+Shift+/" }),
    ],
  });

  if (isMac) {
    template.push({
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        { role: "front" },
      ],
    });
  }

  template.push({
    label: "Themes",
    submenu: [
      ...state.themes.map((theme) => ({
        id: `theme.${theme.id}`,
        label: theme.label,
        type: "radio" as const,
        checked: state.theme === theme.id,
        click: () => send({ kind: "setTheme", themeId: theme.id }),
      })),
      { type: "separator" },
      item("themes.openFolder", "Open Themes Folder…", { kind: "openThemesFolder" }),
      item("themes.reload", "Reload Custom Themes", { kind: "reloadUserThemes" }),
    ],
  });

  return template;
}

/** Convert a display shortcut string (e.g. "Ctrl+Shift+X", "⌘B") into an Electron accelerator label. */
export function toElectronAccelerator(shortcut?: string): string | undefined {
  if (!shortcut) return undefined;
  const normalized = shortcut
    .replace(/⌘/gu, "Cmd+")
    .replace(/⌃/gu, "Ctrl+")
    .replace(/⌥/gu, "Alt+")
    .replace(/⇧/gu, "Shift+")
    .replace(/\+\+/gu, "+Plus")
    .replace(/\s+/gu, "")
    .replace(/\+$/u, "");
  return normalized || undefined;
}

export function buildContextMenuTemplate(
  items: readonly NativeContextMenuItem[],
  onSelect: (id: string) => void,
): MenuItemConstructorOptions[] {
  return items.map((entry): MenuItemConstructorOptions => {
    if (entry.type === "separator") return { type: "separator" };
    if (entry.type === "submenu") {
      return {
        label: entry.label,
        submenu: buildContextMenuTemplate(entry.items, onSelect),
      };
    }
    const accelerator = toElectronAccelerator(entry.shortcut);
    return {
      label: entry.label,
      enabled: entry.enabled !== false,
      ...(entry.checked !== undefined ? { type: "checkbox" as const, checked: entry.checked } : {}),
      ...(accelerator ? { accelerator, registerAccelerator: false } : {}),
      click: () => onSelect(entry.id),
    };
  });
}
