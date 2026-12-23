import {
  createApplicationActions,
  matchApplicationShortcut,
  RICH_ONLY_ACTIONS,
  type ApplicationActionBindings,
} from "./applicationActions";
import Bold from "@lucide/icons/icons/bold";
import Check from "@lucide/icons/icons/check";
import CircleAlert from "@lucide/icons/icons/circle-alert";
import Clock3 from "@lucide/icons/icons/clock-3";
import Code2 from "@lucide/icons/icons/code";
import Download from "@lucide/icons/icons/download";
import FileCode from "@lucide/icons/icons/file-code";
import FilePlus2 from "@lucide/icons/icons/file-plus";
import FileText from "@lucide/icons/icons/file-text";
import Folder from "@lucide/icons/icons/folder";
import FolderOpen from "@lucide/icons/icons/folder-open";
import FolderTree from "@lucide/icons/icons/folder-tree";
import ImagePlus from "@lucide/icons/icons/image-plus";
import Italic from "@lucide/icons/icons/italic";
import Keyboard from "@lucide/icons/icons/keyboard";
import Link2 from "@lucide/icons/icons/link-2";
import ListTree from "@lucide/icons/icons/list-tree";
import Maximize2 from "@lucide/icons/icons/maximize-2";
import Minimize2 from "@lucide/icons/icons/minimize-2";
import PanelLeftClose from "@lucide/icons/icons/panel-left-close";
import PanelLeftOpen from "@lucide/icons/icons/panel-left-open";
import Printer from "@lucide/icons/icons/printer";
import Redo2 from "@lucide/icons/icons/redo-2";
import Save from "@lucide/icons/icons/save";
import Search from "@lucide/icons/icons/search";
import Settings from "@lucide/icons/icons/settings";
import Sigma from "@lucide/icons/icons/sigma";
import Strikethrough from "@lucide/icons/icons/strikethrough";
import Table2 from "@lucide/icons/icons/table-2";
import TextSearch from "@lucide/icons/icons/text-search";
import Undo2 from "@lucide/icons/icons/undo-2";
import X from "@lucide/icons/icons/x";
import type { MarkdownEditorHeadingLevel } from "markora";
import type { AlertKind } from "markora";
import { createRenderers, type MarkoraRenderers } from "markora-renderers";
import "markora-renderers/styles.css";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { MarkdownThemeController } from "markora/themes";
import { AppMenuBar } from "./AppMenuBar";
import { BrandMark } from "./BrandMark";
import { Dialog } from "./Dialog";
import {
  createParkedTab,
  EditorPane,
  type ActivePaneSnapshot,
  type EditorPaneHandle,
  type ParkedTab,
} from "./EditorPane";
import type { EditorTabView } from "./EditorTabs";
import { FolderSearchPanel, type FolderSearchScope } from "./FolderSearchPanel";
import { Icon } from "./Icon";
import { LinkDialog, type LinkRequest } from "./LinkDialog";
import { OutlinePanel, createActiveHeadingStore } from "./OutlinePanel";
import { PaneDivider } from "./PaneDivider";
import { PreferencesDialog, type PreferencesTab } from "./PreferencesDialog";
import { QuickOpenDialog, type QuickOpenMode } from "./QuickOpenDialog";
import { RecoveryJournal } from "./RecoveryJournal";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { SourceDialog, type SourceEdit } from "./SourceDialog";
import { WorkspaceTreeView } from "./WorkspaceTreeView";
import type { PaletteCommand } from "./commandPalette";
import {
  desktop,
  type DesktopMenuActions,
  type DragItemIdentity,
  type FileAssociationStatus,
  type NativeContextMenuItem,
  type NativeEditRole,
  type TransferredPayload,
  type TransferredTab,
  type UpdateCheckResult,
  type UserThemeDefinition,
  type WorkspaceDragVisualState,
} from "./desktop";
import {
  documentNameFromPath,
  isMarkdownPath,
  type DocumentOutlineItem,
  type RecentDocument,
  upsertRecentDocument,
} from "./document";
import { type DocumentSnapshot, type RecoveryRecord } from "./documentSession";
import type { FolderSearchFile, FolderSearchLine, FolderSearchOptions } from "./folderSearch";
import { classifyMarkdownLink, starterMarkdownForFile } from "./markdownLinks";
import {
  captureWorkspaceSession,
  listSessionPaths,
  readStoredWorkspaceSession,
  rebuildPaneStateFromSession,
  storeWorkspaceSession,
} from "./workspaceSession";
import {
  activatePane,
  activateTabInState,
  allTabsInState,
  computePaneLayout,
  countTabsInState,
  createInitialPaneState,
  findPaneForTab,
  focusAdjacentPane,
  insertTabInPane,
  isSplitLayout,
  listPaneIds,
  movePaneInWindow,
  moveTabInWindow,
  removePaneNode,
  removeTabFromState,
  resizePaneSplit,
  splitPaneWithTabs,
  toggleZoomPane,
  type EditorTab,
  type PanePlacement,
  type SplitDirection,
  type WindowPaneState,
} from "./paneLayout";
import { applyMoves, basenameOf, isSameOrInside, relativeToRoot } from "./pathOperations";
import {
  EDITOR_FONT_VALUES,
  EDITOR_LINE_HEIGHT_VALUES,
  EDITOR_WIDTH_VALUES,
  readStoredPreferences,
  storePreferences,
  type AppPreferences,
} from "./preferences";
import { installWorkspaceDragging, measureWindowDragGeometry } from "./tabDrag";
import { welcomeMarkdown } from "./welcome";
import type { QuickOpenItem, WorkspaceTree } from "./workspace";
import { formatReadingTime, readStoredZoom, stepZoom, storeZoom, ZOOM_KEY, ZOOM_LEVELS } from "./zoom";

type SidebarTab = "files" | "outline" | "recent" | "search";

type PendingAction = Readonly<{
  action: () => void | Promise<void>;
  message: string;
  title: string;
  paneId: string;
}>;

type ErrorBanner = Readonly<{
  message: string;
  action?: Readonly<{ label: string; run: () => void }>;
}>;

const RECENTS_KEY = "markora-app.recent-documents";
const WORKSPACE_FOLDER_KEY = "markora-app.workspace-folder";
const SIDEBAR_WIDTH_KEY = "markora-app.sidebar-width";
const SIDEBAR_OPEN_KEY = "markora-app.sidebar-open";
const TOOLBAR_OPEN_KEY = "markora-app.toolbar-open";
const USER_THEME_KEY = "markora-app.user-theme";
const DISMISSED_UPDATE_KEY = "markora-app.dismissed-update";
const SIDEBAR_DEFAULT_WIDTH = 265;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 440;
const SIDEBAR_COLLAPSE_THRESHOLD = 120;

function readStoredString(key: string): string | null {
  try {
    return localStorage.getItem(key) || null;
  } catch {
    return null;
  }
}

function writeStoredString(key: string, value: string | null) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Ignore restricted storage.
  }
}

