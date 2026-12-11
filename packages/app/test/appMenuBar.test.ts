import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppMenuBar } from "../src/AppMenuBar";
import type { DesktopMenuActions } from "../src/desktop";

afterEach(cleanup);

function makeActions(overrides: Partial<DesktopMenuActions> = {}): DesktopMenuActions {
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
    themes: [{ id: "sepia", label: "Sepia" }, { id: "night", label: "Night" }],
    theme: "sepia", setTheme: vi.fn(),
    ...overrides,
  };
}

it("opens menus, switches on hover, invokes nested submenu actions, and closes on Escape", () => {
  const actions = makeActions();
  const onEditCommand = vi.fn();
  const onRequestClose = vi.fn();

  render(createElement(AppMenuBar, { actions, onEditCommand, onRequestClose }));

  fireEvent.click(screen.getByRole("menuitem", { name: "File" }));
  expect(screen.getByRole("menu", { name: "File" })).toBeTruthy();

  // Hovering another top-level menu while open switches seamlessly.
  fireEvent.mouseEnter(screen.getByRole("menuitem", { name: "Edit" }));
  expect(screen.getByRole("menu", { name: "Edit" })).toBeTruthy();
  expect((screen.getByRole("menuitem", { name: "Redo" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy" }));
  expect(onEditCommand).toHaveBeenCalledWith("copy");
  expect(screen.queryByRole("menu", { name: "Edit" })).toBeNull();

  // Submenu navigation (Paragraph -> Alert -> Warning).
  fireEvent.click(screen.getByRole("menuitem", { name: "Paragraph" }));
  fireEvent.mouseEnter(screen.getByRole("menuitem", { name: "Alert" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Warning" }));
  expect(actions.insertAlert).toHaveBeenCalledWith("warning");

  // View -> Toolbar checkbox toggles cleanly.
  fireEvent.click(screen.getByRole("menuitem", { name: "View" }));
  const toolbarItem = screen.getByRole("menuitemcheckbox", { name: "Toolbar" });
  expect(toolbarItem.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toolbarItem);
  expect(actions.toggleToolbar).toHaveBeenCalledTimes(1);

  // Themes radio selection + Escape dismissal.
  fireEvent.click(screen.getByRole("menuitem", { name: "Themes" }));
  expect(screen.getByRole("menuitemradio", { name: "Sepia" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("menuitemradio", { name: "Night" }).getAttribute("aria-checked")).toBe("false");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("menu", { name: "Themes" })).toBeNull();
});

it("renders Recent Files submenu with disambiguated labels, divider, and Clear List", () => {
  const openRecentFile = vi.fn();
  const clearRecentFiles = vi.fn();
  const recentFiles = [
    { name: "README.md", path: "/workspace/alpha/README.md" },
    { name: "README.md", path: "/workspace/beta/README.md" },
    { name: "notes.md", path: "/workspace/notes.md" },
  ];

  const { rerender } = render(
    createElement(AppMenuBar, {
      actions: makeActions({ recentFiles, openRecentFile, clearRecentFiles }),
      onEditCommand: vi.fn(),
      onRequestClose: vi.fn(),
    }),
  );

  fireEvent.click(screen.getByRole("menuitem", { name: "File" }));
  fireEvent.mouseEnter(screen.getByRole("menuitem", { name: "Recent Files" }));

  const recentMenu = screen.getByRole("menu", { name: "Recent Files" });
  const alphaItem = screen.getByRole("menuitem", { name: "README.md — alpha" });
  expect(alphaItem.getAttribute("title")).toBe("/workspace/alpha/README.md");
  expect(screen.getByRole("menuitem", { name: "README.md — beta" }).getAttribute("title")).toBe("/workspace/beta/README.md");
  expect(screen.getByRole("menuitem", { name: "notes.md" }).getAttribute("title")).toBe("/workspace/notes.md");
  expect(recentMenu.querySelectorAll('[role="separator"]').length).toBe(1);

  fireEvent.click(alphaItem);
  expect(openRecentFile).toHaveBeenCalledWith("/workspace/alpha/README.md");

  fireEvent.click(screen.getByRole("menuitem", { name: "File" }));
  fireEvent.mouseEnter(screen.getByRole("menuitem", { name: "Recent Files" }));
  const clearBtn = screen.getByRole("menuitem", { name: "Clear List" }) as HTMLButtonElement;
  expect(clearBtn.disabled).toBe(false);
  fireEvent.click(clearBtn);
  expect(clearRecentFiles).toHaveBeenCalledTimes(1);

  // Empty state shows disabled placeholder + separator + disabled Clear List.
  rerender(
    createElement(AppMenuBar, {
      actions: makeActions({ recentFiles: [], openRecentFile, clearRecentFiles }),
      onEditCommand: vi.fn(),
      onRequestClose: vi.fn(),
    }),
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "File" }));
  fireEvent.mouseEnter(screen.getByRole("menuitem", { name: "Recent Files" }));
  expect((screen.getByRole("menuitem", { name: "No Recent Files" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("menuitem", { name: "Clear List" }) as HTMLButtonElement).disabled).toBe(true);
});
