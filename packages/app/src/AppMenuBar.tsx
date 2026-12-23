import { memo, useEffect, useMemo, useRef, useState } from "react";
import Check from "@lucide/icons/icons/check";
import ChevronRight from "@lucide/icons/icons/chevron-right";
import MenuIcon from "@lucide/icons/icons/menu";
import type { AlertKind } from "markora";
import type { DesktopMenuActions, NativeEditRole } from "./desktop";
import { Icon } from "./Icon";

type MenuActionEntry = Readonly<{
  type: "action";
  id: string;
  label: string;
  title?: string;
  shortcut?: string;
  enabled?: boolean;
  checked?: boolean;
  radio?: boolean;
  run: () => void;
}>;

type MenuSubmenuEntry = Readonly<{
  type: "submenu";
  id: string;
  label: string;
  items: readonly MenuEntry[];
}>;

type MenuEntry = MenuActionEntry | MenuSubmenuEntry | Readonly<{ type: "separator" }>;

type TopMenu = Readonly<{
  id: string;
  label: string;
  items: readonly MenuEntry[];
}>;

const ALERT_KINDS: readonly (readonly [AlertKind, string])[] = [
  ["note", "Note"],
  ["tip", "Tip"],
  ["important", "Important"],
  ["warning", "Warning"],
  ["caution", "Caution"],
];