function clampSidebarWidth(width: number) {
  return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

function readStoredSidebarWidth() {
  try {
    const stored = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    return Number.isFinite(stored) && stored > 0 ? clampSidebarWidth(stored) : SIDEBAR_DEFAULT_WIDTH;
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

function readStoredSidebarOpen() {
  try {
    const stored = localStorage.getItem(SIDEBAR_OPEN_KEY);
    return stored === null ? true : stored !== "false";
  } catch {
    return true;
  }
}

function readStoredToolbarOpen() {
  try {
    const stored = localStorage.getItem(TOOLBAR_OPEN_KEY);
    return stored === null ? true : stored !== "false";
  } catch {
    return true;
  }
}

// Matches --app-backdrop-color: rgba(15, 17, 15, 0.32) so Windows titleBarOverlay
// composites identically with the web <dialog>::backdrop scrim.
const MODAL_BACKDROP_RGB: readonly [number, number, number, number] = [15, 17, 15, 0.32];

function parseCssRgb(value: string): readonly [number, number, number] | null {
  const match = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/u);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function rgbToHex(r: number, g: number, b: number): string {
  const hex = (channel: number) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function cssColorToHex(value: string, fallback: string, dimWithBackdrop = false): string {
  const rgb = parseCssRgb(value);
  if (!rgb) return fallback;
  if (!dimWithBackdrop) return rgbToHex(rgb[0], rgb[1], rgb[2]);
  const [br, bg, bb, alpha] = MODAL_BACKDROP_RGB;
  const inv = 1 - alpha;
  return rgbToHex(br * alpha + rgb[0] * inv, bg * alpha + rgb[1] * inv, bb * alpha + rgb[2] * inv);
}

function parentFolderName(path: string | null) {
  if (!path) return null;
  const segments = path.split(/[\\/]/u).filter(Boolean);
  return segments.length > 1 ? segments[segments.length - 2] : null;
}

function parentDirectory(path: string) {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const directory = index > 0 ? path.slice(0, index) : path;
  return directory.replace(/^\/(?:home|Users)\/[^/]+(?=\/|$)/u, "~");
}

function readStoredRecents() {
  try {
    const value = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? "[]") as unknown;
    return Array.isArray(value)
      ? value
          .filter(
            (item): item is RecentDocument =>
              Boolean(
                item
                  && typeof item === "object"
                  && typeof (item as RecentDocument).name === "string"
                  && typeof (item as RecentDocument).path === "string"
                  && typeof (item as RecentDocument).touchedAt === "number",
              ),
          )
          .slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

function formatRecentTime(timestamp: number) {
  const elapsed = Date.now() - timestamp;
  if (elapsed < 60_000) return "just now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(timestamp);
}

function markdownFileFromTransfer(transfer: DataTransfer) {
  const itemFiles = Array.from(transfer.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file));
  const files = itemFiles.length ? itemFiles : Array.from(transfer.files);
  return files.length === 1 && isMarkdownPath(files[0].name) ? files[0] : null;
}

function ToolbarButton({
  active = false,
  disabled = false,
  icon,
  label,
  onClick,
  shortcut,
}: Readonly<{
  active?: boolean;
  disabled?: boolean;
  icon: Parameters<typeof Icon>[0]["icon"];
  label: string;
  onClick: () => void;
  shortcut?: string;
}>) {
  return (
    <button
      aria-label={label}
      aria-pressed={active || undefined}
      className="app-toolbar-button"
      data-active={active || undefined}
      disabled={disabled}
      onClick={onClick}
      onMouseDown={(event) => event.preventDefault()}
      title={shortcut ? `${label} (${shortcut})` : label}
      type="button"
    >
      <Icon icon={icon} />
    </button>
  );
}

export function App({ themeController }: Readonly<{ themeController: MarkdownThemeController }>) {
  const theme = useSyncExternalStore(themeController.subscribe, themeController.getSnapshot);

  // Shared math/diagram renderers across all panes in this window.
  const renderersRef = useRef<MarkoraRenderers | null>(null);
  if (!renderersRef.current) renderersRef.current = createRenderers();
  useEffect(
    () => () => {
      renderersRef.current?.destroy();
      renderersRef.current = null;
    },
    [],
  );

  // Window initialization: primary (welcome + recovery), blank (New Window), or transfer (detached tabs).
  const [windowInit] = useState(() => desktop.getWindowInit());
  const parkedTabsRef = useRef(new Map<string, ParkedTab>());
  const tabSequenceRef = useRef(1);

  const [paneState, setPaneStateRaw] = useState<WindowPaneState>(() => {
    if (windowInit.kind === "transfer" && windowInit.payload.tabs.length > 0) {
      const createdTabs: EditorTab[] = [];
      let untitledCounter = 0;
      for (const item of windowInit.payload.tabs) {
        const id = `tab-${tabSequenceRef.current++}`;
        const untitled = item.path ? 0 : item.untitled || ++untitledCounter;
        parkedTabsRef.current.set(
          id,
          createParkedTab(item.path, item.markdown, item.savedMarkdown, {
            scrollTop: item.scrollTop,
            sourceMode: item.sourceMode,
          }),
        );
        createdTabs.push({ id, untitled });
      }
      const activeIdx = Math.max(0, Math.min(createdTabs.length - 1, windowInit.payload.activeIndex));
      return {
        root: { kind: "pane", id: "pane-1" },
        panes: {
          "pane-1": {
            id: "pane-1",
            tabs: createdTabs,
            activeTabId: createdTabs[activeIdx].id,
          },
        },
        activePaneId: "pane-1",
        zoomedPaneId: null,
      };
    }

    const initialMarkdown = windowInit.kind === "blank" ? "" : welcomeMarkdown;
    const firstTab: EditorTab = { id: "tab-1", untitled: 1 };
    parkedTabsRef.current.set(firstTab.id, createParkedTab(null, initialMarkdown));
    return createInitialPaneState(firstTab, "pane-1");
  });

  const paneStateRef = useRef(paneState);
  paneStateRef.current = paneState;
  const setPaneState = useCallback((next: WindowPaneState | ((current: WindowPaneState) => WindowPaneState)) => {
    const resolved = typeof next === "function" ? next(paneStateRef.current) : next;
    paneStateRef.current = resolved;
    setPaneStateRaw(resolved);
  }, []);

  const paneHandlesRef = useRef(new Map<string, EditorPaneHandle>());
  const [activePaneSnapshot, setActivePaneSnapshot] = useState<ActivePaneSnapshot | null>(null);
  const [activeHeadingStore] = useState(createActiveHeadingStore);
  const handleSelectOutlineHeading = useCallback((item: DocumentOutlineItem, index: number) => {
    paneHandlesRef.current.get(paneStateRef.current.activePaneId)?.scrollToHeading(item, index);
  }, []);

  const [docMetaVersion, setDocMetaVersion] = useState(0);

  const appRootRef = useRef<HTMLDivElement>(null);
  const titlebarRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState<Readonly<{ width: number; height: number }>>({ width: 0, height: 0 });

  const [nativeDragVisual, setNativeDragVisual] = useState<WorkspaceDragVisualState | null>(null);
  const [browserDragVisual, setBrowserDragVisual] = useState<WorkspaceDragVisualState | null>(null);
  const dragVisual = desktop.isNative ? nativeDragVisual : browserDragVisual;

  const [sourceEdit, setSourceEdit] = useState<SourceEdit | null>(null);
  const dragDepthRef = useRef(0);
  const [startupReady, setStartupReady] = useState(() => windowInit.kind !== "primary");
  const recoveryReadyRef = useRef(windowInit.kind !== "primary");
  const recoveryRef = useRef<RecoveryJournal | null>(null);
  const [recoveryCandidate, setRecoveryCandidate] = useState<RecoveryRecord | null>(null);
  const closeRequestedRef = useRef(false);
  const [recents, setRecents] = useState<readonly RecentDocument[]>(readStoredRecents);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    windowInit.kind === "transfer" ? false : readStoredSidebarOpen(),
  );
  const [showToolbar, setShowToolbar] = useState(readStoredToolbarOpen);
  const [sidebarWidth, setSidebarWidth] = useState(readStoredSidebarWidth);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [sidebarCollapsing, setSidebarCollapsing] = useState(false);
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("outline");
  const [searchScope, setSearchScope] = useState<FolderSearchScope | null>(null);
  const [searchPanelFocus, setSearchPanelFocus] = useState(0);
  const [treeReveal, setTreeReveal] = useState<Readonly<{ path: string; token: number }> | null>(null);
  const [dropFileName, setDropFileName] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [nativeDialogOpen, setNativeDialogOpen] = useState(false);
  const nativeDialogOpenRef = useRef(false);
  const [errorBanner, setErrorBanner] = useState<ErrorBanner | null>(null);
  const setError = useCallback((message: string | null, action?: ErrorBanner["action"]) => {
    setErrorBanner(message ? { message, ...(action ? { action } : {}) } : null);
  }, []);
  const error = errorBanner?.message ?? null;
  const [tableSaveWarning, setTableSaveWarning] = useState<{ paneId: string; saveAs: boolean; message: string } | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcutsFocusToken, setShortcutsFocusToken] = useState(0);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [preferencesTab, setPreferencesTab] = useState<PreferencesTab>("editor");
  const [preferencesFocusToken, setPreferencesFocusToken] = useState(0);
  const openPreferences = useCallback((tab: PreferencesTab = "editor") => {
    setPreferencesTab(tab);
    setPreferencesOpen(true);
    setPreferencesFocusToken((token) => token + 1);
  }, []);
  const openShortcuts = useCallback(() => {
    setShortcutsOpen(true);
    setShortcutsFocusToken((token) => token + 1);
  }, []);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [quickOpenMode, setQuickOpenMode] = useState<QuickOpenMode>("files");
  const openQuickOpen = useCallback((mode: QuickOpenMode = "files") => {
    setQuickOpenMode(mode);
    setQuickOpenOpen(true);
  }, []);
  const [linkRequest, setLinkRequest] = useState<Readonly<{ paneId: string; request: LinkRequest }> | null>(null);
  const [zoom, setZoom] = useState(readStoredZoom);
  const [preferences, setPreferences] = useState<AppPreferences>(readStoredPreferences);
  const [userThemes, setUserThemes] = useState<readonly UserThemeDefinition[]>([]);
  const [userThemesDir, setUserThemesDir] = useState("");
  const [userThemeId, setUserThemeId] = useState<string | null>(() => readStoredString(USER_THEME_KEY));
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(() =>
    readStoredString(DISMISSED_UPDATE_KEY),
  );
  const [fileAssociationStatus, setFileAssociationStatus] = useState<FileAssociationStatus | null>(null);
  const [workspaceTree, setWorkspaceTree] = useState<WorkspaceTree | null>(null);
  const workspaceFollowsDocumentRef = useRef(false);
  const browserFileReaderRef = useRef<((path: string) => Promise<string>) | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const statusNoticeTimerRef = useRef<number | undefined>(undefined);
  const themePickerPointerRef = useRef(false);
  const openVersionRef = useRef(0);

  useEffect(() => { storeZoom(zoom); }, [zoom]);
  useEffect(() => { storePreferences(preferences); }, [preferences]);

  const activeUserTheme = useMemo(
    () => (userThemeId ? userThemes.find((entry) => entry.id === userThemeId) ?? null : null),
    [userThemeId, userThemes],
  );
  const activeUserThemeRef = useRef<UserThemeDefinition | null>(null);
  activeUserThemeRef.current = activeUserTheme;
  const effectiveThemeId = activeUserTheme?.id ?? theme.id;
  const effectiveThemeDescription = activeUserTheme?.description ?? theme.description;

  const selectTheme = useCallback(
    (nextId: string) => {
      const custom = userThemes.find((entry) => entry.id === nextId);
      if (custom) {
        setUserThemeId(custom.id);
        writeStoredString(USER_THEME_KEY, custom.id);
        themeController.setTheme(custom.base);
        return;
      }
      setUserThemeId(null);
      writeStoredString(USER_THEME_KEY, null);
      if (themeController.themes.some((entry) => entry.id === nextId)) {
        themeController.setTheme(nextId);
      }
    },
    [themeController, userThemes],
  );

  // Load drop-in custom CSS themes and subscribe to live filesystem hot-reload.
  useEffect(() => {
    if (!desktop.isNative) return;
    let active = true;
    const applySnapshot = (snapshot: { directory: string; themes: readonly UserThemeDefinition[] }) => {
      if (!active) return;
      setUserThemesDir(snapshot.directory);
      setUserThemes(snapshot.themes);
    };
    void desktop.listUserThemes().then(applySnapshot).catch(() => undefined);
    const unsubscribe = desktop.onUserThemesChanged(applySnapshot);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Inject/update the active custom CSS stylesheet and sync its base theme.
  useLayoutEffect(() => {
    let styleEl = document.getElementById("markora-user-theme") as HTMLStyleElement | null;
    if (activeUserTheme) {
      if (themeController.getSnapshot().id !== activeUserTheme.base) {
        themeController.setTheme(activeUserTheme.base);
      }
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = "markora-user-theme";
        document.head.append(styleEl);
      }
      if (styleEl.textContent !== activeUserTheme.css) {
        styleEl.textContent = activeUserTheme.css;
      }
      document.documentElement.setAttribute("data-user-theme", activeUserTheme.id);
    } else {
      styleEl?.remove();
      document.documentElement.removeAttribute("data-user-theme");
    }
  }, [activeUserTheme, themeController]);

  const getCustomThemeCss = useCallback(() => activeUserThemeRef.current?.css ?? "", []);

  // Keep font size and custom theme selection synced across multiple open Markora windows.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === ZOOM_KEY) setZoom(readStoredZoom());
      if (event.key === USER_THEME_KEY) setUserThemeId(readStoredString(USER_THEME_KEY));
      if (event.key === DISMISSED_UPDATE_KEY) setDismissedUpdateVersion(readStoredString(DISMISSED_UPDATE_KEY));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Load file association status when Preferences opens (and once on desktop startup).
  useEffect(() => {
    if (!desktop.isNative) return;
    let active = true;
    void desktop.getFileAssociationStatus()
      .then((status) => { if (active) setFileAssociationStatus(status); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [preferencesOpen]);

  // Ctrl/Cmd + mouse wheel (and trackpad pinch) adjusts document font size cleanly.
  const hasOpenDialogRef = useRef(false);
  useEffect(() => {
    let accumulated = 0;
    let resetTimer: number | undefined;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      if (hasOpenDialogRef.current || event.deltaY === 0) return;
      const scale =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 32
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? 240
            : 1;
      accumulated += event.deltaY * scale;
      if (resetTimer !== undefined) window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        accumulated = 0;
        resetTimer = undefined;
      }, 180);
      if (Math.abs(accumulated) >= 40) {
        const direction: 1 | -1 = accumulated < 0 ? 1 : -1;
        accumulated = 0;
        setZoom((current) => stepZoom(current, direction));
      }
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("wheel", onWheel);
      if (resetTimer !== undefined) window.clearTimeout(resetTimer);
    };
  }, []);

  const flashNotice = useCallback((message: string) => {
    setStatusNotice(message);
    if (statusNoticeTimerRef.current !== undefined) window.clearTimeout(statusNoticeTimerRef.current);
    statusNoticeTimerRef.current = window.setTimeout(() => {
      statusNoticeTimerRef.current = undefined;
      setStatusNotice(null);
    }, 2000);
  }, []);
  useEffect(
    () => () => {
      if (statusNoticeTimerRef.current !== undefined) window.clearTimeout(statusNoticeTimerRef.current);
    },
    [],
  );

  const setNativeDialog = useCallback((open: boolean) => {
    nativeDialogOpenRef.current = open;
    setNativeDialogOpen(open);
  }, []);

  const runNativeChoice = useCallback(
    async (options: Parameters<typeof desktop.showMessageBox>[0]) => {
      const choice = desktop.showMessageBox(options);
      if (!choice) return null;
      setNativeDialog(true);
      try {
        return await choice;
      } finally {
        setNativeDialog(false);
      }
    },
    [setNativeDialog],
  );

  const revealLabel = desktop.isMac ? "Reveal in Finder" : desktop.isWindows ? "Reveal in File Explorer" : "Open Containing Folder";

  const showExportComplete = useCallback(
    (exportedPath: string) => {
      const fileName = basenameOf(exportedPath);
      void runNativeChoice({
        type: "info",
        title: "Export Complete",
        message: `Exported “${fileName}”`,
        detail: `Saved to:\n${exportedPath}`,
        buttons: ["OK", revealLabel],
        defaultId: 0,
        cancelId: 0,
      }).then((choice) => {
        if (choice === 1) desktop.revealFile(exportedPath);
        else if (choice === null) flashNotice(`Exported ${fileName}`);
      });
    },
    [flashNotice, revealLabel, runNativeChoice],
  );

  const runUpdateCheck = useCallback(
    async (interactive: boolean, options?: Readonly<{ showNativeResult?: boolean }>) => {
      if (!desktop.isNative) return;
      setCheckingUpdates(true);
      try {
        const result = await desktop.checkForUpdates();
        setUpdateResult(result);
        if (interactive) {
          if (result.status === "available") {
            setDismissedUpdateVersion(null);
            writeStoredString(DISMISSED_UPDATE_KEY, null);
          } else if (result.status === "up-to-date") {
            if (options?.showNativeResult) {
              const choice = await runNativeChoice({
                type: "info",
                title: "Check for Updates",
                message: "You’re up to date",
                detail: `Markora v${result.currentVersion} is the latest version available.`,
                buttons: ["OK"],
                defaultId: 0,
                cancelId: 0,
              });
              if (choice === null) flashNotice(`Markora v${result.currentVersion} is up to date`);
            }
          } else {
            setError(`Could not check for updates: ${result.error}`);
          }
        }
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "Could not reach GitHub Releases.";
        setUpdateResult({ status: "error", currentVersion: desktop.appVersion, error: message });
        if (interactive) setError(`Could not check for updates: ${message}`);
      } finally {
        setCheckingUpdates(false);
      }
    },
    [flashNotice, runNativeChoice, setError],
  );

  // Quietly check for newer desktop releases after startup when enabled in Preferences.
  useEffect(() => {
    if (!desktop.isNative || !desktop.isPackaged || !preferences.checkUpdatesOnStartup) return;
    if (windowInit.kind !== "primary") return;
    const timer = window.setTimeout(() => {
      void runUpdateCheck(false);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [preferences.checkUpdatesOnStartup, runUpdateCheck, windowInit.kind]);

  const showError = useCallback((cause: unknown, fallback: string) => {
    setError(cause instanceof Error ? cause.message : fallback);
  }, [setError]);

  const rememberPath = useCallback((path: string) => {
    setRecents((current) => upsertRecentDocument(current, path));
  }, []);

  const actionBindings = useRef<ApplicationActionBindings>(null!);
  const [actions] = useState(() =>
    createApplicationActions(
      () => actionBindings.current,
      () => !document.querySelector("dialog[open]"),
    ),
  );

  // Measure pane stage bounds synchronously on mount and on resize.
  const geometryFrameRef = useRef(0);
  const reportGeometryNow = useCallback(() => {
    if (!desktop.isNative) return;
    cancelAnimationFrame(geometryFrameRef.current);
    geometryFrameRef.current = requestAnimationFrame(() => {
      geometryFrameRef.current = 0;
      desktop.reportDragGeometry(measureWindowDragGeometry(stageRef.current));
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(geometryFrameRef.current), []);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const sync = () => {
      const rect = stage.getBoundingClientRect();
      setStageSize((prev) =>
        Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
          ? prev
          : { width: rect.width, height: rect.height },
      );
      reportGeometryNow();
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(stage);
    window.addEventListener("resize", sync);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [reportGeometryNow]);

  useEffect(() => {
    reportGeometryNow();
  }, [paneState, sidebarOpen, sidebarWidth, focusMode, showToolbar, reportGeometryNow]);

  // ── Pane & Tab Helpers ──────────────────────────────────────────────────────────
  const getActiveHandle = () => paneHandlesRef.current.get(paneStateRef.current.activePaneId) ?? null;

  const getTabDocument = (tabId: string): DocumentSnapshot | null => {
    const parked = parkedTabsRef.current.get(tabId);
    if (parked) return parked.stash.document;
    for (const [paneId, group] of Object.entries(paneStateRef.current.panes)) {
      if (group.activeTabId === tabId) {
        const handle = paneHandlesRef.current.get(paneId);
        if (handle) return handle.getDocumentSnapshot();
      }
    }
    return null;
  };

  const isTabDirty = (tabId: string): boolean => {
    const doc = getTabDocument(tabId);
    return Boolean(doc && doc.markdown !== doc.savedMarkdown);
  };

  const tabLabel = (tab: EditorTab): string => {
    const doc = getTabDocument(tab.id);
    if (doc?.path) return basenameOf(doc.path);
    return tab.untitled > 1 ? `Untitled-${tab.untitled}` : "Untitled";
  };

  const findTabLocationByPath = (path: string): Readonly<{ paneId: string; tabId: string }> | null => {
    for (const paneId of listPaneIds(paneStateRef.current.root)) {
      const group = paneStateRef.current.panes[paneId];
      if (!group) continue;
      for (const tab of group.tabs) {
        if (getTabDocument(tab.id)?.path === path) return { paneId, tabId: tab.id };
      }
    }
    return null;
  };

  const nextUntitledNumber = (): number => {
    const used = new Set(
      allTabsInState(paneStateRef.current)
        .filter((tab) => !getTabDocument(tab.id)?.path)
        .map((tab) => tab.untitled),
    );
    let n = 1;
    while (used.has(n)) n += 1;
    return n;
  };

  const isTabAlive = useCallback((tabId: string) => findPaneForTab(paneStateRef.current, tabId) !== null, []);

  const registerHandle = useCallback((paneId: string, handle: EditorPaneHandle | null) => {
    if (handle) {
      paneHandlesRef.current.set(paneId, handle);
      if (paneId === paneStateRef.current.activePaneId) {
        setActivePaneSnapshot(handle.getUiSnapshot());
      }
    } else {
      paneHandlesRef.current.delete(paneId);
    }
  }, []);

  const handlePaneSnapshot = useCallback((paneId: string, snapshot: ActivePaneSnapshot) => {
    if (paneId === paneStateRef.current.activePaneId) {
      setActivePaneSnapshot(snapshot);
    }
  }, []);

  const handleDocumentChanged = useCallback(() => {
    setDocMetaVersion((version) => version + 1);
  }, []);

  const canSwitchTabsInPane = (paneId: string) => {
    const handle = paneHandlesRef.current.get(paneId);
    if (!handle) return true;
    return !handle.isSaving() && !handle.isComposing() && handle.finishRichInput();
  };

  const focusPane = useCallback((paneId: string, focusEditorSurface = false) => {
    setPaneState((current) => activatePane(current, paneId));
    const handle = paneHandlesRef.current.get(paneId);
    if (handle) {
      setActivePaneSnapshot(handle.getUiSnapshot());
      if (focusEditorSurface) handle.focusEditor();
    }
  }, [setPaneState]);

  const activateTab = useCallback((paneId: string, tabId: string, focusEditorSurface = true) => {
    const current = paneStateRef.current;
    const group = current.panes[paneId];
    if (!group || !group.tabs.some((tab) => tab.id === tabId)) return false;

    if (group.activeTabId === tabId) {
      if (current.activePaneId !== paneId || current.zoomedPaneId !== null) {
        setPaneState((state) => activateTabInState(state, paneId, tabId));
      }
      const handle = paneHandlesRef.current.get(paneId);
      if (handle) {
        setActivePaneSnapshot(handle.getUiSnapshot());
        if (focusEditorSurface) handle.focusEditor();
      }
      return true;
    }

    if (!canSwitchTabsInPane(paneId)) return false;
    paneHandlesRef.current.get(paneId)?.parkActiveTab();
    setPaneState((state) => activateTabInState(state, paneId, tabId));
    setDocMetaVersion((version) => version + 1);
    return true;
  }, [setPaneState]);

  const openInTab = useCallback((path: string | null, content: string, preferredPaneId?: string) => {
    if (path) {
      const existing = findTabLocationByPath(path);
      if (existing) {
        activateTab(existing.paneId, existing.tabId);
        return;
      }
    }
    const targetPaneId =
      preferredPaneId && paneStateRef.current.panes[preferredPaneId]
        ? preferredPaneId
        : paneStateRef.current.activePaneId;
    if (!canSwitchTabsInPane(targetPaneId)) return;
    const handle = paneHandlesRef.current.get(targetPaneId);
    handle?.flushChange();
    const activeDoc = handle?.getDocumentSnapshot();
    if (handle && activeDoc && activeDoc.path === null && !handle.isDirty()) {
      setPaneState((state) => activatePane(state, targetPaneId));
      handle.replaceActiveDocument(path, content);
      setActivePaneSnapshot(handle.getUiSnapshot());
      setDocMetaVersion((version) => version + 1);
      return;
    }

    handle?.parkActiveTab();
    const id = `tab-${++tabSequenceRef.current}`;
    const untitled = path ? 0 : nextUntitledNumber();
    parkedTabsRef.current.set(id, createParkedTab(path, content));
    setPaneState((state) => insertTabInPane(state, targetPaneId, { id, untitled }, { afterActive: true, activate: true }));
    if (path && desktop.isNative) rememberPath(path);
    setDocMetaVersion((version) => version + 1);
  }, [activateTab, rememberPath, setPaneState]);

  const newTab = useCallback((paneId?: string) => {
    const targetPaneId =
      paneId && paneStateRef.current.panes[paneId] ? paneId : paneStateRef.current.activePaneId;
    if (!canSwitchTabsInPane(targetPaneId)) return;
    paneHandlesRef.current.get(targetPaneId)?.parkActiveTab();
    const id = `tab-${++tabSequenceRef.current}`;
    const untitled = nextUntitledNumber();
    parkedTabsRef.current.set(id, createParkedTab(null, ""));
    setPaneState((state) => insertTabInPane(state, targetPaneId, { id, untitled }, { afterActive: true, activate: true }));
    setDocMetaVersion((version) => version + 1);
  }, [setPaneState]);

  const splitPane = useCallback((paneId: string, direction: SplitDirection) => {
    const targetPaneId = paneStateRef.current.panes[paneId] ? paneId : paneStateRef.current.activePaneId;
    const edge = direction === "columns" ? "right" : "bottom";
    const id = `tab-${++tabSequenceRef.current}`;
    const untitled = nextUntitledNumber();
    parkedTabsRef.current.set(id, createParkedTab(null, ""));
    setPaneState((state) => splitPaneWithTabs(state, targetPaneId, edge, [{ id, untitled }], id));
    setDocMetaVersion((version) => version + 1);
  }, [setPaneState]);

  const splitTabOut = useCallback((paneId: string, tabId: string, direction: SplitDirection) => {
    const group = paneStateRef.current.panes[paneId];
    if (!group) return;
    const edge = direction === "columns" ? "right" : "bottom";
    if (group.tabs.length <= 1) {
      splitPane(paneId, direction);
      return;
    }
    if (group.activeTabId === tabId) {
      if (!canSwitchTabsInPane(paneId)) return;
      paneHandlesRef.current.get(paneId)?.parkActiveTab();
    }
    setPaneState((state) => moveTabInWindow(state, paneId, tabId, { kind: "pane", paneId, edge }));
    setDocMetaVersion((version) => version + 1);
  }, [setPaneState, splitPane]);

  const handleToggleZoom = useCallback((paneId: string) => {
    setPaneState((state) => toggleZoomPane(state, paneId));
  }, [setPaneState]);

  const handleResizeSplit = useCallback((splitId: string, ratio: number) => {
    setPaneState((state) => resizePaneSplit(state, splitId, ratio));
  }, [setPaneState]);

  const handleFocusAdjacentPane = useCallback((delta: 1 | -1) => {
    const next = focusAdjacentPane(paneStateRef.current, delta);
    if (next === paneStateRef.current) return;
    setPaneState(next);
    const handle = paneHandlesRef.current.get(next.activePaneId);
    if (handle) {
      setActivePaneSnapshot(handle.getUiSnapshot());
      handle.focusEditor();
    }
  }, [setPaneState]);

  /** Remove a tab without prompting (callers handle unsaved changes). */
  const removeTab = useCallback((paneId: string, tabId: string) => {
    const current = paneStateRef.current;
    const group = current.panes[paneId];
    if (!group || !group.tabs.some((tab) => tab.id === tabId)) return;
    parkedTabsRef.current.delete(tabId);

    const next = removeTabFromState(current, paneId, tabId, () => {
      const id = `tab-${++tabSequenceRef.current}`;
      parkedTabsRef.current.set(id, createParkedTab(null, ""));
      return { id, untitled: 1 };
    });
    setPaneState(next);
    const activeHandle = paneHandlesRef.current.get(next.activePaneId);
    if (activeHandle && next.activePaneId !== paneId) {
      setActivePaneSnapshot(activeHandle.getUiSnapshot());
      activeHandle.focusEditor();
    }
    setDocMetaVersion((version) => version + 1);
  }, [setPaneState]);

  const handleLocalDrop = useCallback((item: DragItemIdentity, placement: PanePlacement) => {
    const current = paneStateRef.current;
    if (item.kind === "tab") {
      const srcGroup = current.panes[item.paneId];
      if (!srcGroup) return;
      // Same-pane reorder only changes tab order — no need to park/reload active editor!
      if (placement.kind === "tab" && placement.paneId === item.paneId) {
        if (srcGroup.activeTabId !== item.tabId) {
          if (!canSwitchTabsInPane(item.paneId)) return;
          paneHandlesRef.current.get(item.paneId)?.parkActiveTab();
        }
        setPaneState((state) => moveTabInWindow(state, item.paneId, item.tabId, placement));
        setDocMetaVersion((version) => version + 1);
        return;
      }
      // Cross-pane move or split: park any active tab whose pane will switch.
      if (srcGroup.activeTabId === item.tabId) {
        if (!canSwitchTabsInPane(item.paneId)) return;
        paneHandlesRef.current.get(item.paneId)?.parkActiveTab();
      }
      if (placement.kind === "tab" && placement.paneId !== item.paneId) {
        if (!canSwitchTabsInPane(placement.paneId)) return;
        paneHandlesRef.current.get(placement.paneId)?.parkActiveTab();
      }
      setPaneState((state) => moveTabInWindow(state, item.paneId, item.tabId, placement));
      setDocMetaVersion((version) => version + 1);
      return;
    }

    // Dragging an entire pane.
    if (!current.panes[item.paneId] || placement.paneId === item.paneId) return;
    if (!canSwitchTabsInPane(item.paneId)) return;
    paneHandlesRef.current.get(item.paneId)?.parkActiveTab();
    if (placement.kind === "tab") {
      if (!canSwitchTabsInPane(placement.paneId)) return;
      paneHandlesRef.current.get(placement.paneId)?.parkActiveTab();
    }
    setPaneState((state) => movePaneInWindow(state, item.paneId, placement));
    setDocMetaVersion((version) => version + 1);
  }, [setPaneState]);

  // ── Cross-Window Transfer ───────────────────────────────────────────────────────
  const extractTransferredTab = (paneId: string, tab: EditorTab): TransferredTab | null => {
    const group = paneStateRef.current.panes[paneId];
    if (group?.activeTabId === tab.id) {
      const handle = paneHandlesRef.current.get(paneId);
      if (handle) return handle.extractActiveTab(tab.untitled);
    }
    const parked = parkedTabsRef.current.get(tab.id);
    if (!parked) return null;
    const doc = parked.stash.document;
    return {
      path: doc.path,
      markdown: doc.markdown,
      savedMarkdown: doc.savedMarkdown,
      untitled: tab.untitled,
      scrollTop: parked.scrollTop,
      sourceMode: parked.sourceMode,
    };
  };

  const extractPayload = (item: DragItemIdentity): TransferredPayload | null => {
    const group = paneStateRef.current.panes[item.paneId];
    if (!group) return null;
    if (item.kind === "tab") {
      const tab = group.tabs.find((entry) => entry.id === item.tabId);
      if (!tab) return null;
      const extracted = extractTransferredTab(item.paneId, tab);
      return extracted ? { tabs: [extracted], activeIndex: 0 } : null;
    }
    const tabs: TransferredTab[] = [];
    let activeIndex = 0;
    for (const tab of group.tabs) {
      const extracted = extractTransferredTab(item.paneId, tab);
      if (!extracted) continue;
      if (tab.id === group.activeTabId) activeIndex = tabs.length;
      tabs.push(extracted);
    }
    return tabs.length ? { tabs, activeIndex } : null;
  };

  const removeTransferredItem = useCallback((item: DragItemIdentity) => {
    const current = paneStateRef.current;
    const group = current.panes[item.paneId];
    if (!group) return;

    const totalBefore = countTabsInState(current);
    const removingCount = item.kind === "tab" ? 1 : group.tabs.length;

    // Last tab(s) left this window safely for another window — close this window without prompting!
    if (desktop.isNative && removingCount >= totalBefore) {
      closeRequestedRef.current = true;
      desktop.forceClose();
      return;
    }

    if (item.kind === "tab") {
      removeTab(item.paneId, item.tabId);
      return;
    }

    // Remove entire pane when other panes still exist in this window.
    for (const tab of group.tabs) parkedTabsRef.current.delete(tab.id);
    const nextRoot = removePaneNode(current.root, item.paneId);
    if (!nextRoot) return;
    const remainingIds = listPaneIds(nextRoot);
    const nextPanes = { ...current.panes };
    delete nextPanes[item.paneId];
    const nextActive =
      current.activePaneId === item.paneId ? remainingIds[0] : current.activePaneId;
    setPaneState({
      root: nextRoot,
      panes: nextPanes,
      activePaneId: nextActive,
      zoomedPaneId: nextRoot.kind === "split" && current.zoomedPaneId !== item.paneId ? current.zoomedPaneId : null,
    });
    const activeHandle = paneHandlesRef.current.get(nextActive);
    if (activeHandle) {
      setActivePaneSnapshot(activeHandle.getUiSnapshot());
      activeHandle.focusEditor();
    }
    setDocMetaVersion((version) => version + 1);
  }, [removeTab, setPaneState]);

  const acceptIncomingTransfer = useCallback((payload: TransferredPayload, placement: PanePlacement): boolean => {
    if (!payload.tabs.length) return false;
    const current = paneStateRef.current;

    const targetPaneId =
      placement.paneId === "__active__" || !current.panes[placement.paneId]
        ? current.activePaneId
        : placement.paneId;

    // Create fresh local tab IDs and seed their parked state.
    const incomingTabs: EditorTab[] = [];
    let untitledBase = nextUntitledNumber();
    for (const item of payload.tabs) {
      const id = `tab-${++tabSequenceRef.current}`;
      const untitled = item.path ? 0 : untitledBase++;
      parkedTabsRef.current.set(
        id,
        createParkedTab(item.path, item.markdown, item.savedMarkdown, {
          scrollTop: item.scrollTop,
          sourceMode: item.sourceMode,
        }),
      );
      incomingTabs.push({ id, untitled });
      if (item.path && desktop.isNative) rememberPath(item.path);
    }

    const activeIdx = Math.max(0, Math.min(incomingTabs.length - 1, payload.activeIndex));
    const activeIncomingId = incomingTabs[activeIdx].id;

    // Deduplicate identical *clean* open tabs already in this window so we never end up with stale duplicates.
    let workingState = current;
    for (const item of payload.tabs) {
      if (!item.path) continue;
      const existing = findTabLocationByPath(item.path);
      if (existing && !isTabDirty(existing.tabId) && countTabsInState(workingState) > 1) {
        parkedTabsRef.current.delete(existing.tabId);
        workingState = removeTabFromState(workingState, existing.paneId, existing.tabId);
      }
    }

    const resolvedTargetPaneId = workingState.panes[targetPaneId] ? targetPaneId : workingState.activePaneId;

    if (placement.kind === "pane") {
      const next = splitPaneWithTabs(
        workingState,
        resolvedTargetPaneId,
        placement.edge,
        incomingTabs,
        activeIncomingId,
      );
      setPaneState(next);
      setDocMetaVersion((version) => version + 1);
      return true;
    }

    // Inserting into a pane's tab bar.
    paneHandlesRef.current.get(resolvedTargetPaneId)?.parkActiveTab();
    let next = workingState;
    for (let i = 0; i < incomingTabs.length; i += 1) {
      const tab = incomingTabs[i];
      next = insertTabInPane(next, resolvedTargetPaneId, tab, {
        beforeTabId: i === 0 ? placement.beforeTabId : undefined,
        afterActive: i > 0,
        activate: tab.id === activeIncomingId || i === 0,
      });
    }
    next = activateTabInState(next, resolvedTargetPaneId, activeIncomingId);
    setPaneState(next);
    setDocMetaVersion((version) => version + 1);
    return true;
  }, [rememberPath, setPaneState]);

  const moveItemToWindow = useCallback(async (item: DragItemIdentity, targetWindowId: number | null) => {
    if (!desktop.isNative) return;
    const payload = extractPayload(item);
    if (!payload || !payload.tabs.length) return;
    const ok = await desktop.moveToWindow({ targetWindowId, payload });
    if (ok) removeTransferredItem(item);
  }, [removeTransferredItem]);

  // Subscribe to native cross-window drag & transfer channels.
  useEffect(() => {
    if (!desktop.isNative) return;
    const unsubDrag = desktop.onDragState((state) => setNativeDragVisual(state));
    const unsubGeom = desktop.onRequestGeometry(() => reportGeometryNow());
    const unsubLocal = desktop.onCommitLocalDrop(({ item, placement }) => handleLocalDrop(item, placement));
    const unsubExtract = desktop.onExtractTransfer(({ requestId, item }) => {
      desktop.replyExtractTransfer(requestId, extractPayload(item));
    });
    const unsubComplete = desktop.onCompleteTransferSource((item) => removeTransferredItem(item));
    const unsubAccept = desktop.onAcceptTransfer(({ transferId, payload, placement }) => {
      const ok = acceptIncomingTransfer(payload, placement);
      desktop.replyAcceptTransfer(transferId, ok);
    });
    return () => {
      unsubDrag();
      unsubGeom();
      unsubLocal();
      unsubExtract();
      unsubComplete();
      unsubAccept();
    };
  }, [reportGeometryNow, handleLocalDrop, removeTransferredItem, acceptIncomingTransfer]);

  // Notify Electron main process that this window finished initial mount (completes detached-window handoff).
  useEffect(() => {
    if (desktop.isNative) desktop.notifyWindowReady();
  }, []);

  // Install pointer-capture tab & pane dragging on the root container.
  const canStartDragRef = useRef(true);
  useEffect(() => {
    const root = appRootRef.current;
    if (!root) return;
    return installWorkspaceDragging({
      root,
      getStage: () => stageRef.current,
      canStart: () => canStartDragRef.current,
      describeItem: (item) => {
        const group = paneStateRef.current.panes[item.paneId];
        if (!group) return null;
        if (item.kind === "tab") {
          const tab = group.tabs.find((entry) => entry.id === item.tabId);
          if (!tab) return null;
          return { title: tabLabel(tab), tabCount: 1 };
        }
        const activeTab = group.tabs.find((entry) => entry.id === group.activeTabId) ?? group.tabs[0];
        if (!activeTab) return null;
        return {
          title: tabLabel(activeTab),
          subtitle: group.tabs.length > 1 ? `+${group.tabs.length - 1}` : undefined,
          tabCount: group.tabs.length,
        };
      },
      onPress: (item) => {
        if (item.kind === "tab") activateTab(item.paneId, item.tabId, false);
        else focusPane(item.paneId, false);
      },
      onLocalDrop: (item, placement) => handleLocalDrop(item, placement),
      onBrowserPreview: (preview) => setBrowserDragVisual(preview),
    });
  }, [activateTab, focusPane, handleLocalDrop]);

  // ── Recovery Journal ────────────────────────────────────────────────────────────
  function buildRecoveryRecord(): RecoveryRecord {
    const activeHandle = getActiveHandle();
    const activeDoc: DocumentSnapshot = activeHandle?.getDocumentSnapshot() ?? {
      id: 0,
      revision: 0,
      markdown: "",
      path: null,
      savedMarkdown: "",
    };
    const activeTabId = paneStateRef.current.panes[paneStateRef.current.activePaneId]?.activeTabId;
    const others: { path: string | null; markdown: string; savedMarkdown: string }[] = [];

    for (const tab of allTabsInState(paneStateRef.current)) {
      if (tab.id === activeTabId) continue;
      const doc = getTabDocument(tab.id);
      if (doc && doc.markdown !== doc.savedMarkdown) {
        others.push({ path: doc.path, markdown: doc.markdown, savedMarkdown: doc.savedMarkdown });
      }
    }
    return { ...activeDoc, tabs: others };
  }

  if (!recoveryRef.current) {
    recoveryRef.current = new RecoveryJournal(
      (snapshot) => desktop.writeRecovery(snapshot),
      (cause) => showError(cause, "Recovery could not be saved."),
    );
  }

  useEffect(() => {
    if (recoveryReadyRef.current) recoveryRef.current!.schedule(buildRecoveryRecord());
  }, [activePaneSnapshot?.document, startupReady, paneState, docMetaVersion]);

  // ── Unsaved Confirmations & Tab Closing ─────────────────────────────────────────
  const askSaveChanges = async (name: string): Promise<"save" | "discard" | "cancel"> => {
    const response = await runNativeChoice({
      type: "warning",
      title: "Save changes?",
      message: `Do you want to save the changes you made to ${name}?`,
      detail: "Your changes will be lost if you don’t save them.",
      buttons: ["Save", "Don’t save", "Cancel"],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === null) return window.confirm(`Discard unsaved changes to ${name}?`) ? "discard" : "cancel";
    return response === 0 ? "save" : response === 1 ? "discard" : "cancel";
  };

  const guardUnsaved = useCallback(
    (paneId: string, action: PendingAction["action"], title: string, message: string) => {
      const handle = paneHandlesRef.current.get(paneId);
      if (document.querySelector("dialog[open]") || nativeDialogOpenRef.current || !handle?.finishRichInput()) return;
      handle.flushChange();
      const run = async () => {
        try { await action(); }
        catch (cause) { showError(cause, "The document could not be changed."); }
      };
      if (!handle.isDirty()) {
        void run();
        return;
      }
      setError(null);
      const nativeChoice = desktop.showMessageBox({
        type: "warning",
        title,
        message: title,
        detail: message,
        buttons: ["Save", "Don’t save", "Cancel"],
        defaultId: 0,
        cancelId: 2,
      });
      if (nativeChoice) {
        setNativeDialog(true);
        void nativeChoice.then(
          async (response) => {
            setNativeDialog(false);
            if (response === 0) {
              if (await handle.saveDocument(false)) await run();
            } else if (response === 1) {
              await run();
            }
          },
          (cause) => {
            setNativeDialog(false);
            showError(cause, "Could not confirm unsaved changes.");
          },
        );
        return;
      }
      setPendingAction({ action: run, title, message, paneId });
    },
    [setError, setNativeDialog, showError],
  );

  const requestCloseTab = useCallback(
    (paneId: string, tabId: string) => {
      const group = paneStateRef.current.panes[paneId];
      const tab = group?.tabs.find((entry) => entry.id === tabId);
      if (!group || !tab) return;
      if (group.activeTabId !== tabId || paneStateRef.current.activePaneId !== paneId) {
        if (!isTabDirty(tabId)) {
          removeTab(paneId, tabId);
          return;
        }
        if (!activateTab(paneId, tabId)) return;
      }
      const name = tabLabel(tab);
      guardUnsaved(
        paneId,
        () => removeTab(paneId, tabId),
        `Save changes to ${name}?`,
        "Your changes will be lost if you close this tab without saving.",
      );
    },
    [activateTab, guardUnsaved, removeTab],
  );

  const closeTabs = useCallback(
    async (entries: readonly Readonly<{ paneId: string; tabId: string }>[]) => {
      for (const { paneId, tabId } of entries) {
        const group = paneStateRef.current.panes[paneId];
        const tab = group?.tabs.find((entry) => entry.id === tabId);
        if (!group || !tab) continue;
        if (group.activeTabId === tabId) paneHandlesRef.current.get(paneId)?.flushChange();
        if (!isTabDirty(tabId)) {
          removeTab(paneId, tabId);
          continue;
        }
        if (!activateTab(paneId, tabId)) return;
        const choice = await askSaveChanges(tabLabel(tab));
        if (choice === "cancel") return;
        if (choice === "save" && !(await paneHandlesRef.current.get(paneId)?.saveDocument(false))) return;
        removeTab(paneId, tabId);
      }
    },
    [activateTab, removeTab],
  );

  const cycleTab = useCallback(
    (direction: 1 | -1) => {
      const activePaneId = paneStateRef.current.activePaneId;
      const group = paneStateRef.current.panes[activePaneId];
      if (!group || group.tabs.length < 2) return;
      const index = group.tabs.findIndex((tab) => tab.id === group.activeTabId);
      const target = group.tabs[(index + direction + group.tabs.length) % group.tabs.length];
      activateTab(activePaneId, target.id);
    },
    [activateTab],
  );

  const applyPathMoves = useCallback((moves: readonly Readonly<{ from: string; to: string }>[]) => {
    if (!moves.length) return;
    for (const handle of paneHandlesRef.current.values()) {
      const activePath = handle.getDocumentSnapshot().path;
      if (!activePath) continue;
      const mapped = applyMoves(activePath, moves);
      if (mapped !== activePath) handle.relocateActivePath(mapped);
    }
    for (const [id, parked] of parkedTabsRef.current) {
      const path = parked.stash.document.path;
      if (!path) continue;
      const mapped = applyMoves(path, moves);
      if (mapped !== path) {
        parkedTabsRef.current.set(id, {
          ...parked,
          stash: { ...parked.stash, document: { ...parked.stash.document, path: mapped } },
        });
      }
    }
    setRecents((current) =>
      current.map((item) => {
        const mapped = applyMoves(item.path, moves);
        return mapped === item.path ? item : { ...item, path: mapped, name: basenameOf(mapped) };
      }),
    );
    setDocMetaVersion((version) => version + 1);
  }, []);

  const closeTabsForDeletedPaths = useCallback(
    (deleted: readonly string[]) => {
      const toRemove: { paneId: string; tabId: string }[] = [];
      for (const paneId of listPaneIds(paneStateRef.current.root)) {
        const group = paneStateRef.current.panes[paneId];
        if (!group) continue;
        for (const tab of group.tabs) {
          const path = getTabDocument(tab.id)?.path;
          if (!path || !deleted.some((root) => isSameOrInside(root, path))) continue;
          if (group.activeTabId === tab.id) paneHandlesRef.current.get(paneId)?.flushChange();
          if (!isTabDirty(tab.id)) toRemove.push({ paneId, tabId: tab.id });
        }
      }
      for (const item of toRemove) removeTab(item.paneId, item.tabId);
      setRecents((current) => current.filter((item) => !deleted.some((root) => isSameOrInside(root, item.path))));
    },
    [removeTab],
  );

  const confirmCloseAll = async () => {
    if (document.querySelector("dialog[open]") || nativeDialogOpenRef.current) return false;
    for (const handle of paneHandlesRef.current.values()) {
      if (!handle.finishRichInput()) return false;
      handle.flushChange();
    }
    const dirtyEntries: { paneId: string; tab: EditorTab }[] = [];
    for (const paneId of listPaneIds(paneStateRef.current.root)) {
      const group = paneStateRef.current.panes[paneId];
      if (!group) continue;
      for (const tab of group.tabs) {
        if (isTabDirty(tab.id)) dirtyEntries.push({ paneId, tab });
      }
    }
    if (!dirtyEntries.length) return true;
    if (dirtyEntries.length === 1) {
      const { paneId, tab } = dirtyEntries[0];
      if (!activateTab(paneId, tab.id)) return false;
      const choice = await askSaveChanges(tabLabel(tab));
      if (choice === "cancel") return false;
      return choice === "discard" || Boolean(await paneHandlesRef.current.get(paneId)?.saveDocument(false));
    }
    const names = dirtyEntries.map((entry) => tabLabel(entry.tab));
    const response = await runNativeChoice({
      type: "warning",
      title: "Save changes?",
      message: `Do you want to save the changes to ${dirtyEntries.length} files?`,
      detail: `${names.slice(0, 8).join("\n")}${names.length > 8 ? `\n…and ${names.length - 8} more` : ""}\n\nYour changes will be lost if you don’t save them.`,
      buttons: ["Save All", "Don’t save", "Cancel"],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === null || response === 2) return false;
    if (response === 1) return true;
    for (const { paneId, tab } of dirtyEntries) {
      if (!activateTab(paneId, tab.id)) return false;
      if (!(await paneHandlesRef.current.get(paneId)?.saveDocument(false))) return false;
    }
    return true;
  };

  const restoreRecovered = (recovery: RecoveryRecord) => {
    const activePaneId = paneStateRef.current.activePaneId;
    const handle = paneHandlesRef.current.get(activePaneId);
    handle?.replaceActiveDocument(recovery.path, recovery.markdown, recovery.savedMarkdown, true);
    if (recovery.path) desktop.restoreDiskBaseline(recovery.path, recovery.savedMarkdown);

    let untitled = recovery.path ? 0 : 1;
    let next = paneStateRef.current;
    for (const tab of recovery.tabs ?? []) {
      const id = `tab-${++tabSequenceRef.current}`;
      parkedTabsRef.current.set(id, createParkedTab(tab.path, tab.markdown, tab.savedMarkdown));
      next = insertTabInPane(next, activePaneId, { id, untitled: tab.path ? 0 : ++untitled }, { activate: false });
      if (tab.path) desktop.restoreDiskBaseline(tab.path, tab.savedMarkdown);
    }
    setPaneState(next);
    setDocMetaVersion((version) => version + 1);
  };

  const recoveryDetail = (recovery: RecoveryRecord) => {
    const others = recovery.tabs?.length ?? 0;
    const name = documentNameFromPath(recovery.path);
    return others
      ? `Unsaved changes to ${name} and ${others} other ${others === 1 ? "document" : "documents"} were recovered from the previous session.`
      : `Unsaved changes to ${name} were recovered from the previous session.`;
  };

  // ── Document & Folder Opening ───────────────────────────────────────────────────
  const openAsync = useCallback(
    async <T,>(load: () => Promise<T | null>, accept: (value: T) => void, onFailure: (error: unknown) => void) => {
      const version = ++openVersionRef.current;
      try {
        const value = await load();
        if (value !== null && version === openVersionRef.current) accept(value);
      } catch (cause) {
        if (version === openVersionRef.current) onFailure(cause);
      }
    },
    [],
  );

  const openPath = useCallback(
    async (path: string, preferredPaneId?: string) => {
      const existing = findTabLocationByPath(path);
      if (existing) {
        activateTab(existing.paneId, existing.tabId);
        return;
      }
      await openAsync(
        async () => {
          if (!desktop.isNative && browserFileReaderRef.current) {
            return await browserFileReaderRef.current(path);
          }
          return await desktop.readDocument(path);
        },
        (content) => openInTab(path, content, preferredPaneId),
        (cause) => showError(cause, `Could not open ${documentNameFromPath(path)}.`),
      );
    },
    [activateTab, openAsync, openInTab, showError],
  );

  const openDocument = useCallback(async () => {
    await openAsync(
      () => desktop.openDocument(),
      (opened) => openInTab(opened.path, opened.content),
      (cause) => showError(cause, "The document could not be opened."),
    );
  }, [openAsync, openInTab, showError]);

  const openFolderPath = useCallback(
    async (folderPath: string, switchTab = true) => {
      try {
        const tree = await desktop.listFolder(folderPath);
        if (!tree) return;
        browserFileReaderRef.current = null;
        workspaceFollowsDocumentRef.current = false;
        setWorkspaceTree(tree);
        try { localStorage.setItem(WORKSPACE_FOLDER_KEY, tree.rootPath); } catch { /* ignore */ }
        if (switchTab) {
          setSidebarOpen(true);
          setSidebarTab("files");
        }
      } catch (cause) {
        showError(cause, "Could not open that folder.");
      }
    },
    [showError],
  );

  const openFolder = useCallback(async () => {
    try {
      const opened = await desktop.openFolder();
      if (!opened) return;
      browserFileReaderRef.current = opened.readBrowserFile ?? null;
      workspaceFollowsDocumentRef.current = false;
      setWorkspaceTree(opened.tree);
      if (desktop.isNative) {
        try { localStorage.setItem(WORKSPACE_FOLDER_KEY, opened.tree.rootPath); } catch { /* ignore */ }
      }
      setSidebarOpen(true);
      setSidebarTab("files");
    } catch (cause) {
      showError(cause, "The folder could not be opened.");
    }
  }, [showError]);

  const refreshWorkspaceFolder = useCallback(async () => {
    if (!workspaceTree || !desktop.isNative) return;
    const tree = await desktop.listFolder(workspaceTree.rootPath);
    if (tree) setWorkspaceTree(tree);
  }, [workspaceTree]);

  const copyText = useCallback(
    async (text: string, notice: string) => {
      try {
        const nativeClipboard = desktop.getClipboard();
        if (nativeClipboard?.write) await nativeClipboard.write({ text });
        else await navigator.clipboard.writeText(text);
        flashNotice(notice);
      } catch (cause) {
        showError(cause, "Could not copy to the clipboard.");
      }
    },
    [flashNotice, showError],
  );

  const findInFolder = useCallback(
    (folderPath?: string) => {
      const root = workspaceTree?.rootPath;
      setSidebarOpen(true);
      setSidebarTab("search");
      setSearchScope(
        root && folderPath && folderPath !== root && isSameOrInside(root, folderPath)
          ? { path: folderPath, label: relativeToRoot(root, folderPath) }
          : null,
      );
      setSearchPanelFocus((token) => token + 1);
    },
    [workspaceTree?.rootPath],
  );

  const workspaceActions = useMemo(
    () => ({
      openFile: (path: string) => { void openPath(path); },
      create: async (kind: "file" | "folder", directory: string, name: string) => {
        if (!workspaceTree) return null;
        try {
          const created =
            kind === "file"
              ? await desktop.createFileInFolder(directory, name)
              : await desktop.createFolder(directory, name);
          await refreshWorkspaceFolder();
          if (kind === "file") await openPath(created);
          return created;
        } catch (cause) {
          showError(cause, kind === "file" ? "Could not create that file." : "Could not create that folder.");
          return null;
        }
      },
      rename: async (path: string, newName: string) => {
        try {
          const renamed = await desktop.renamePath(path, newName);
          applyPathMoves([{ from: path, to: renamed }]);
          await refreshWorkspaceFolder();
          return renamed;
        } catch (cause) {
          showError(cause, "Could not rename that item.");
          return null;
        }
      },
      move: async (paths: readonly string[], targetDirectory: string) => {
        try {
          const result = await desktop.movePaths(paths, targetDirectory);
          applyPathMoves(result.moves);
          if (result.errors.length) setError(result.errors.join(" "));
          await refreshWorkspaceFolder();
          if (result.moves.length) {
            flashNotice(
              result.moves.length === 1
                ? `Moved ${basenameOf(result.moves[0].to)}`
                : `Moved ${result.moves.length} items`,
            );
          }
          return result.moves;
        } catch (cause) {
          showError(cause, "Could not move those items.");
          return [];
        }
      },
      trash: async (paths: readonly string[]) => {
        if (!paths.length) return;
        const bin = desktop.isWindows ? "Recycle Bin" : "Trash";
        const names = paths.map(basenameOf);
        const response = await runNativeChoice({
          type: "warning",
          title: "Delete",
          message:
            paths.length === 1
              ? `Are you sure you want to delete “${names[0]}”?`
              : `Are you sure you want to delete the following ${paths.length} items?`,
          detail: `${paths.length > 1 ? `${names.slice(0, 10).join("\n")}${names.length > 10 ? `\n…and ${names.length - 10} more` : ""}\n\n` : ""}You can restore ${paths.length === 1 ? "it" : "them"} from the ${bin}.`,
          buttons: [`Move to ${bin}`, "Cancel"],
          defaultId: 0,
          cancelId: 1,
        });
        if (response !== 0) return;
        try {
          const result = await desktop.trashPaths(paths);
          closeTabsForDeletedPaths([...result.trashed, ...result.deletedPermanently]);
          if (result.errors.length) setError(result.errors.join(" "));
          else if (result.deletedPermanently.length) {
            const count = result.deletedPermanently.length;
            const summary = `${bin} is unavailable, so ${count === 1 ? `“${basenameOf(result.deletedPermanently[0])}”` : `${count} items`} ${count === 1 ? "was" : "were"} deleted permanently.`;
            const choice = await runNativeChoice({
              type: "warning",
              title: "Deleted Permanently",
              message: summary,
              buttons: ["OK"],
              defaultId: 0,
              cancelId: 0,
            });
            if (choice === null) flashNotice(summary);
          }
          await refreshWorkspaceFolder();
        } catch (cause) {
          showError(cause, "Could not delete those items.");
        }
      },
      reveal: (path: string) => desktop.revealFile(path),
      copyPaths: (paths: readonly string[], relative: boolean) => {
        const root = workspaceTree?.rootPath;
        const text = paths.map((path) => (relative && root ? relativeToRoot(root, path) : path)).join("\n");
        void copyText(text, paths.length === 1 ? "Copied path" : `Copied ${paths.length} paths`);
      },
      findInFolder: (path: string) => findInFolder(path),
      showMenu: (items: readonly NativeContextMenuItem[], x: number, y: number) => desktop.popupMenu(items, x, y),
    }),
    [workspaceTree, openPath, refreshWorkspaceFolder, applyPathMoves, closeTabsForDeletedPaths, copyText, findInFolder, runNativeChoice, showError, flashNotice, setError],
  );

  const runFolderSearch = useCallback(
    async (options: FolderSearchOptions) => {
      const tree = workspaceTree;
      if (!tree) return { files: [], totalMatches: 0, searchedFiles: 0, truncated: false };
      const scopePath = searchScope?.path ?? tree.rootPath;
      const reader = browserFileReaderRef.current;
      return await desktop.searchFolder(
        scopePath,
        options,
        reader
          ? {
              files: tree.files.filter((file) => {
                if (!searchScope) return true;
                const scoped = relativeToRoot(tree.rootPath, searchScope.path);
                return file.relativePath === scoped || file.relativePath.startsWith(`${scoped}/`);
              }),
              read: reader,
            }
          : undefined,
      );
    },
    [workspaceTree, searchScope],
  );

  const openSearchResult = useCallback(
    async (file: FolderSearchFile, line: FolderSearchLine, options: FolderSearchOptions) => {
      await openPath(file.path);
      const activePaneId = paneStateRef.current.activePaneId;
      const activeTabId = paneStateRef.current.panes[activePaneId]?.activeTabId;
      const handle = paneHandlesRef.current.get(activePaneId);
      if (!handle || !activeTabId || getTabDocument(activeTabId)?.path !== file.path) return;
      handle.revealMatch(
        { query: options.query, caseSensitive: options.caseSensitive ?? false, wholeWord: options.wholeWord ?? false },
        line.occurrence,
      );
    },
    [openPath],
  );

  const showTabMenu = useCallback(
    async (paneId: string, tabId: string, x: number, y: number) => {
      const state = paneStateRef.current;
      const group = state.panes[paneId];
      if (!group) return;
      const list = group.tabs;
      const index = list.findIndex((tab) => tab.id === tabId);
      const path = getTabDocument(tabId)?.path ?? null;
      const root = workspaceTree?.rootPath;
      const inWorkspace = Boolean(path && root && isSameOrInside(root, path));
      const split = isSplitLayout(state.root);
      const otherWindows = desktop.isNative ? await desktop.listOtherWindows() : [];
      const totalTabs = countTabsInState(state);

      const items: NativeContextMenuItem[] = [
        { type: "action", id: "close", label: "Close", shortcut: desktop.isMac ? "⌘W" : "Ctrl+W" },
        { type: "action", id: "closeOthers", label: "Close Others", enabled: list.length > 1 },
        { type: "action", id: "closeRight", label: "Close to the Right", enabled: index < list.length - 1 },
        { type: "action", id: "closeSaved", label: "Close Saved" },
        { type: "action", id: "closeAll", label: "Close All" },
        { type: "separator" },
        { type: "action", id: "splitRight", label: "Split Right", shortcut: desktop.isMac ? "⌘\\" : "Ctrl+\\" },
        { type: "action", id: "splitDown", label: "Split Down", shortcut: desktop.isMac ? "⌘⌥\\" : "Ctrl+Alt+\\" },
        ...(desktop.isNative
          ? [
              {
                type: "action" as const,
                id: "moveToNewWindow",
                label: "Move to New Window",
                enabled: totalTabs > 1,
              },
              ...(otherWindows.length > 0
                ? [
                    {
                      type: "submenu" as const,
                      id: "moveToWindow",
                      label: "Move to Window",
                      items: otherWindows.map((win) => ({
                        type: "action" as const,
                        id: `moveToWindow:${win.id}`,
                        label: win.title,
                      })),
                    },
                  ]
                : []),
            ]
          : []),
        ...(split
          ? [
              { type: "separator" as const },
              {
                type: "action" as const,
                id: "toggleZoom",
                label: state.zoomedPaneId === paneId ? "Restore Split Panes" : "Maximize Pane",
                shortcut: desktop.isMac ? "⌘⇧↵" : "Ctrl+Shift+Enter",
              },
              { type: "action" as const, id: "closePane", label: "Close Pane" },
            ]
          : []),
        { type: "separator" },
        { type: "action", id: "copyPath", label: "Copy Path", enabled: Boolean(path) },
        { type: "action", id: "copyRelativePath", label: "Copy Relative Path", enabled: inWorkspace },
        { type: "separator" },
        { type: "action", id: "reveal", label: revealLabel, enabled: Boolean(path) },
        { type: "action", id: "revealInSidebar", label: "Reveal in Sidebar", enabled: inWorkspace },
      ];

      const choice = await desktop.popupMenu(items, x, y);
      if (!choice) return;
      if (choice.startsWith("moveToWindow:")) {
        const targetId = Number(choice.slice("moveToWindow:".length));
        if (Number.isInteger(targetId)) void moveItemToWindow({ kind: "tab", paneId, tabId }, targetId);
        return;
      }
      switch (choice) {
        case "close": requestCloseTab(paneId, tabId); break;
        case "closeOthers": void closeTabs(list.filter((tab) => tab.id !== tabId).map((tab) => ({ paneId, tabId: tab.id }))); break;
        case "closeRight": void closeTabs(list.slice(index + 1).map((tab) => ({ paneId, tabId: tab.id }))); break;
        case "closeSaved": void closeTabs(list.filter((tab) => !isTabDirty(tab.id)).map((tab) => ({ paneId, tabId: tab.id }))); break;
        case "closeAll": void closeTabs(list.map((tab) => ({ paneId, tabId: tab.id }))); break;
        case "splitRight": splitTabOut(paneId, tabId, "columns"); break;
        case "splitDown": splitTabOut(paneId, tabId, "rows"); break;
        case "moveToNewWindow": void moveItemToWindow({ kind: "tab", paneId, tabId }, null); break;
        case "toggleZoom": handleToggleZoom(paneId); break;
        case "closePane": void closeTabs(list.map((tab) => ({ paneId, tabId: tab.id }))); break;
        case "copyPath": if (path) void copyText(path, "Copied path"); break;
        case "copyRelativePath": if (path && root) void copyText(relativeToRoot(root, path), "Copied relative path"); break;
        case "reveal": if (path) desktop.revealFile(path); break;
        case "revealInSidebar":
          if (path) {
            setSidebarOpen(true);
            setSidebarTab("files");
            setTreeReveal((current) => ({ path, token: (current?.token ?? 0) + 1 }));
          }
          break;
        default: break;
      }
    },
    [workspaceTree?.rootPath, revealLabel, requestCloseTab, closeTabs, splitTabOut, moveItemToWindow, handleToggleZoom, copyText],
  );

  // ── Window Lifecycle (Close, Recovery, Open-File, Folder Follow) ────────────────
  useEffect(() => {
    return desktop.installCloseHandler(() => {
      if (closeRequestedRef.current) return;
      void confirmCloseAll().then(
        (confirmed) => {
          if (!confirmed) return;
          closeRequestedRef.current = true;
          const activeDoc = getActiveHandle()?.getDocumentSnapshot() ?? {
            id: 0,
            revision: 0,
            markdown: "",
            path: null,
            savedMarkdown: "",
          };
          recoveryRef.current!.schedule({ ...activeDoc, savedMarkdown: activeDoc.markdown, tabs: [] });
          void recoveryRef.current!
            .flush()
            .then(() => {
              for (const handle of paneHandlesRef.current.values()) handle.flushChange();
              const current = getActiveHandle()?.getDocumentSnapshot();
              if (current && (current.id !== activeDoc.id || current.revision !== activeDoc.revision)) {
                closeRequestedRef.current = false;
                recoveryRef.current!.schedule(buildRecoveryRecord());
                return;
              }
              desktop.forceClose();
            })
            .catch((cause) => {
              closeRequestedRef.current = false;
              showError(cause, "Recovery could not be saved before closing.");
            });
        },
        (cause) => showError(cause, "Could not confirm unsaved changes."),
      );
    });
  }, [showError, activateTab]);

  useEffect(() => {
    const unsubscribe = desktop.onOpenPath((path) => { void openPath(path); });
    if (windowInit.kind !== "primary") {
      return unsubscribe;
    }

    let cancelled = false;
    void desktop.readRecovery().then(
      (recovery) => {
        if (cancelled) return;
        setStartupReady(true);
        if (recovery) {
          const nativeChoice = desktop.showMessageBox({
            type: "question",
            title: "Recover your document?",
            message: "Recover your document?",
            detail: recoveryDetail(recovery),
            buttons: ["Restore", "Discard recovery"],
            defaultId: 0,
            cancelId: 1,
          });
          if (nativeChoice) {
            setNativeDialog(true);
            void nativeChoice.then(
              (response) => {
                setNativeDialog(false);
                if (cancelled) return;
                if (response === 0) {
                  restoreRecovered(recovery);
                  recoveryReadyRef.current = true;
                } else {
                  recoveryReadyRef.current = true;
                  recoveryRef.current!.schedule(buildRecoveryRecord());
                  const startupPath = windowInit.startupPath ?? desktop.getStartupPath();
                  if (startupPath) void openPath(startupPath);
                }
              },
              (cause) => {
                setNativeDialog(false);
                if (!cancelled) showError(cause, "Could not confirm document recovery.");
              },
            );
          } else {
            setRecoveryCandidate(recovery);
          }
        } else {
          recoveryReadyRef.current = true;
          const startupPath = windowInit.startupPath ?? desktop.getStartupPath();
          void (async () => {
            if (desktop.isNative && preferences.restoreSession) {
              const stored = readStoredWorkspaceSession();
              if (stored) {
                const loaded = new Map<string, string>();
                await Promise.all(
                  listSessionPaths(stored).map(async (filePath) => {
                    try {
                      loaded.set(filePath, await desktop.readDocument(filePath));
                    } catch {
                      // Skip files that were deleted or moved since last session.
                    }
                  }),
                );
                if (cancelled) return;
                const rebuilt = rebuildPaneStateFromSession(stored, loaded, () => `tab-${++tabSequenceRef.current}`);
                if (rebuilt) {
                  parkedTabsRef.current.clear();
                  for (const [tabId, file] of rebuilt.tabFiles) {
                    parkedTabsRef.current.set(tabId, createParkedTab(file.path, file.content));
                  }
                  setPaneState(rebuilt.state);
                  setDocMetaVersion((version) => version + 1);
                }
              }
            }
            if (!cancelled && startupPath) {
              await openPath(startupPath);
            }
          })();
        }
      },
      (cause) => {
        if (!cancelled) {
          setStartupReady(true);
          showError(cause, "Recovery could not be read. It has been left intact.");
        }
      },
    );
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [openPath, setNativeDialog, showError, windowInit]);

  useEffect(() => {
    if (!desktop.isNative || !preferences.restoreSession) return;
    try {
      const savedFolder = localStorage.getItem(WORKSPACE_FOLDER_KEY);
      if (savedFolder) void openFolderPath(savedFolder, false);
    } catch { /* ignore */ }
  }, [openFolderPath]);

  // Persist open disk-backed tabs and split layout so the workspace reopens seamlessly.
  useEffect(() => {
    if (!desktop.isNative || windowInit.kind !== "primary" || !startupReady) return;
    if (!preferences.restoreSession) {
      storeWorkspaceSession(null);
      return;
    }
    const session = captureWorkspaceSession(paneState, (tabId) => getTabDocument(tabId)?.path ?? null);
    storeWorkspaceSession(session);
  }, [paneState, docMetaVersion, startupReady, preferences.restoreSession, windowInit.kind]);

  const activeDocSnapshot: DocumentSnapshot = activePaneSnapshot?.document ?? {
    id: 0,
    revision: 0,
    markdown: "",
    path: null,
    savedMarkdown: "",
  };
  const dirty = activePaneSnapshot?.dirty ?? false;
  const saving = activePaneSnapshot?.saving ?? false;
  const exporting = activePaneSnapshot?.exporting ?? false;
  const sourceMode = activePaneSnapshot?.sourceMode ?? false;
  const documentName = documentNameFromPath(activeDocSnapshot.path);
  const outline = activePaneSnapshot?.outline ?? [];
  const wordCount = activePaneSnapshot?.wordCount ?? 0;
  const characterCount = activePaneSnapshot?.characterCount ?? 0;
  const selectionWords = activePaneSnapshot?.selectionWords ?? 0;
  const sourceConversionWarning = activePaneSnapshot?.sourceConversionWarning ?? null;
  const searchOpen = activePaneSnapshot?.searchOpen ?? false;

  // Typora-style Files tab: follow the active document's folder when no folder was explicitly opened.
  useEffect(() => {
    const path = activeDocSnapshot.path;
    if (!desktop.isNative || !path) return;
    try { if (localStorage.getItem(WORKSPACE_FOLDER_KEY)) return; } catch { /* ignore */ }
    if (workspaceTree && !workspaceFollowsDocumentRef.current) return;
    const folder = desktop.parentDirectory(path);
    if (!folder || workspaceTree?.rootPath === folder) return;
    if (workspaceTree && isSameOrInside(workspaceTree.rootPath, path)) return;
    let cancelled = false;
    void desktop.listFolder(folder).then(
      (tree) => {
        if (cancelled || !tree) return;
        try { if (localStorage.getItem(WORKSPACE_FOLDER_KEY)) return; } catch { /* ignore */ }
        workspaceFollowsDocumentRef.current = true;
        browserFileReaderRef.current = null;
        setWorkspaceTree(tree);
      },
      () => undefined,
    );
    return () => { cancelled = true; };
  }, [activeDocSnapshot.path, workspaceTree]);

  useEffect(() => {
    desktop.setThemeSource(theme.colorScheme === "auto" ? "system" : theme.colorScheme);
  }, [theme.colorScheme]);

  const hasWebDialog = Boolean(
    pendingAction
      || recoveryCandidate
      || tableSaveWarning
      || quickOpenOpen
      || linkRequest
      || (!desktop.isNative && (sourceConversionWarning || sourceEdit || shortcutsOpen || preferencesOpen)),
  );
  const hasOpenDialog = Boolean(nativeDialogOpen || hasWebDialog);
  hasOpenDialogRef.current = hasOpenDialog;
  canStartDragRef.current = !hasOpenDialog && startupReady;

  useLayoutEffect(() => {
    if (!desktop.isWindows) return;
    const syncOverlay = () => {
      const surfaceElement = focusMode && !hasWebDialog ? appRootRef.current : titlebarRef.current;
      const textElement = titlebarRef.current ?? appRootRef.current;
      if (!surfaceElement || !textElement) return;
      const surfaceStyle = getComputedStyle(surfaceElement);
      const textStyle = getComputedStyle(textElement);
      desktop.setTitleBarOverlay({
        color: cssColorToHex(surfaceStyle.backgroundColor, "#ffffff", hasWebDialog),
        symbolColor: cssColorToHex(textStyle.color, "#1f2328", hasWebDialog),
        height: 44,
      });
    };
    syncOverlay();
    const frame = window.requestAnimationFrame(syncOverlay);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", syncOverlay);
    return () => {
      window.cancelAnimationFrame(frame);
      media.removeEventListener("change", syncOverlay);
    };
  }, [theme.id, theme.colorScheme, activeUserTheme?.id, activeUserTheme?.css, hasWebDialog, focusMode]);

  useEffect(() => {
    const anyDirty = allTabsInState(paneState).some((tab) => isTabDirty(tab.id));
    desktop.setWindowState({
      title: `${dirty ? "• " : ""}${documentName} — Markora`,
      dirty: anyDirty,
      filePath: activeDocSnapshot.path,
    });
  }, [dirty, documentName, activeDocSnapshot.path, paneState, docMetaVersion]);

  useEffect(() => {
    const serialized = JSON.stringify(recents);
    if (localStorage.getItem(RECENTS_KEY) !== serialized) {
      localStorage.setItem(RECENTS_KEY, serialized);
    }
  }, [recents]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === RECENTS_KEY) {
        setRecents(readStoredRecents());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth)); } catch { /* ignore */ }
  }, [sidebarWidth]);

  const didMountSidebarRef = useRef(false);
  useEffect(() => {
    if (!didMountSidebarRef.current) {
      didMountSidebarRef.current = true;
      return;
    }
    try { localStorage.setItem(SIDEBAR_OPEN_KEY, String(sidebarOpen)); } catch { /* ignore */ }
  }, [sidebarOpen]);

  const didMountToolbarRef = useRef(false);
  useEffect(() => {
    if (!didMountToolbarRef.current) {
      didMountToolbarRef.current = true;
      return;
    }
    try { localStorage.setItem(TOOLBAR_OPEN_KEY, String(showToolbar)); } catch { /* ignore */ }
  }, [showToolbar]);

  const startSidebarResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = sidebarWidthRef.current;
    let collapsing = false;
    setSidebarResizing(true);
    setSidebarCollapsing(false);
    const onMove = (move: PointerEvent) => {
      const raw = startWidth + move.clientX - startX;
      if (raw < SIDEBAR_COLLAPSE_THRESHOLD) {
        if (!collapsing) {
          collapsing = true;
          setSidebarCollapsing(true);
        }
        setSidebarWidth(SIDEBAR_MIN_WIDTH);
      } else {
        if (collapsing) {
          collapsing = false;
          setSidebarCollapsing(false);
        }
        setSidebarWidth(clampSidebarWidth(raw));
      }
    };
    const onEnd = (endEvent: Event) => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      setSidebarResizing(false);
      setSidebarCollapsing(false);
      if (collapsing && endEvent.type === "pointerup") {
        setSidebarWidth(startWidth);
        setSidebarOpen(false);
      }
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  }, []);

  // Native source-conversion warning dialog.
  useEffect(() => {
    if (!sourceConversionWarning || !desktop.isNative) return;
    let cancelled = false;
    const nativeChoice = desktop.showMessageBox({
      type: "warning",
      title: "Review source conversion",
      message: "Review source conversion",
      detail: `${sourceConversionWarning} Editing Markdown source may flatten this structure. You can undo the change to recover the rich document.`,
      buttons: ["Keep rich text", "Continue to source"],
      defaultId: 0,
      cancelId: 0,
    });
    if (!nativeChoice) return;
    setNativeDialog(true);
    void nativeChoice.then(
      (response) => {
        setNativeDialog(false);
        if (cancelled) return;
        const handle = getActiveHandle();
        handle?.dismissSourceWarning();
        if (response === 1) handle?.toggleSourceMode(true);
      },
      (cause) => {
        setNativeDialog(false);
        getActiveHandle()?.dismissSourceWarning();
        if (!cancelled) showError(cause, "Could not confirm source conversion.");
      },
    );
    return () => { cancelled = true; };
  }, [sourceConversionWarning, setNativeDialog, showError]);

  // Drag-and-drop external Markdown files from OS onto any pane.
  const requestDroppedDocument = useCallback(
    async (file: File, targetPaneId?: string) => {
      await openAsync(
        () => desktop.openDroppedDocument(file),
        (opened) => openInTab(opened.path, opened.content, targetPaneId),
        (cause) => showError(cause, `Could not open ${file.name}.`),
      );
    },
    [openAsync, openInTab, showError],
  );

  useEffect(() => {
    const resetDropTarget = () => {
      dragDepthRef.current = 0;
      setDropFileName(null);
    };
    const handleDragEnter = (event: DragEvent) => {
      if (!event.dataTransfer) return;
      const file = markdownFileFromTransfer(event.dataTransfer);
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current += 1;
      setDropFileName(file.name);
    };
    const handleDragOver = (event: DragEvent) => {
      if (!event.dataTransfer) return;
      const file = markdownFileFromTransfer(event.dataTransfer);
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      setDropFileName(file.name);
    };
    const handleDragLeave = (event: DragEvent) => {
      if (dragDepthRef.current === 0) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDropFileName(null);
    };
    const handleDrop = (event: DragEvent) => {
      if (!event.dataTransfer) return;
      const file = markdownFileFromTransfer(event.dataTransfer);
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      const targetPaneId =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>(".app-pane[data-pane-id]")?.dataset.paneId
          : undefined;
      resetDropTarget();
      void requestDroppedDocument(file, targetPaneId);
    };

    window.addEventListener("dragenter", handleDragEnter, true);
    window.addEventListener("dragover", handleDragOver, true);
    window.addEventListener("dragleave", handleDragLeave, true);
    window.addEventListener("drop", handleDrop, true);
    window.addEventListener("dragend", resetDropTarget, true);
    return () => {
      window.removeEventListener("dragenter", handleDragEnter, true);
      window.removeEventListener("dragover", handleDragOver, true);
      window.removeEventListener("dragleave", handleDragLeave, true);
      window.removeEventListener("drop", handleDrop, true);
      window.removeEventListener("dragend", resetDropTarget, true);
    };
  }, [requestDroppedDocument]);

  // History beforeinput and global keyboard shortcuts.
  useEffect(() => {
    const onHistoryInput = (event: InputEvent) => {
      if (event.isComposing || !(event.target instanceof Element) || !event.target.closest(".app-editor, .app-source-editor")) return;
      if (event.target.closest("textarea, input")) return;
      if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return;
      event.preventDefault();
      event.stopPropagation();
      actions.run(event.inputType === "historyUndo" ? "undo" : "redo");
    };
    window.addEventListener("beforeinput", onHistoryInput, true);
    return () => window.removeEventListener("beforeinput", onHistoryInput, true);
  }, [actions]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const activeHandle = getActiveHandle();
      if (
        event.key === "Escape"
        && searchOpen
        && !event.isComposing
        && !document.querySelector("dialog[open], .mdw-slash-menu, .mdw-alert-picker")
      ) {
        event.preventDefault();
        activeHandle?.closeSearch();
        return;
      }
      if (document.querySelector("dialog[open]") || event.isComposing) return;
      const ownsHistory =
        event.target instanceof Element
        && !event.target.closest("textarea, input")
        && Boolean(event.target.closest(".app-editor, .app-source-editor"));
      if (
        ownsHistory
        && !activeHandle?.isSourceMode()
        && (event.ctrlKey || event.metaKey)
        && event.shiftKey
        && !event.altKey
        && event.key.toLowerCase() === "v"
      ) {
        event.preventDefault();
        event.stopPropagation();
        void activeHandle?.pasteAsPlainText();
        return;
      }
      const action = matchApplicationShortcut(event, ownsHistory);
      if (!action || (RICH_ONLY_ACTIONS.has(action) && activeHandle?.isSourceMode())) return;
      event.preventDefault();
      event.stopPropagation();
      actions.run(action);
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [actions, searchOpen]);

  // ── Application Actions & Menus ─────────────────────────────────────────────────
  const canInteract = () => {
    const handle = getActiveHandle();
    return !hasOpenDialog && !handle?.isComposing();
  };
  const canEditHistory = () => {
    const snap = getActiveHandle()?.getUiSnapshot();
    return canInteract() && Boolean(snap?.canEditHistory);
  };
  const canRichEdit = () => {
    const snap = getActiveHandle()?.getUiSnapshot();
    return canInteract() && startupReady && Boolean(snap?.canEditRich);
  };

  actionBindings.current = {
    new: { enabled: canInteract, run: () => newTab() },
    newWindow: { enabled: canInteract, run: () => { desktop.newWindow(); } },
    open: { enabled: canInteract, run: openDocument },
    openFolder: { enabled: canInteract, run: openFolder },
    quickOpen: { enabled: canInteract, run: () => openQuickOpen("files") },
    commandPalette: { enabled: canInteract, run: () => openQuickOpen("commands") },
    save: { enabled: () => canInteract() && !getActiveHandle()?.isSaving(), run: async () => { await getActiveHandle()?.saveDocument(false); } },
    saveAs: { enabled: () => canInteract() && !getActiveHandle()?.isSaving(), run: async () => { await getActiveHandle()?.saveDocument(true); } },
    undo: { enabled: () => canEditHistory() && Boolean(getActiveHandle()?.getController().history.canUndo), run: () => getActiveHandle()?.navigateHistory("undo") },
    redo: { enabled: () => canEditHistory() && Boolean(getActiveHandle()?.getController().history.canRedo), run: () => getActiveHandle()?.navigateHistory("redo") },
    exportHtml: { enabled: () => canInteract() && !getActiveHandle()?.getUiSnapshot().exporting, run: () => getActiveHandle()?.exportDocument("html") },
    exportPdf: { enabled: () => canInteract() && !getActiveHandle()?.getUiSnapshot().exporting, run: () => getActiveHandle()?.exportDocument("pdf") },
    math: { enabled: () => canInteract() && startupReady && !getActiveHandle()?.isSourceMode() && !getActiveHandle()?.getUiSnapshot().exporting, run: () => getActiveHandle()?.openMath() },
    search: { enabled: canInteract, run: () => getActiveHandle()?.openSearch() },
    source: { enabled: canInteract, run: () => getActiveHandle()?.toggleSourceMode() },
    sidebar: { enabled: canInteract, run: () => setSidebarOpen((open) => !open) },
    toolbar: { enabled: canInteract, run: () => setShowToolbar((open) => !open) },
    focus: { enabled: canInteract, run: () => setFocusMode((on) => !on) },
    typewriter: { enabled: canInteract, run: () => setPreferences((current) => ({ ...current, typewriterMode: !current.typewriterMode })) },
    splitRight: { enabled: canInteract, run: () => splitPane(paneStateRef.current.activePaneId, "columns") },
    splitDown: { enabled: canInteract, run: () => splitPane(paneStateRef.current.activePaneId, "rows") },
    toggleZoomPane: { enabled: () => canInteract() && isSplitLayout(paneStateRef.current.root), run: () => handleToggleZoom(paneStateRef.current.activePaneId) },
    focusNextPane: { enabled: () => canInteract() && isSplitLayout(paneStateRef.current.root), run: () => handleFocusAdjacentPane(1) },
    focusPreviousPane: { enabled: () => canInteract() && isSplitLayout(paneStateRef.current.root), run: () => handleFocusAdjacentPane(-1) },
    link: { enabled: canRichEdit, run: () => getActiveHandle()?.insertLink() },
    table: { enabled: canRichEdit, run: () => getActiveHandle()?.createTable() },
    horizontalRule: { enabled: canRichEdit, run: () => getActiveHandle()?.insertHorizontalRule() },
    paragraph: { enabled: canRichEdit, run: () => getActiveHandle()?.setParagraph() },
    heading1: { enabled: canRichEdit, run: () => getActiveHandle()?.setHeading(1) },
    heading2: { enabled: canRichEdit, run: () => getActiveHandle()?.setHeading(2) },
    heading3: { enabled: canRichEdit, run: () => getActiveHandle()?.setHeading(3) },
    heading4: { enabled: canRichEdit, run: () => getActiveHandle()?.setHeading(4) },
    heading5: { enabled: canRichEdit, run: () => getActiveHandle()?.setHeading(5) },
    heading6: { enabled: canRichEdit, run: () => getActiveHandle()?.setHeading(6) },
    blockquote: { enabled: canRichEdit, run: () => getActiveHandle()?.toggleBlockquote() },
    codeBlock: { enabled: canRichEdit, run: () => getActiveHandle()?.setCodeBlock() },
    bulletList: { enabled: canRichEdit, run: () => getActiveHandle()?.toggleBulletList() },
    orderedList: { enabled: canRichEdit, run: () => getActiveHandle()?.toggleOrderedList() },
    taskList: { enabled: canRichEdit, run: () => getActiveHandle()?.toggleTaskList() },
    copyMarkdown: { enabled: canRichEdit, run: () => getActiveHandle()?.copyAsMarkdown() },
    preferences: { enabled: canInteract, run: () => openPreferences("editor") },
    shortcuts: { enabled: canInteract, run: openShortcuts },
    zoomIn: { enabled: () => !hasOpenDialog, run: () => setZoom((current) => stepZoom(current, 1)) },
    zoomOut: { enabled: () => !hasOpenDialog, run: () => setZoom((current) => stepZoom(current, -1)) },
    zoomReset: { enabled: () => !hasOpenDialog, run: () => setZoom(1) },
    closeTab: {
      enabled: canInteract,
      run: () => {
        const activePaneId = paneStateRef.current.activePaneId;
        const activeTabId = paneStateRef.current.panes[activePaneId]?.activeTabId;
        if (activeTabId) requestCloseTab(activePaneId, activeTabId);
      },
    },
    nextTab: { enabled: canInteract, run: () => cycleTab(1) },
    previousTab: { enabled: canInteract, run: () => cycleTab(-1) },
    findInFolder: { enabled: canInteract, run: () => findInFolder() },
  };

  const canUndo = activePaneSnapshot?.canUndo ?? false;
  const canRedo = activePaneSnapshot?.canRedo ?? false;
  const canFormat = activePaneSnapshot?.canEditRich ?? false;
  const canExport = !hasOpenDialog && !exporting;
  const canInsertMath = !hasOpenDialog && startupReady && !sourceMode && !exporting;
  const canInsertLink = canFormat;
  const activeMarks = activePaneSnapshot?.activeMarks ?? { bold: false, italic: false, strike: false, code: false, link: false };
  const activeBlock = activePaneSnapshot?.activeHeading ?? "";

  const allMenuThemes = useMemo(
    () => [
      ...themeController.themes.map((entry) => ({ id: entry.id, label: entry.label })),
      ...userThemes.map((entry) => ({ id: entry.id, label: entry.label })),
    ],
    [themeController.themes, userThemes],
  );

  const handleOpenThemesFolder = useCallback(() => {
    void desktop.openThemesFolder().then((dir) => {
      if (dir) {
        setUserThemesDir(dir);
        flashNotice("Opened custom themes folder");
      }
    }).catch((cause) => showError(cause, "Could not open the themes folder."));
  }, [flashNotice, showError]);

  const handleReloadUserThemes = useCallback((showNativeResult = false) => {
    void desktop.reloadUserThemes().then(async (snapshot) => {
      setUserThemesDir(snapshot.directory);
      setUserThemes(snapshot.themes);
      const summary = snapshot.themes.length > 0
        ? `Reloaded ${snapshot.themes.length} custom ${snapshot.themes.length === 1 ? "theme" : "themes"}`
        : "No custom .css themes found";
      if (showNativeResult) {
        const detail = snapshot.themes.length > 0
          ? `${snapshot.themes.map((entry) => `• ${entry.label}`).join("\n")}\n\nFolder: ${snapshot.directory}`
          : `Place .css files in:\n${snapshot.directory}`;
        const choice = await runNativeChoice({
          type: "info",
          title: "Custom Themes",
          message: summary,
          detail,
          buttons: snapshot.themes.length > 0 ? ["OK"] : ["OK", "Open Themes Folder"],
          defaultId: 0,
          cancelId: 0,
        });
        if (choice === 1) handleOpenThemesFolder();
        else if (choice === null) flashNotice(summary);
      }
    }).catch((cause) => showError(cause, "Could not reload custom themes."));
  }, [flashNotice, handleOpenThemesFolder, runNativeChoice, showError]);

  const menuRecentFiles = useMemo(
    () => recents.map((item) => ({ name: item.name, path: item.path })),
    [recents],
  );

  const clearRecentFiles = useCallback(() => {
    setRecents([]);
  }, []);

  const openRecentFile = useCallback((path: string) => {
    void openPath(path);
  }, [openPath]);

  const desktopMenuActions = useMemo<DesktopMenuActions>(
    () => ({
      newDocument: () => { actions.run("new"); },
      newWindow: () => { actions.run("newWindow"); },
      openDocument: () => { actions.run("open"); },
      openFolder: () => { actions.run("openFolder"); },
      recentFiles: menuRecentFiles,
      openRecentFile,
      clearRecentFiles,
      quickOpen: () => { actions.run("quickOpen"); },
      commandPalette: () => { actions.run("commandPalette"); },
      saveDocument: () => { actions.run("save"); },
      saveDocumentAs: () => { actions.run("saveAs"); },
      closeTab: () => { actions.run("closeTab"); },
      findInFolder: () => { actions.run("findInFolder"); },
      undo: () => { actions.run("undo"); },
      canUndo,
      redo: () => { actions.run("redo"); },
      canRedo,
      find: () => { actions.run("search"); },
      copyMarkdown: () => { actions.run("copyMarkdown"); },
      pastePlainText: () => { void getActiveHandle()?.pasteAsPlainText(); },
      canFormat,
      toggleBold: () => { getActiveHandle()?.toggleMark("strong"); },
      toggleItalic: () => { getActiveHandle()?.toggleMark("em"); },
      toggleStrike: () => { getActiveHandle()?.toggleMark("strike"); },
      toggleCode: () => { getActiveHandle()?.toggleMark("code"); },
      setParagraph: () => { actions.run("paragraph"); },
      setHeading: (level) => { actions.run(`heading${level}` as const); },
      toggleBlockquote: () => { actions.run("blockquote"); },
      setCodeBlock: () => { actions.run("codeBlock"); },
      toggleBulletList: () => { actions.run("bulletList"); },
      toggleOrderedList: () => { actions.run("orderedList"); },
      toggleTaskList: () => { actions.run("taskList"); },
      insertAlert: (kind: AlertKind) => { getActiveHandle()?.insertAlert(kind); },
      canInsertAlert: canFormat && preferences.callouts,
      insertTable: () => { actions.run("table"); },
      insertHorizontalRule: () => { actions.run("horizontalRule"); },
      insertFrontmatter: () => { getActiveHandle()?.insertFrontmatter(); },
      toggleSidebar: () => { actions.run("sidebar"); },
      showToolbar,
      toggleToolbar: () => { actions.run("toolbar"); },
      toggleSourceMode: () => { actions.run("source"); },
      toggleFocusMode: () => { actions.run("focus"); },
      typewriterMode: preferences.typewriterMode,
      toggleTypewriterMode: () => { actions.run("typewriter"); },
      splitRight: () => { actions.run("splitRight"); },
      splitDown: () => { actions.run("splitDown"); },
      toggleZoomPane: () => { actions.run("toggleZoomPane"); },
      focusNextPane: () => { actions.run("focusNextPane"); },
      focusPreviousPane: () => { actions.run("focusPreviousPane"); },
      showPreferences: () => { actions.run("preferences"); },
      showShortcuts: () => { actions.run("shortcuts"); },
      insertLink: () => { actions.run("link"); },
      canInsertLink,
      zoomIn: () => { actions.run("zoomIn"); },
      zoomOut: () => { actions.run("zoomOut"); },
      zoomReset: () => { actions.run("zoomReset"); },
      exportPdf: () => { actions.run("exportPdf"); },
      exportHtml: () => { actions.run("exportHtml"); },
      ...(desktop.isNative
        ? {
            exportDocx: () => { getActiveHandle()?.exportPandoc("docx"); },
            exportEpub: () => { getActiveHandle()?.exportPandoc("epub"); },
            exportLatex: () => { getActiveHandle()?.exportPandoc("latex"); },
            openThemesFolder: handleOpenThemesFolder,
            reloadUserThemes: () => { handleReloadUserThemes(true); },
            checkForUpdates: () => { void runUpdateCheck(true, { showNativeResult: true }); },
          }
        : {}),
      canExport,
      insertMath: () => { actions.run("math"); },
      canInsertMath,
      themes: allMenuThemes,
      theme: effectiveThemeId,
      setTheme: selectTheme,
    }),
    [
      actions,
      menuRecentFiles,
      openRecentFile,
      clearRecentFiles,
      allMenuThemes,
      effectiveThemeId,
      selectTheme,
      handleOpenThemesFolder,
      handleReloadUserThemes,
      runUpdateCheck,
      preferences.typewriterMode,
      preferences.callouts,
      showToolbar,
      canUndo,
      canRedo,
      canFormat,
      canExport,
      canInsertMath,
      canInsertLink,
    ],
  );

  const handleEditRole = useCallback((role: NativeEditRole) => {
    desktop.editCommand(role);
  }, []);

  const handleRequestClose = useCallback(() => {
    desktop.requestClose();
  }, []);

  useEffect(() => {
    desktop.installMenu(desktopMenuActions);
  }, [desktopMenuActions]);

  // Compute tab view models across all panes (disambiguating duplicate filenames across the entire window).
  const tabViewsByPane = useMemo(() => {
    void docMetaVersion;
    const allEntries: { paneId: string; tab: EditorTab; doc: DocumentSnapshot | null; label: string }[] = [];
    const labelCounts = new Map<string, number>();

    for (const paneId of Object.keys(paneState.panes)) {
      const group = paneState.panes[paneId];
      for (const tab of group.tabs) {
        const doc = getTabDocument(tab.id);
        const label = doc?.path ? basenameOf(doc.path) : tab.untitled > 1 ? `Untitled-${tab.untitled}` : "Untitled";
        labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
        allEntries.push({ paneId, tab, doc, label });
      }
    }

    const byPane = new Map<string, EditorTabView[]>();
    for (const entry of allEntries) {
      const group = paneState.panes[entry.paneId];
      const list = byPane.get(entry.paneId) ?? [];
      list.push({
        id: entry.tab.id,
        label: entry.label,
        description: (labelCounts.get(entry.label) ?? 0) > 1 && entry.doc?.path ? parentFolderName(entry.doc.path) ?? undefined : undefined,
        title: entry.doc?.path ?? "Unsaved document",
        dirty: Boolean(entry.doc && entry.doc.markdown !== entry.doc.savedMarkdown),
        active: group.activeTabId === entry.tab.id,
      });
      byPane.set(entry.paneId, list);
    }
    return byPane;
  }, [paneState, docMetaVersion, activePaneSnapshot?.document]);

  // Flat pane geometry computation.
  const isSplit = isSplitLayout(paneState.root);
  const layout = useMemo(
    () => computePaneLayout(stageSize.width, stageSize.height, paneState.root, paneState.zoomedPaneId),
    [stageSize.width, stageSize.height, paneState.root, paneState.zoomedPaneId],
  );
  const boundsByPane = useMemo(() => {
    const map = new Map<string, (typeof layout.panes)[number]["bounds"]>();
    for (const item of layout.panes) map.set(item.id, item.bounds);
    return map;
  }, [layout.panes]);

  const quickOpenItems: readonly QuickOpenItem[] = useMemo(() => {
    const seen = new Set<string>();
    const list: QuickOpenItem[] = [];
    if (workspaceTree) {
      for (const file of workspaceTree.files) {
        seen.add(file.path);
        const dir = file.relativePath.includes("/") ? file.relativePath.slice(0, file.relativePath.lastIndexOf("/")) : workspaceTree.rootName;
        list.push({ name: file.name, path: file.path, subtitle: dir, source: "workspace" });
      }
    }
    for (const recent of recents) {
      if (seen.has(recent.path)) continue;
      seen.add(recent.path);
      list.push({ name: recent.name, path: recent.path, subtitle: parentDirectory(recent.path), source: "recent" });
    }
    return list;
  }, [workspaceTree, recents]);

  const currentFolderHint = useMemo(() => {
    if (!activeDocSnapshot.path || !desktop.isNative) return null;
    const directory = desktop.parentDirectory(activeDocSnapshot.path);
    if (!directory) return null;
    return { name: parentFolderName(activeDocSnapshot.path) ?? directory, path: directory };
  }, [activeDocSnapshot.path]);

  const readingTime = formatReadingTime(wordCount);
  const folderName = parentFolderName(activeDocSnapshot.path);
  const sourceShortcut = desktop.isMac ? "⌘/" : "Ctrl+/";

  const appStyle: CSSProperties = {
    "--app-zoom": zoom,
    "--app-editor-width": EDITOR_WIDTH_VALUES[preferences.width],
    "--app-sidebar-width": `${sidebarWidth}px`,
    ...(preferences.font !== "theme" ? { "--app-pref-font-family": EDITOR_FONT_VALUES[preferences.font] } : {}),
    ...(preferences.lineHeight !== "comfortable" ? { "--app-pref-line-height": EDITOR_LINE_HEIGHT_VALUES[preferences.lineHeight] } : {}),
  } as CSSProperties;

  const getStageRect = useCallback(() => stageRef.current?.getBoundingClientRect() ?? null, []);
  const handleLinkRequest = useCallback((paneId: string, request: LinkRequest) => {
    setLinkRequest({ paneId, request });
  }, []);

  const handleOpenLink = useCallback(
    async (paneId: string, storedUrl: string, resolvedUrl: string) => {
      const sourcePath = paneHandlesRef.current.get(paneId)?.getDocumentSnapshot().path ?? null;
      const classified = classifyMarkdownLink(storedUrl, resolvedUrl, sourcePath, workspaceTree?.rootPath ?? null);

      if (classified.kind === "heading") {
        const jumped = paneHandlesRef.current.get(paneId)?.scrollToHeadingFragment(classified.fragment);
        if (!jumped) flashNotice(`Heading “#${classified.fragment}” not found`);
        return;
      }

      if (classified.kind === "localMarkdown" && desktop.isNative) {
        const existing = findTabLocationByPath(classified.filePath);
        if (existing) {
          activateTab(existing.paneId, existing.tabId, true);
          if (classified.fragment) {
            window.requestAnimationFrame(() => {
              paneHandlesRef.current.get(existing.paneId)?.scrollToHeadingFragment(classified.fragment!);
            });
          }
          return;
        }

        try {
          const content = await desktop.readDocument(classified.filePath);
          openInTab(classified.filePath, content, paneId);
          if (classified.fragment) {
            window.requestAnimationFrame(() => {
              window.requestAnimationFrame(() => {
                paneHandlesRef.current.get(paneStateRef.current.activePaneId)?.scrollToHeadingFragment(classified.fragment!);
              });
            });
          }
          return;
        } catch (cause) {
          const code = (cause as NodeJS.ErrnoException | null)?.code;
          const msg = cause instanceof Error ? cause.message : String(cause);
          const missing = code === "ENOENT" || /ENOENT|no such file/iu.test(msg);
          if (!missing) {
            showError(cause, `Could not open ${classified.displayName}.`);
            return;
          }
          const choice = await runNativeChoice({
            type: "question",
            title: "Create linked document?",
            message: `“${classified.displayName}” doesn’t exist yet.`,
            detail: `Create a new Markdown document at:\n${classified.filePath}`,
            buttons: ["Create & Open", "Cancel"],
            defaultId: 0,
            cancelId: 1,
          });
          if (choice !== 0) return;
          try {
            const initial = starterMarkdownForFile(classified.filePath);
            const createdPath = await desktop.createLinkedDocument(classified.filePath, initial);
            openInTab(createdPath, initial, paneId);
            await refreshWorkspaceFolder();
            flashNotice(`Created ${classified.displayName}`);
          } catch (createErr) {
            showError(createErr, `Could not create ${classified.displayName}.`);
          }
          return;
        }
      }

      desktop.openExternal(classified.kind === "external" ? classified.url : resolvedUrl);
    },
    [activateTab, flashNotice, openInTab, refreshWorkspaceFolder, showError, workspaceTree?.rootPath],
  );

  const paletteCommands = useMemo<readonly PaletteCommand[]>(() => {
    const mod = desktop.isMac ? "⌘" : "Ctrl+";
    const shift = desktop.isMac ? "⇧" : "Shift+";
    const list: PaletteCommand[] = [
      // Document
      { id: "doc.new", category: "Document", title: "New document", shortcut: `${mod}N`, run: () => { actions.run("new"); } },
      { id: "doc.newWindow", category: "Document", title: "New window", shortcut: `${mod}${shift}N`, enabled: desktop.isNative, run: () => { actions.run("newWindow"); } },
      { id: "doc.open", category: "Document", title: "Open file…", shortcut: `${mod}O`, run: () => { actions.run("open"); } },
      { id: "doc.openFolder", category: "Document", title: "Open folder…", shortcut: `${mod}${shift}O`, run: () => { actions.run("openFolder"); } },
      { id: "doc.save", category: "Document", title: "Save document", shortcut: `${mod}S`, run: () => { actions.run("save"); } },
      { id: "doc.saveAs", category: "Document", title: "Save as…", shortcut: `${mod}${shift}S`, run: () => { actions.run("saveAs"); } },
      { id: "doc.closeTab", category: "Document", title: "Close current tab", shortcut: `${mod}W`, run: () => { actions.run("closeTab"); } },
      { id: "doc.find", category: "Document", title: "Find and replace in document", shortcut: `${mod}F`, run: () => { actions.run("search"); } },
      { id: "doc.findFolder", category: "Document", title: "Search across folder", shortcut: `${mod}${shift}H`, run: () => { actions.run("findInFolder"); } },
      // Export
      { id: "export.pdf", category: "Export", title: "Export as PDF…", enabled: canExport, run: () => { actions.run("exportPdf"); } },
      { id: "export.html", category: "Export", title: "Export as HTML…", enabled: canExport, run: () => { actions.run("exportHtml"); } },
      { id: "export.docx", category: "Export", title: "Export as Word (.docx)…", keywords: "pandoc microsoft doc", enabled: desktop.isNative && canExport, run: () => { getActiveHandle()?.exportPandoc("docx"); } },
      { id: "export.epub", category: "Export", title: "Export as EPUB eBook (.epub)…", keywords: "pandoc book", enabled: desktop.isNative && canExport, run: () => { getActiveHandle()?.exportPandoc("epub"); } },
      { id: "export.latex", category: "Export", title: "Export as LaTeX (.tex)…", keywords: "pandoc tex", enabled: desktop.isNative && canExport, run: () => { getActiveHandle()?.exportPandoc("latex"); } },
      // View
      { id: "view.sidebar", category: "View", title: sidebarOpen ? "Hide sidebar" : "Show sidebar", shortcut: `${mod}${shift}\\`, run: () => { actions.run("sidebar"); } },
      { id: "view.toolbar", category: "View", title: showToolbar ? "Hide toolbar" : "Show toolbar", run: () => { actions.run("toolbar"); } },
      { id: "view.source", category: "View", title: sourceMode ? "Switch to rich writing view" : "Switch to Markdown source mode", shortcut: `${mod}/`, run: () => { actions.run("source"); } },
      { id: "view.focus", category: "View", title: focusMode ? "Exit Focus mode" : "Enter Focus mode", shortcut: `${mod}${shift}F`, run: () => { actions.run("focus"); } },
      { id: "view.typewriter", category: "View", title: preferences.typewriterMode ? "Turn off Typewriter mode" : "Turn on Typewriter mode", run: () => { actions.run("typewriter"); } },
      { id: "view.splitRight", category: "View", title: "Split pane side by side", keywords: "columns right", shortcut: `${mod}\\`, run: () => { actions.run("splitRight"); } },
      { id: "view.splitDown", category: "View", title: "Split pane top and bottom", keywords: "rows down", shortcut: `${mod}${desktop.isMac ? "⌥" : "Alt+"}\\`, run: () => { actions.run("splitDown"); } },
      { id: "view.zoomPane", category: "View", title: "Maximize or restore active pane", enabled: isSplitLayout(paneState.root), run: () => { actions.run("toggleZoomPane"); } },
      { id: "view.zoomIn", category: "View", title: "Increase font size", keywords: "zoom bigger larger", shortcut: `${mod}=`, run: () => { actions.run("zoomIn"); } },
      { id: "view.zoomOut", category: "View", title: "Decrease font size", keywords: "zoom smaller", shortcut: `${mod}-`, run: () => { actions.run("zoomOut"); } },
      { id: "view.zoomReset", category: "View", title: "Reset font size to 100%", keywords: "actual size zoom", shortcut: `${mod}0`, run: () => { actions.run("zoomReset"); } },
      // Insert
      { id: "insert.table", category: "Insert", title: "Insert table", shortcut: `${mod}T`, enabled: canFormat, run: () => { actions.run("table"); } },
      { id: "insert.image", category: "Insert", title: "Insert image…", keywords: "photo picture", enabled: canFormat, run: () => { void getActiveHandle()?.insertImage(); } },
      { id: "insert.link", category: "Insert", title: "Insert link…", shortcut: `${mod}K`, enabled: canFormat, run: () => { actions.run("link"); } },
      { id: "insert.math", category: "Insert", title: "Insert math equation", keywords: "katex latex formula", shortcut: `${mod}${shift}M`, enabled: canInsertMath, run: () => { actions.run("math"); } },
      { id: "insert.mermaid", category: "Insert", title: "Insert Mermaid diagram", keywords: "flowchart chart graph", enabled: canFormat, run: () => { getActiveHandle()?.insertDiagram("mermaid"); } },
      { id: "insert.plantuml", category: "Insert", title: "Insert PlantUML diagram", keywords: "uml sequence", enabled: canFormat, run: () => { getActiveHandle()?.insertDiagram("plantuml"); } },
      { id: "insert.note", category: "Insert", title: "Insert Note callout", keywords: "alert box", enabled: canFormat && preferences.callouts, run: () => { getActiveHandle()?.insertAlert("note"); } },
      { id: "insert.tip", category: "Insert", title: "Insert Tip callout", keywords: "alert box hint", enabled: canFormat && preferences.callouts, run: () => { getActiveHandle()?.insertAlert("tip"); } },
      { id: "insert.important", category: "Insert", title: "Insert Important callout", keywords: "alert box key", enabled: canFormat && preferences.callouts, run: () => { getActiveHandle()?.insertAlert("important"); } },
      { id: "insert.warning", category: "Insert", title: "Insert Warning callout", keywords: "alert caution", enabled: canFormat && preferences.callouts, run: () => { getActiveHandle()?.insertAlert("warning"); } },
      { id: "insert.caution", category: "Insert", title: "Insert Caution callout", keywords: "alert danger stop", enabled: canFormat && preferences.callouts, run: () => { getActiveHandle()?.insertAlert("caution"); } },
      { id: "insert.frontmatter", category: "Insert", title: "Insert or edit document properties (YAML)", keywords: "frontmatter metadata", enabled: canFormat, run: () => { getActiveHandle()?.insertFrontmatter(); } },
      // Themes
      ...allMenuThemes.map((entry): PaletteCommand => ({
        id: `theme.${entry.id}`,
        category: "Theme",
        title: `Switch theme to ${entry.label}`,
        keywords: `appearance color style ${entry.label}`,
        run: () => selectTheme(entry.id),
      })),
      { id: "theme.openFolder", category: "Theme", title: "Open Custom Themes folder…", enabled: desktop.isNative, run: handleOpenThemesFolder },
      { id: "theme.reload", category: "Theme", title: "Reload custom CSS themes", enabled: desktop.isNative, run: () => { handleReloadUserThemes(true); } },
      // App
      { id: "app.prefs", category: "App", title: "Open Preferences…", keywords: "settings options", shortcut: `${mod},`, run: () => { actions.run("preferences"); } },
      { id: "app.shortcuts", category: "App", title: "Keyboard shortcuts", shortcut: `${mod}${shift}/`, run: () => { actions.run("shortcuts"); } },
      { id: "app.updates", category: "App", title: "Check for updates…", enabled: desktop.isNative, run: () => { void runUpdateCheck(true, { showNativeResult: true }); } },
    ];
    return list;
  }, [
    actions,
    allMenuThemes,
    canExport,
    canFormat,
    canInsertMath,
    focusMode,
    handleOpenThemesFolder,
    handleReloadUserThemes,
    paneState.root,
    preferences.callouts,
    preferences.typewriterMode,
    runUpdateCheck,
    selectTheme,
    showToolbar,
    sidebarOpen,
    sourceMode,
  ]);
  const handleTableSaveWarning = useCallback((paneId: string, warning: { saveAs: boolean; message: string }) => {
    setTableSaveWarning({ paneId, ...warning });
  }, []);
  const handleOpenImagePreferences = useCallback(() => openPreferences("images"), [openPreferences]);
  const handleOpenExportPreferences = useCallback(() => openPreferences("export"), [openPreferences]);
  const handleRunMathAction = useCallback(() => { actions.run("math"); }, [actions]);

  const mountedPaneIds = Object.keys(paneState.panes);

  return (
    <div
      ref={appRootRef}
      className="markora-app mdw-ui"
      data-desktop-chrome={desktop.isNative ? (desktop.isMac ? "mac" : desktop.isWindows ? "overlay" : "linux") : undefined}
      data-theme={theme.id}
      data-user-theme={activeUserTheme?.id}
      data-focus-mode={focusMode || undefined}
      data-toolbar-hidden={!showToolbar || undefined}
      data-focus-dim={preferences.focusDim || undefined}
      data-typewriter={preferences.typewriterMode || undefined}
      data-sidebar-resizing={sidebarResizing || undefined}
      data-sidebar-collapsing={sidebarCollapsing || undefined}
      inert={!startupReady}
      style={appStyle}
    >
      <header className="app-titlebar" ref={titlebarRef}>
        <div className="app-titlebar-leading">
          <button
            aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            aria-pressed={sidebarOpen}
            className="app-sidebar-toggle"
            onClick={() => setSidebarOpen((open) => !open)}
            title={`${sidebarOpen ? "Hide sidebar" : "Show sidebar"} (${desktop.isMac ? "⌘⇧\\" : "Ctrl+Shift+\\"})`}
            type="button"
          >
            <Icon icon={sidebarOpen ? PanelLeftClose : PanelLeftOpen} size={18} />
          </button>
          <BrandMark />
          <span className="app-brand-name">Markora</span>
          {desktop.isNative && !desktop.isMac && (
            <AppMenuBar
              actions={desktopMenuActions}
              onEditCommand={handleEditRole}
              onRequestClose={handleRequestClose}
            />
          )}
        </div>
        <h1 className="app-document-title" title={activeDocSnapshot.path ?? "Unsaved document"}>
          {folderName && (
            <>
              <span className="app-document-folder">{folderName}</span>
              <span className="app-document-separator" aria-hidden="true">/</span>
            </>
          )}
          <span className="app-document-name">{documentName}</span>
          <span className="app-dirty-dot" data-visible={dirty || undefined} aria-label={dirty ? "Unsaved changes" : undefined}>•</span>
        </h1>
        <div className="app-titlebar-actions">
          <button
            aria-label={focusMode ? "Exit focus mode" : "Enter focus mode"}
            aria-pressed={focusMode}
            className="app-sidebar-toggle app-focus-toggle"
            onClick={() => { actions.run("focus"); }}
            title={`${focusMode ? "Exit focus mode" : "Focus mode"} (${desktop.isMac ? "⌘⇧F" : "Ctrl+Shift+F"})`}
            type="button"
          >
            <Icon icon={focusMode ? Minimize2 : Maximize2} size={16} />
          </button>
          <button
            aria-label="Preferences"
            className="app-sidebar-toggle"
            onClick={() => { actions.run("preferences"); }}
            title={`Preferences (${desktop.isMac ? "⌘," : "Ctrl+,"})`}
            type="button"
          >
            <Icon icon={Settings} size={16} />
          </button>
          <select
            aria-label="Theme"
            className="app-select app-theme-select"
            data-swatch={effectiveThemeId}
            style={activeUserTheme ? ({ "--app-theme-swatch-color": activeUserTheme.swatch } as CSSProperties) : undefined}
            title={effectiveThemeDescription}
            value={effectiveThemeId}
            onPointerDown={() => { themePickerPointerRef.current = true; }}
            onKeyDown={() => { themePickerPointerRef.current = false; }}
            onBlur={() => { themePickerPointerRef.current = false; }}
            onChange={(event) => {
              selectTheme(event.target.value);
              if (themePickerPointerRef.current) {
                themePickerPointerRef.current = false;
                event.currentTarget.blur();
              }
            }}
          >
            {themeController.themes.map((option) => (
              <option key={option.id} value={option.id}>
                <span className="app-theme-swatch" data-swatch={option.id} aria-hidden="true" />
                <span>{option.label}</span>
              </option>
            ))}
            {userThemes.length > 0 && (
              <optgroup label="Custom Themes">
                {userThemes.map((option) => (
                  <option key={option.id} value={option.id}>
                    <span className="app-theme-swatch" style={{ backgroundColor: option.swatch }} aria-hidden="true" />
                    <span>{option.label}</span>
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
      </header>

      <div className="app-workspace">
        <aside className="app-sidebar" data-open={sidebarOpen || undefined} aria-hidden={!sidebarOpen || focusMode} inert={!sidebarOpen || focusMode}>
          <div className="app-sidebar-tabs" role="tablist" aria-label="Sidebar">
            <button
              aria-selected={sidebarTab === "files"}
              className="app-sidebar-tab"
              onClick={() => setSidebarTab("files")}
              role="tab"
              type="button"
            >
              <Icon icon={FolderTree} size={15} /> Files
            </button>
            <button
              aria-selected={sidebarTab === "outline"}
              className="app-sidebar-tab"
              onClick={() => setSidebarTab("outline")}
              role="tab"
              type="button"
            >
              <Icon icon={ListTree} size={15} /> Outline
            </button>
            <button
              aria-selected={sidebarTab === "recent"}
              className="app-sidebar-tab"
              onClick={() => setSidebarTab("recent")}
              role="tab"
              type="button"
            >
              <Icon icon={Clock3} size={15} /> Recent
            </button>
            <button
              aria-label="Search"
              aria-selected={sidebarTab === "search"}
              className="app-sidebar-tab app-sidebar-tab-icon"
              onClick={() => findInFolder(searchScope?.path)}
              role="tab"
              title={`Search in folder (${desktop.isMac ? "⌘⇧H" : "Ctrl+Shift+H"})`}
              type="button"
            >
              <Icon icon={TextSearch} size={15} />
            </button>
          </div>

          {sidebarTab === "files" ? (
            <WorkspaceTreeView
              tree={workspaceTree}
              currentPath={activeDocSnapshot.path}
              currentFolderHint={currentFolderHint}
              isNative={desktop.isNative}
              revealRequest={treeReveal}
              actions={workspaceActions}
              onOpenFolder={() => { void openFolder(); }}
              onOpenFolderPath={(path) => { void openFolderPath(path); }}
              onRefresh={() => { void refreshWorkspaceFolder(); }}
            />
          ) : sidebarTab === "search" ? (
            <FolderSearchPanel
              rootName={workspaceTree?.rootName ?? null}
              hasFolder={Boolean(workspaceTree)}
              scope={searchScope}
              focusToken={searchPanelFocus}
              onClearScope={() => setSearchScope(null)}
              onSearch={runFolderSearch}
              onOpenResult={(file, line, options) => { void openSearchResult(file, line, options); }}
              onOpenFolder={() => { void openFolder(); }}
            />
          ) : sidebarTab === "outline" ? (
            <OutlinePanel
              documentKey={`${paneState.activePaneId}:${paneState.panes[paneState.activePaneId]?.activeTabId ?? ""}:${activeDocSnapshot.id}`}
              items={outline}
              activeHeadingStore={activeHeadingStore}
              stale={Boolean(activePaneSnapshot?.outlineStale)}
              onSelectHeading={handleSelectOutlineHeading}
            />
          ) : (
            <div className="app-recents">
              {recents.length ? (
                <>
                  {recents.map((item) => (
                    <div className="app-recent-row" data-current={item.path === activeDocSnapshot.path || undefined} key={item.path}>
                      <button className="app-recent-document" onClick={() => { void openPath(item.path); }} type="button" title={item.path}>
                        <Icon icon={FileText} size={17} />
                        <span className="app-recent-copy">
                          <span className="app-recent-name">{item.name}</span>
                          <span className="app-recent-path">{parentDirectory(item.path)}</span>
                        </span>
                        <span className="app-recent-time">{formatRecentTime(item.touchedAt)}</span>
                      </button>
                      <span className="app-recent-actions">
                        {desktop.isNative && (
                          <button
                            aria-label={`Show ${item.name} in folder`}
                            className="app-reveal-button"
                            onClick={() => desktop.revealFile(item.path)}
                            title="Show in folder"
                            type="button"
                          >
                            <Icon icon={Folder} size={15} />
                          </button>
                        )}
                        <button
                          aria-label={`Remove ${item.name} from recent documents`}
                          className="app-reveal-button"
                          onClick={() => setRecents((current) => current.filter((entry) => entry.path !== item.path))}
                          title="Remove from list"
                          type="button"
                        >
                          <Icon icon={X} size={15} />
                        </button>
                      </span>
                    </div>
                  ))}
                  <button className="app-recents-clear" onClick={() => setRecents([])} type="button">Clear recent documents</button>
                </>
              ) : (
                <div className="app-sidebar-empty">
                  <span className="app-sidebar-empty-icon"><Icon icon={Clock3} size={20} /></span>
                  <strong>Nothing here yet</strong>
                  <span>Documents you open or save will appear here.</span>
                </div>
              )}
            </div>
          )}

          <div className="app-sidebar-footer">
            <button onClick={() => { actions.run("new"); }} type="button"><Icon icon={FilePlus2} size={16} /> New</button>
            <button onClick={() => { actions.run("open"); }} type="button"><Icon icon={FolderOpen} size={16} /> Open</button>
            <button
              aria-label="Collapse sidebar"
              className="app-sidebar-collapse"
              onClick={() => setSidebarOpen(false)}
              title={`Collapse sidebar (${desktop.isMac ? "⌘⇧\\" : "Ctrl+Shift+\\"})`}
              type="button"
            >
              <Icon icon={PanelLeftClose} size={15} />
            </button>
          </div>
        </aside>
        {sidebarOpen && !focusMode && (
          <div
            aria-label="Resize sidebar"
            aria-orientation="vertical"
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuenow={sidebarWidth}
            className="app-sidebar-resizer"
            onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                const step = event.shiftKey ? 40 : 10;
                setSidebarWidth((width) => clampSidebarWidth(width + (event.key === "ArrowLeft" ? -step : step)));
              }
            }}
            onPointerDown={startSidebarResize}
            role="separator"
            tabIndex={0}
            title="Drag to resize · double-click to reset"
          />
        )}

        <main className="app-main">
          {showToolbar && (
            <div className="app-toolbar" role="toolbar" aria-label="Document tools">
            <div className="app-toolbar-group app-file-tools">
              <ToolbarButton icon={FilePlus2} label="New document" onClick={() => { actions.run("new"); }} shortcut="Ctrl+N" />
              <ToolbarButton icon={FolderOpen} label="Open document" onClick={() => { actions.run("open"); }} shortcut="Ctrl+O" />
              <ToolbarButton disabled={saving} icon={saving ? Check : Save} label="Save document" onClick={() => { actions.run("save"); }} shortcut="Ctrl+S" />
              <ToolbarButton disabled={exporting} icon={Download} label="Export HTML" onClick={() => { actions.run("exportHtml"); }} />
              <ToolbarButton disabled={exporting} icon={Printer} label={desktop.isNative ? "Export PDF" : "Print / Save as PDF"} onClick={() => { actions.run("exportPdf"); }} />
            </div>
            <span className="app-toolbar-divider" />
            <div className="app-toolbar-group app-toolbar-history">
              <ToolbarButton disabled={!canUndo} icon={Undo2} label="Undo" onClick={() => { actions.run("undo"); }} shortcut="Ctrl+Z" />
              <ToolbarButton disabled={!canRedo} icon={Redo2} label="Redo" onClick={() => { actions.run("redo"); }} shortcut="Ctrl+Shift+Z" />
            </div>
            <span className="app-toolbar-divider" />
            <select
              aria-label="Text style"
              className="app-select app-block-select"
              disabled={sourceMode}
              onChange={(event) => {
                const level = Number(event.target.value);
                if (level) getActiveHandle()?.setHeading(level as MarkdownEditorHeadingLevel);
                else getActiveHandle()?.setParagraph();
              }}
              value={activeBlock}
            >
              <option value="">Normal text</option>
              <option value="1">Heading 1</option>
              <option value="2">Heading 2</option>
              <option value="3">Heading 3</option>
              <option value="4">Heading 4</option>
              <option value="5">Heading 5</option>
              <option value="6">Heading 6</option>
            </select>
            <div className="app-toolbar-group">
              <ToolbarButton active={!sourceMode && activeMarks.bold} disabled={sourceMode} icon={Bold} label="Bold" onClick={() => getActiveHandle()?.toggleMark("strong")} shortcut="Ctrl+B" />
              <ToolbarButton active={!sourceMode && activeMarks.italic} disabled={sourceMode} icon={Italic} label="Italic" onClick={() => getActiveHandle()?.toggleMark("em")} shortcut="Ctrl+I" />
              <ToolbarButton active={!sourceMode && activeMarks.strike} disabled={sourceMode} icon={Strikethrough} label="Strikethrough" onClick={() => getActiveHandle()?.toggleMark("strike")} shortcut="Ctrl+Shift+X" />
              <ToolbarButton active={!sourceMode && activeMarks.code} disabled={sourceMode} icon={Code2} label="Inline code" onClick={() => getActiveHandle()?.toggleMark("code")} shortcut="Ctrl+E" />
            </div>
            <span className="app-toolbar-divider" />
            <div className="app-toolbar-group">
              <ToolbarButton disabled={sourceMode || exporting} icon={Sigma} label="Insert math" onClick={() => { actions.run("math"); }} shortcut={desktop.isMac ? "⌘Shift+M" : "Ctrl+Shift+M"} />
              <ToolbarButton active={!sourceMode && activeMarks.link} disabled={sourceMode} icon={Link2} label="Add or edit link" onClick={() => { actions.run("link"); }} shortcut="Ctrl+K" />
              <ToolbarButton disabled={sourceMode} icon={ImagePlus} label="Insert image" onClick={() => { void getActiveHandle()?.insertImage(); }} />
              <ToolbarButton disabled={sourceMode} icon={Table2} label="Insert table" onClick={() => { actions.run("table"); }} shortcut="Ctrl+T" />
            </div>
            <span className="app-toolbar-divider" />
            <div className="app-toolbar-group app-source-tools">
              <ToolbarButton icon={Search} label="Find and replace" onClick={() => { actions.run("search"); }} shortcut="Ctrl+F" />
              <ToolbarButton
                active={sourceMode}
                icon={FileCode}
                label={sourceMode ? "Return to rich text" : "Edit Markdown source"}
                onClick={() => { actions.run("source"); }}
                shortcut={sourceShortcut}
              />
            </div>
          </div>
          )}

          <div className="app-pane-stage" ref={stageRef}>
            {mountedPaneIds.map((paneId) => {
              const group = paneState.panes[paneId];
              const isZoomedThis = paneState.zoomedPaneId === paneId;
              const isFull = !isSplit || isZoomedThis;
              const bounds = isFull ? "full" : boundsByPane.get(paneId) ?? null;

              return (
                <EditorPane
                  key={paneId}
                  paneId={paneId}
                  activeTabId={group.activeTabId}
                  tabs={tabViewsByPane.get(paneId) ?? []}
                  bounds={bounds}
                  isActivePane={paneState.activePaneId === paneId}
                  isSplit={isSplit}
                  isZoomed={isZoomedThis}
                  focusMode={focusMode}
                  startupReady={startupReady}
                  hasOpenDialog={hasOpenDialog}
                  outlinePanelOpen={sidebarOpen && sidebarTab === "outline"}
                  activeHeadingStore={activeHeadingStore}
                  preferences={preferences}
                  themeController={themeController}
                  getCustomThemeCss={getCustomThemeCss}
                  renderersRef={renderersRef}
                  parkedTabsRef={parkedTabsRef}
                  isTabAlive={isTabAlive}
                  dragVisual={dragVisual}
                  bindHistoryMenu={actions.bindHistoryMenu}
                  registerHandle={registerHandle}
                  onPaneSnapshot={handlePaneSnapshot}
                  onDocumentChanged={handleDocumentChanged}
                  onFocusPane={focusPane}
                  onActivateTab={activateTab}
                  onCloseTab={requestCloseTab}
                  onNewTab={newTab}
                  onSplitPane={splitPane}
                  onToggleZoom={handleToggleZoom}
                  onTabContextMenu={(pid, tid, x, y) => { void showTabMenu(pid, tid, x, y); }}
                  onGeometryChange={reportGeometryNow}
                  onRememberPath={rememberPath}
                  onSourceEdit={setSourceEdit}
                  onLinkRequest={handleLinkRequest}
                  onOpenLink={(pid, stored, resolved) => { void handleOpenLink(pid, stored, resolved); }}
                  onTableSaveWarning={handleTableSaveWarning}
                  onNativeDialogChange={setNativeDialog}
                  onError={setError}
                  onShowError={showError}
                  onFlashNotice={flashNotice}
                  onExportComplete={showExportComplete}
                  onOpenImagePreferences={handleOpenImagePreferences}
                  onOpenExportPreferences={handleOpenExportPreferences}
                  onRunMathAction={handleRunMathAction}
                />
              );
            })}

            {layout.dividers.map((divider) => (
              <PaneDivider
                key={divider.id}
                divider={divider}
                getStageRect={getStageRect}
                onResize={handleResizeSplit}
              />
            ))}
          </div>

          <footer className="app-statusbar">
            <div className="app-status-leading">
              {!sidebarOpen && !focusMode && (
                <button
                  aria-label="Expand sidebar"
                  className="app-status-button app-status-icon"
                  onClick={() => setSidebarOpen(true)}
                  title={`Show sidebar (${desktop.isMac ? "⌘⇧\\" : "Ctrl+Shift+\\"})`}
                  type="button"
                >
                  <Icon icon={PanelLeftOpen} size={14} />
                </button>
              )}
              <button
                className="app-file-location"
                data-state={dirty ? "edited" : activeDocSnapshot.path ? "saved" : "ready"}
                disabled={!activeDocSnapshot.path || !desktop.isNative}
                onClick={() => activeDocSnapshot.path && desktop.revealFile(activeDocSnapshot.path)}
                title={activeDocSnapshot.path ? `${activeDocSnapshot.path}${desktop.isNative ? "\nClick to show in folder" : ""}` : "Save the document to choose a location"}
                type="button"
              >
                {saving ? "Saving…" : dirty ? "Edited" : activeDocSnapshot.path ? "Saved" : "Ready"}
              </button>
              {sourceMode && <span className="app-mode-indicator"><Icon icon={FileCode} size={13} /> Source</span>}
              {focusMode && <span className="app-mode-indicator"><Icon icon={Maximize2} size={12} /> Focus</span>}
              {preferences.typewriterMode && <span className="app-mode-indicator">Typewriter</span>}
              {statusNotice && <span className="app-status-notice" role="status">{statusNotice}</span>}
            </div>
            <div className="app-document-stats" aria-label={`${wordCount} words, ${characterCount} characters`}>
              {selectionWords > 0 && <span className="app-selection-stat">{selectionWords.toLocaleString()} selected</span>}
              <span>{wordCount.toLocaleString()} {wordCount === 1 ? "word" : "words"}</span>
              <span>{characterCount.toLocaleString()} characters</span>
              {readingTime && <span className="app-reading-time">{readingTime}</span>}
              {zoom !== 1 && (
                <button className="app-status-button" onClick={() => { actions.run("zoomReset"); }} title="Reset zoom" type="button">
                  {Math.round(zoom * 100)}%
                </button>
              )}
              <button
                aria-label="Keyboard shortcuts"
                className="app-status-button app-status-icon"
                onClick={() => { actions.run("shortcuts"); }}
                title={`Keyboard shortcuts (${desktop.isMac ? "⌘?" : "Ctrl+?"})`}
                type="button"
              >
                <Icon icon={Keyboard} size={14} />
              </button>
            </div>
          </footer>
        </main>
      </div>

      {dragVisual?.highlight && (
        <div
          aria-hidden="true"
          className="app-drop-highlight"
          style={{
            left: `${dragVisual.highlight.x}px`,
            top: `${dragVisual.highlight.y}px`,
            width: `${dragVisual.highlight.width}px`,
            height: `${dragVisual.highlight.height}px`,
          }}
        />
      )}

      {focusMode && (
        <button className="app-focus-exit" onClick={() => { actions.run("focus"); }} type="button">
          <Icon icon={Minimize2} size={14} /> Exit focus mode
        </button>
      )}

      {dropFileName && (
        <div className="app-drop-overlay" role="status">
          <div className="app-drop-card">
            <span className="app-drop-icon"><Icon icon={FileText} size={27} /></span>
            <strong>Open Markdown document</strong>
            <span>{dropFileName}</span>
          </div>
        </div>
      )}

      {pendingAction && (
        <Dialog title={pendingAction.title} message={pendingAction.message} onCancel={() => setPendingAction(null)} busy={saving} error={error ?? undefined}>
          <button className="markora-dialog-button" disabled={saving} onClick={() => setPendingAction(null)} type="button">Cancel</button>
          <button
            className="markora-dialog-button markora-dialog-button-danger"
            disabled={saving}
            onClick={() => {
              const action = pendingAction.action;
              setPendingAction(null);
              void action();
            }}
            type="button"
          >
            Don’t save
          </button>
          <button
            autoFocus
            className="markora-dialog-button markora-dialog-button-primary"
            disabled={saving}
            onClick={async () => {
              const { action, paneId } = pendingAction;
              if (await paneHandlesRef.current.get(paneId)?.saveDocument(false)) {
                setPendingAction(null);
                await action();
              }
            }}
            type="button"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </Dialog>
      )}

      {sourceEdit && (
        <SourceDialog
          request={sourceEdit}
          themeId={theme.id}
          onClose={() => setSourceEdit(null)}
          onSaved={() => { getActiveHandle()?.didSaveSourceDialog(); }}
        />
      )}

      {!desktop.isNative && sourceConversionWarning && (
        <Dialog
          title="Review source conversion"
          message={`${sourceConversionWarning} Editing Markdown source may flatten this structure. You can undo the change to recover the rich document.`}
          onCancel={() => getActiveHandle()?.dismissSourceWarning()}
        >
          <button autoFocus className="markora-dialog-button" type="button" onClick={() => getActiveHandle()?.dismissSourceWarning()}>
            Keep rich text
          </button>
          <button
            className="markora-dialog-button markora-dialog-button-primary"
            type="button"
            onClick={() => {
              const handle = getActiveHandle();
              handle?.dismissSourceWarning();
              handle?.toggleSourceMode(true);
            }}
          >
            Continue to source
          </button>
        </Dialog>
      )}

      {tableSaveWarning && (
        <Dialog title="Review table conversion" message={tableSaveWarning.message} onCancel={() => setTableSaveWarning(null)} busy={saving} error={error ?? undefined}>
          <button autoFocus className="markora-dialog-button" disabled={saving} onClick={() => setTableSaveWarning(null)} type="button">
            Keep editing
          </button>
          <button
            className="markora-dialog-button markora-dialog-button-primary"
            disabled={saving}
            onClick={async () => {
              const handle = paneHandlesRef.current.get(tableSaveWarning.paneId);
              if (await handle?.saveDocument(tableSaveWarning.saveAs, true)) {
                setTableSaveWarning(null);
                if (pendingAction) {
                  const action = pendingAction.action;
                  setPendingAction(null);
                  await action();
                }
              }
            }}
            type="button"
          >
            Save Markdown
          </button>
        </Dialog>
      )}

      {recoveryCandidate && (
        <Dialog title="Recover your document?" message={recoveryDetail(recoveryCandidate)} onCancel={() => {}}>
          <button
            className="markora-dialog-button"
            type="button"
            onClick={() => {
              recoveryReadyRef.current = true;
              setRecoveryCandidate(null);
              recoveryRef.current!.schedule(buildRecoveryRecord());
              const startupPath = windowInit.kind === "primary" ? windowInit.startupPath : null;
              if (startupPath) void openPath(startupPath);
            }}
          >
            Discard recovery
          </button>
          <button
            autoFocus
            className="markora-dialog-button markora-dialog-button-primary"
            type="button"
            onClick={() => {
              restoreRecovered(recoveryCandidate);
              recoveryReadyRef.current = true;
              setRecoveryCandidate(null);
            }}
          >
            Restore
          </button>
        </Dialog>
      )}

      {shortcutsOpen && (
        <ShortcutsDialog
          isMac={desktop.isMac}
          themeId={theme.id}
          focusToken={shortcutsFocusToken}
          onClose={() => setShortcutsOpen(false)}
        />
      )}
      {preferencesOpen && (
        <PreferencesDialog
          preferences={preferences}
          zoom={zoom}
          minZoom={ZOOM_LEVELS[0]}
          maxZoom={ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
          onZoomStep={(direction) => setZoom((current) => stepZoom(current, direction))}
          onZoomReset={() => setZoom(1)}
          isNative={desktop.isNative}
          appVersion={desktop.appVersion}
          themeId={effectiveThemeId}
          userThemes={userThemes}
          userThemesDir={userThemesDir}
          onOpenThemesFolder={handleOpenThemesFolder}
          onReloadUserThemes={() => { handleReloadUserThemes(false); }}
          onSelectTheme={selectTheme}
          initialTab={preferencesTab}
          focusToken={preferencesFocusToken}
          onChange={setPreferences}
          onTestUploader={(command) => desktop.testImageUploader(command)}
          onDetectPandoc={(customPath) => desktop.detectPandoc(customPath)}
          onOpenExternal={(url) => desktop.openExternal(url)}
          onListDictionaryWords={() => desktop.listDictionaryWords()}
          onAddDictionaryWord={(word) => desktop.addDictionaryWord(word)}
          onRemoveDictionaryWord={(word) => desktop.removeDictionaryWord(word)}
          onSubscribeDictionary={(listener) => desktop.onDictionaryChanged(listener)}
          updateResult={updateResult}
          checkingUpdates={checkingUpdates}
          onCheckUpdates={() => { void runUpdateCheck(true, { showNativeResult: false }); }}
          fileAssociationStatus={fileAssociationStatus}
          onRegisterFileAssociations={async () => {
            try {
              const status = await desktop.registerFileAssociations();
              setFileAssociationStatus(status);
              flashNotice("Registered .md file associations");
            } catch (cause) {
              showError(cause, "Could not register .md file associations.");
            }
          }}
          onUnregisterFileAssociations={async () => {
            try {
              const status = await desktop.unregisterFileAssociations();
              setFileAssociationStatus(status);
              flashNotice("Removed .md file associations");
            } catch (cause) {
              showError(cause, "Could not remove .md file associations.");
            }
          }}
          onClose={() => setPreferencesOpen(false)}
        />
      )}
      {quickOpenOpen && (
        <QuickOpenDialog
          items={quickOpenItems}
          commands={paletteCommands}
          initialMode={quickOpenMode}
          currentPath={activeDocSnapshot.path}
          hasFolder={Boolean(workspaceTree)}
          onSelect={(path) => { void openPath(path); }}
          onOpenFolder={() => { void openFolder(); }}
          onClose={() => setQuickOpenOpen(false)}
        />
      )}
      {linkRequest && (
        <LinkDialog
          request={linkRequest.request}
          onCancel={() => setLinkRequest(null)}
          onSubmit={(url, text) => {
            const target = linkRequest;
            setLinkRequest(null);
            paneHandlesRef.current.get(target.paneId)?.applyLink(url, text, target.request.needsText);
          }}
        />
      )}

      {!errorBanner && updateResult?.status === "available" && updateResult.latestVersion !== dismissedUpdateVersion && (
        <div className="app-toast app-toast-update" role="status" aria-live="polite">
          <span className="app-toast-icon app-toast-icon-accent"><Icon icon={Download} size={17} /></span>
          <span className="app-toast-copy">
            <strong>Markora v{updateResult.latestVersion} is available</strong>
            <span>You’re running v{updateResult.currentVersion}.</span>
          </span>
          <button
            className="app-toast-action app-toast-action-primary"
            onClick={() => desktop.openExternal(updateResult.downloadUrl)}
            type="button"
          >
            Download
          </button>
          <button
            className="app-toast-action"
            onClick={() => desktop.openExternal(updateResult.releaseUrl)}
            type="button"
          >
            Notes
          </button>
          <button
            aria-label="Dismiss update notification"
            className="app-toast-dismiss"
            onClick={() => {
              setDismissedUpdateVersion(updateResult.latestVersion);
              writeStoredString(DISMISSED_UPDATE_KEY, updateResult.latestVersion);
            }}
            type="button"
          >
            <Icon icon={X} size={16} />
          </button>
        </div>
      )}

      {errorBanner && (
        <div className="app-toast" role="alert">
          <span className="app-toast-icon"><Icon icon={CircleAlert} size={17} /></span>
          <span className="app-toast-copy">
            <strong>Something went wrong</strong>
            <span>{errorBanner.message}</span>
          </span>
          {errorBanner.action && (
            <button className="app-toast-action" onClick={errorBanner.action.run} type="button">
              {errorBanner.action.label}
            </button>
          )}
          <button aria-label="Dismiss" className="app-toast-dismiss" onClick={() => setError(null)} type="button">
            <Icon icon={X} size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