function formatRecentMenuLabels(files: readonly Readonly<{ name: string; path: string }>[]): readonly string[] {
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

function buildMenus(
  actions: DesktopMenuActions,
  onEditCommand: (role: NativeEditRole) => void,
  onRequestClose: () => void,
): readonly TopMenu[] {
  const recentFiles = actions.recentFiles ?? [];
  const recentLabels = formatRecentMenuLabels(recentFiles);
  const recentItems: readonly MenuEntry[] = [
    ...(recentFiles.length > 0
      ? recentFiles.map((file, index): MenuActionEntry => ({
          type: "action",
          id: `file.recent.${index}`,
          label: recentLabels[index],
          title: file.path,
          run: () => actions.openRecentFile?.(file.path),
        }))
      : [{
          type: "action" as const,
          id: "file.recent.empty",
          label: "No Recent Files",
          enabled: false,
          run: () => undefined,
        }]),
    { type: "separator" },
    {
      type: "action",
      id: "file.clearRecents",
      label: "Clear List",
      enabled: recentFiles.length > 0,
      run: () => actions.clearRecentFiles?.(),
    },
  ];

  return [
    {
      id: "file",
      label: "File",
      items: [
        { type: "action", id: "file.new", label: "New", shortcut: "Ctrl+N", run: actions.newDocument },
        { type: "action", id: "file.newWindow", label: "New Window", shortcut: "Ctrl+Shift+N", run: actions.newWindow },
        { type: "action", id: "file.open", label: "Open…", shortcut: "Ctrl+O", run: actions.openDocument },
        { type: "action", id: "file.openFolder", label: "Open Folder…", shortcut: "Ctrl+Shift+O", run: actions.openFolder },
        { type: "submenu", id: "file.recentFiles", label: "Recent Files", items: recentItems },
        { type: "action", id: "file.quickOpen", label: "Quick Open…", shortcut: "Ctrl+P", run: actions.quickOpen },
        { type: "separator" },
        { type: "action", id: "file.save", label: "Save", shortcut: "Ctrl+S", run: actions.saveDocument },
        { type: "action", id: "file.saveAs", label: "Save As…", shortcut: "Ctrl+Shift+S", run: actions.saveDocumentAs },
        { type: "action", id: "file.closeTab", label: "Close Tab", shortcut: "Ctrl+W", run: actions.closeTab },
        { type: "separator" },
        {
          type: "submenu",
          id: "file.export",
          label: "Export",
          items: [
            { type: "action", id: "export.pdf", label: "PDF…", enabled: actions.canExport, run: actions.exportPdf },
            { type: "action", id: "export.html", label: "HTML…", enabled: actions.canExport, run: actions.exportHtml },
            ...(actions.exportDocx && actions.exportEpub && actions.exportLatex
              ? [
                  { type: "separator" as const },
                  { type: "action" as const, id: "export.docx", label: "Word (.docx)…", enabled: actions.canExport, run: actions.exportDocx },
                  { type: "action" as const, id: "export.epub", label: "EPUB (.epub)…", enabled: actions.canExport, run: actions.exportEpub },
                  { type: "action" as const, id: "export.latex", label: "LaTeX (.tex)…", enabled: actions.canExport, run: actions.exportLatex },
                ]
              : []),
          ],
        },
        { type: "separator" },
        { type: "action", id: "file.preferences", label: "Preferences…", shortcut: "Ctrl+,", run: actions.showPreferences },
        ...(actions.checkForUpdates
          ? [{ type: "action" as const, id: "file.checkUpdates", label: "Check for Updates…", run: actions.checkForUpdates }]
          : []),
        { type: "separator" },
        { type: "action", id: "file.exit", label: "Exit", shortcut: "Alt+F4", run: onRequestClose },
      ],
    },
    {
      id: "edit",
      label: "Edit",
      items: [
        { type: "action", id: "edit.undo", label: "Undo", shortcut: "Ctrl+Z", enabled: actions.canUndo, run: actions.undo },
        { type: "action", id: "edit.redo", label: "Redo", shortcut: "Ctrl+Shift+Z", enabled: actions.canRedo, run: actions.redo },
        { type: "separator" },
        { type: "action", id: "edit.cut", label: "Cut", shortcut: "Ctrl+X", run: () => onEditCommand("cut") },
        { type: "action", id: "edit.copy", label: "Copy", shortcut: "Ctrl+C", run: () => onEditCommand("copy") },
        { type: "action", id: "edit.paste", label: "Paste", shortcut: "Ctrl+V", run: () => onEditCommand("paste") },
        { type: "action", id: "edit.selectAll", label: "Select All", shortcut: "Ctrl+A", run: () => onEditCommand("selectAll") },
        { type: "separator" },
        { type: "action", id: "edit.copyMarkdown", label: "Copy as Markdown", shortcut: "Ctrl+Shift+C", enabled: actions.canFormat, run: actions.copyMarkdown },
        { type: "action", id: "edit.pastePlain", label: "Paste as Plain Text", shortcut: "Ctrl+Shift+V", enabled: actions.canFormat, run: actions.pastePlainText },
        { type: "separator" },
        { type: "action", id: "edit.find", label: "Find and Replace…", shortcut: "Ctrl+F", run: actions.find },
        { type: "action", id: "edit.findInFolder", label: "Find in Folder…", shortcut: "Ctrl+Shift+H", run: actions.findInFolder },
      ],
    },
    {
      id: "paragraph",
      label: "Paragraph",
      items: [
        ...([1, 2, 3, 4, 5, 6] as const).map((level): MenuActionEntry => ({
          type: "action",
          id: `paragraph.h${level}`,
          label: `Heading ${level}`,
          shortcut: `Ctrl+${level}`,
          enabled: actions.canFormat,
          run: () => actions.setHeading(level),
        })),
        { type: "action", id: "paragraph.normal", label: "Paragraph", shortcut: "Ctrl+Alt+0", enabled: actions.canFormat, run: actions.setParagraph },
        { type: "separator" },
        { type: "action", id: "paragraph.blockquote", label: "Blockquote", shortcut: "Ctrl+Shift+Q", enabled: actions.canFormat, run: actions.toggleBlockquote },
        { type: "action", id: "paragraph.codeBlock", label: "Code Block", shortcut: "Ctrl+Shift+K", enabled: actions.canFormat, run: actions.setCodeBlock },
        { type: "action", id: "paragraph.bulletList", label: "Bullet List", shortcut: "Ctrl+Shift+]", enabled: actions.canFormat, run: actions.toggleBulletList },
        { type: "action", id: "paragraph.orderedList", label: "Numbered List", shortcut: "Ctrl+Shift+[", enabled: actions.canFormat, run: actions.toggleOrderedList },
        { type: "action", id: "paragraph.taskList", label: "Task List", shortcut: "Ctrl+Shift+L", enabled: actions.canFormat, run: actions.toggleTaskList },
        { type: "separator" },
        {
          type: "submenu",
          id: "paragraph.alert",
          label: "Alert",
          items: ALERT_KINDS.map(([kind, label]): MenuActionEntry => ({
            type: "action",
            id: `paragraph.alert.${kind}`,
            label,
            enabled: actions.canInsertAlert ?? actions.canFormat,
            run: () => actions.insertAlert(kind),
          })),
        },
      ],
    },
    {
      id: "format",
      label: "Format",
      items: [
        { type: "action", id: "format.bold", label: "Bold", shortcut: "Ctrl+B", enabled: actions.canFormat, run: actions.toggleBold },
        { type: "action", id: "format.italic", label: "Italic", shortcut: "Ctrl+I", enabled: actions.canFormat, run: actions.toggleItalic },
        { type: "action", id: "format.strike", label: "Strikethrough", shortcut: "Ctrl+Shift+X", enabled: actions.canFormat, run: actions.toggleStrike },
        { type: "action", id: "format.code", label: "Inline Code", shortcut: "Ctrl+E", enabled: actions.canFormat, run: actions.toggleCode },
      ],
    },
    {
      id: "insert",
      label: "Insert",
      items: [
        { type: "action", id: "insert.math", label: "Math", shortcut: "Ctrl+Shift+M", enabled: actions.canInsertMath, run: actions.insertMath },
        { type: "action", id: "insert.link", label: "Link…", shortcut: "Ctrl+K", enabled: actions.canInsertLink, run: actions.insertLink },
        { type: "action", id: "insert.table", label: "Table…", shortcut: "Ctrl+T", enabled: actions.canFormat, run: actions.insertTable },
        { type: "action", id: "insert.hr", label: "Horizontal Rule", enabled: actions.canFormat, run: actions.insertHorizontalRule },
        { type: "action", id: "insert.frontmatter", label: "YAML Front Matter", enabled: actions.canFormat, run: actions.insertFrontmatter },
      ],
    },
    {
      id: "view",
      label: "View",
      items: [
        { type: "action", id: "view.sidebar", label: "Toggle Sidebar", shortcut: "Ctrl+Shift+\\", run: actions.toggleSidebar },
        { type: "action", id: "view.toolbar", label: "Toolbar", checked: actions.showToolbar, run: actions.toggleToolbar },
        { type: "action", id: "view.source", label: "Source Mode", shortcut: "Ctrl+/", run: actions.toggleSourceMode },
        { type: "action", id: "view.focus", label: "Focus Mode", shortcut: "Ctrl+Shift+F", run: actions.toggleFocusMode },
        { type: "action", id: "view.typewriter", label: "Typewriter Mode", checked: actions.typewriterMode, run: actions.toggleTypewriterMode },
        { type: "separator" },
        { type: "action", id: "view.splitRight", label: "Split Right", shortcut: "Ctrl+\\", run: actions.splitRight },
        { type: "action", id: "view.splitDown", label: "Split Down", shortcut: "Ctrl+Alt+\\", run: actions.splitDown },
        { type: "action", id: "view.zoomPane", label: "Maximize / Restore Pane", shortcut: "Ctrl+Shift+Enter", run: actions.toggleZoomPane },
        { type: "action", id: "view.nextPane", label: "Focus Next Pane", shortcut: "Ctrl+Alt+Right", run: actions.focusNextPane },
        { type: "action", id: "view.prevPane", label: "Focus Previous Pane", shortcut: "Ctrl+Alt+Left", run: actions.focusPreviousPane },
        { type: "separator" },
        { type: "action", id: "view.zoomIn", label: "Zoom In", shortcut: "Ctrl+=", run: actions.zoomIn },
        { type: "action", id: "view.zoomOut", label: "Zoom Out", shortcut: "Ctrl+-", run: actions.zoomOut },
        { type: "action", id: "view.zoomReset", label: "Actual Size", shortcut: "Ctrl+0", run: actions.zoomReset },
        { type: "separator" },
        ...(actions.commandPalette
          ? [{ type: "action" as const, id: "view.commandPalette", label: "Quick Actions…", shortcut: "Ctrl+Shift+P", run: actions.commandPalette }]
          : []),
        { type: "action", id: "view.shortcuts", label: "Keyboard Shortcuts", shortcut: "Ctrl+Shift+/", run: actions.showShortcuts },
      ],
    },
    {
      id: "themes",
      label: "Themes",
      items: [
        ...actions.themes.map((theme): MenuActionEntry => ({
          type: "action",
          id: `theme.${theme.id}`,
          label: theme.label,
          checked: actions.theme === theme.id,
          radio: true,
          run: () => actions.setTheme(theme.id),
        })),
        ...(actions.openThemesFolder || actions.reloadUserThemes
          ? [
              { type: "separator" as const },
              ...(actions.openThemesFolder
                ? [{ type: "action" as const, id: "themes.openFolder", label: "Open Themes Folder…", run: actions.openThemesFolder }]
                : []),
              ...(actions.reloadUserThemes
                ? [{ type: "action" as const, id: "themes.reload", label: "Reload Custom Themes", run: actions.reloadUserThemes }]
                : []),
            ]
          : []),
      ],
    },
  ];
}

function MenuPanel({
  items,
  label,
  onSelect,
}: Readonly<{
  items: readonly MenuEntry[];
  label: string;
  onSelect: (action: MenuActionEntry) => void;
}>) {
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);

  return (
    <div className="app-menu-popup" role="menu" aria-label={label}>
      {items.map((entry, index) => {
        if (entry.type === "separator") {
          return <div className="app-menu-separator" key={`sep-${index}`} role="separator" />;
        }
        if (entry.type === "submenu") {
          const isOpen = openSubmenuId === entry.id;
          return (
            <div
              className="app-menu-submenu-wrap"
              key={entry.id}
              onMouseEnter={() => setOpenSubmenuId(entry.id)}
              onMouseLeave={() => setOpenSubmenuId((current) => (current === entry.id ? null : current))}
            >
              <button
                aria-expanded={isOpen}
                aria-haspopup="menu"
                className="app-menu-item"
                data-open={isOpen || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setOpenSubmenuId(entry.id)}
                role="menuitem"
                type="button"
              >
                <span className="app-menu-item-check" aria-hidden="true" />
                <span className="app-menu-item-label">{entry.label}</span>
                <span className="app-menu-item-arrow" aria-hidden="true">
                  <Icon icon={ChevronRight} size={13} />
                </span>
              </button>
              {isOpen && (
                <div className="app-menu-submenu-anchor">
                  <MenuPanel items={entry.items} label={entry.label} onSelect={onSelect} />
                </div>
              )}
            </div>
          );
        }
        const disabled = entry.enabled === false;
        return (
          <button
            aria-checked={entry.checked !== undefined ? entry.checked : undefined}
            aria-keyshortcuts={entry.shortcut}
            className="app-menu-item"
            disabled={disabled}
            key={entry.id}
            onMouseEnter={() => setOpenSubmenuId(null)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => { if (!disabled) onSelect(entry); }}
            role={entry.radio ? "menuitemradio" : entry.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
            title={entry.title}
            type="button"
          >
            <span className="app-menu-item-check" aria-hidden="true">
              {entry.checked ? (
                entry.radio ? <span className="app-menu-radio-dot" /> : <Icon icon={Check} size={13} />
              ) : null}
            </span>
            <span className="app-menu-item-label">{entry.label}</span>
            {entry.shortcut && <span className="app-menu-item-shortcut" aria-hidden="true">{entry.shortcut}</span>}
          </button>
        );
      })}
    </div>
  );
}

export const AppMenuBar = memo(function AppMenuBar({
  actions,
  onEditCommand,
  onRequestClose,
}: Readonly<{
  actions: DesktopMenuActions;
  onEditCommand: (role: NativeEditRole) => void;
  onRequestClose: () => void;
}>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menus = useMemo(
    () => buildMenus(actions, onEditCommand, onRequestClose),
    [actions, onEditCommand, onRequestClose],
  );
  const compactItems = useMemo<readonly MenuEntry[]>(
    () => menus.map((menu) => ({ type: "submenu", id: `compact.${menu.id}`, label: menu.label, items: menu.items })),
    [menus],
  );

  useEffect(() => {
    if (!openMenuId) return;
    const close = () => setOpenMenuId(null);
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) {
        close();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (openMenuId !== "__compact__" && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        const index = menus.findIndex((m) => m.id === openMenuId);
        if (index < 0) return;
        event.preventDefault();
        const delta = event.key === "ArrowRight" ? 1 : -1;
        setOpenMenuId(menus[(index + delta + menus.length) % menus.length].id);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", close);
    };
  }, [openMenuId, menus]);

  const handleSelect = (action: MenuActionEntry) => {
    setOpenMenuId(null);
    action.run();
  };

  return (
    <div className="app-menubar" ref={rootRef} role="menubar" aria-label="Application menu">
      <div className="app-menubar-compact">
        <button
          aria-expanded={openMenuId === "__compact__"}
          aria-haspopup="menu"
          aria-label="Application menu"
          className="app-menubar-trigger app-menubar-compact-trigger"
          data-open={openMenuId === "__compact__" || undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setOpenMenuId((current) => (current === "__compact__" ? null : "__compact__"))}
          title="Menu"
          type="button"
        >
          <Icon icon={MenuIcon} size={16} />
        </button>
        {openMenuId === "__compact__" && (
          <div className="app-menu-dropdown">
            <MenuPanel items={compactItems} label="Application menu" onSelect={handleSelect} />
          </div>
        )}
      </div>

      <div className="app-menubar-full">
        {menus.map((menu) => {
          const isOpen = openMenuId === menu.id;
          return (
            <div className="app-menubar-slot" key={menu.id}>
              <button
                aria-expanded={isOpen}
                aria-haspopup="menu"
                className="app-menubar-trigger"
                data-open={isOpen || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setOpenMenuId((current) => (current === menu.id ? null : menu.id))}
                onMouseEnter={() => { if (openMenuId && openMenuId !== "__compact__") setOpenMenuId(menu.id); }}
                role="menuitem"
                type="button"
              >
                {menu.label}
              </button>
              {isOpen && (
                <div className="app-menu-dropdown">
                  <MenuPanel items={menu.items} label={menu.label} onSelect={handleSelect} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});
