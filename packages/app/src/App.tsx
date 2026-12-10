import { useSourceMode } from "./useSourceMode";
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
import Redo2 from "@lucide/icons/icons/redo-2";
import RefreshCw from "@lucide/icons/icons/refresh-cw";
import Search from "@lucide/icons/icons/search";
import Settings from "@lucide/icons/icons/settings";
import Download from "@lucide/icons/icons/download";
import Printer from "@lucide/icons/icons/printer";
import Save from "@lucide/icons/icons/save";
import Sigma from "@lucide/icons/icons/sigma";
import Strikethrough from "@lucide/icons/icons/strikethrough";
import Table2 from "@lucide/icons/icons/table-2";
import TextSearch from "@lucide/icons/icons/text-search";
import Undo2 from "@lucide/icons/icons/undo-2";
import X from "@lucide/icons/icons/x";
import { createEditor, type MarkdownEditor, type MarkdownEditorHeadingLevel } from "markora";
import { createAlertsExtension, type AlertKind } from "markora-extension-alerts";
import { createFrontmatterExtension } from "markora-extension-frontmatter";
import { createHtmlExtension } from "markora-extension-html";
import { createTocExtension } from "markora-extension-toc";
import { useDocumentAnalysis } from "./useDocumentAnalysis";
import { createFootnotesExtension } from "markora-extension-footnotes";
import { createMathExtension } from "markora-extension-math";
import { createDiagramsExtension } from "markora-extension-diagrams";
import { createRenderers, type MarkoraRenderers } from "markora-renderers";
import "markora-renderers/styles.css";
import { SourceDialog, type SourceEdit } from "./SourceDialog";
import { createDocumentBridge } from "./documentBridge";
import { FindBar } from "./FindBar";
import { renderHtmlBlockPreview } from "./htmlPreview";
import { createSearchExtension } from "./searchExtension";
import { useDocumentSearch } from "./useDocumentSearch";
import { DocumentController, type DocumentStash } from "./DocumentController";
import { DocumentHistory } from "./DocumentHistory";
import { EditorTabs, type EditorTabView } from "./EditorTabs";
import { FolderSearchPanel, type FolderSearchScope } from "./FolderSearchPanel";
import type { FolderSearchFile, FolderSearchLine, FolderSearchOptions } from "./folderSearch";
import { applyMoves, basenameOf, isSameOrInside, relativeToRoot } from "./pathOperations";
import { DocumentConflictError } from "./persistence";
import { createMathContextMenuProvider } from "@markora/react-ui/mathContextMenu";
import { createDiagramContextMenuProvider } from "@markora/react-ui/diagramContextMenu";
import { createDefaultUi } from "markora-ui";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { MarkdownThemeController } from "markora/themes";
import { desktop, type DesktopMenuActions, type NativeContextMenuItem, type NativeEditRole } from "./desktop";
import { AppMenuBar } from "./AppMenuBar";
import { useDocumentExport } from "./useDocumentExport";
import { createDetachedSnapshot, type DocumentSnapshot, type RecoveryRecord } from "./documentSession";
import { Dialog } from "./Dialog";
import { LinkDialog, type LinkRequest } from "./LinkDialog";
import { PreferencesDialog, type PreferencesTab } from "./PreferencesDialog";
import { QuickOpenDialog } from "./QuickOpenDialog";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { BrandMark } from "./BrandMark";
import { RecoveryJournal } from "./RecoveryJournal";
import { WorkspaceTreeView } from "./WorkspaceTreeView";
import {
  countDocumentWords,
  documentNameFromPath,
  isMarkdownPath,
  type DocumentOutlineItem,
  type RecentDocument,
  upsertRecentDocument,
} from "./document";
import { Icon } from "./Icon";
import {
  DEFAULT_AUTO_PAIRS,
  EDITOR_FONT_VALUES,
  EDITOR_LINE_HEIGHT_VALUES,
  EDITOR_WIDTH_VALUES,
  readStoredPreferences,
  storePreferences,
  type AppPreferences,
} from "./preferences";
import type { SourceEditorHandle } from "./SourceEditor";
import { welcomeMarkdown } from "./welcome";
import type { QuickOpenItem, WorkspaceTree } from "./workspace";
import { formatReadingTime, readStoredZoom, stepZoom, storeZoom } from "./zoom";

const SourceEditor = lazy(async () => ({
  default: (await import("./SourceEditor")).SourceEditor,
}));

type SidebarTab = "files" | "outline" | "recent" | "search";
type EditorTab = Readonly<{ id: string; untitled: number }>;
type ParkedTab = Readonly<{ stash: DocumentStash; scrollTop: number }>;
type PendingAction = Readonly<{
  action: () => void | Promise<void>;
  message: string;
  title: string;
}>;

type ErrorBanner = Readonly<{
  message: string;
  action?: Readonly<{ label: string; run: () => void }>;
}>;

const RECENTS_KEY = "markora-app.recent-documents";
const WORKSPACE_FOLDER_KEY = "markora-app.workspace-folder";
const SIDEBAR_WIDTH_KEY = "markora-app.sidebar-width";
const SIDEBAR_DEFAULT_WIDTH = 265;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 440;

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
      ? value.filter((item): item is RecentDocument => Boolean(
          item && typeof item === "object"
          && typeof (item as RecentDocument).name === "string"
          && typeof (item as RecentDocument).path === "string"
          && typeof (item as RecentDocument).touchedAt === "number",
        )).slice(0, 8)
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
  const [sourceEdit, setSourceEdit] = useState<SourceEdit | null>(null);
  const renderersRef = useRef<MarkoraRenderers | null>(null);
  const [mathExtension] = useState(() => createMathExtension({ renderer: request => renderersRef.current!.math(request) }));
  const [diagramsExtension] = useState(() => createDiagramsExtension({ renderers: { mermaid: request => renderersRef.current!.diagrams.mermaid(request), plantuml: request => renderersRef.current!.diagrams.plantuml(request) }, onEditSource: request =>
    setSourceEdit({ title: `Edit ${request.kind}`, source: request.source, update: source => request.update({ source }) }) }));
  const [frontmatterExtension] = useState(() => createFrontmatterExtension({
    onEditSource: request => setSourceEdit({ title: "Edit YAML front matter", source: request.source, update: source => request.update(source) }),
  }));
  const [alertsExtension] = useState(() => createAlertsExtension());
  const [htmlExtension] = useState(() => createHtmlExtension({
    renderer: renderHtmlBlockPreview,
    onEditSource: request => setSourceEdit({ title: "Edit HTML", source: request.source, update: source => request.update(source) }),
  }));
  const editorHostRef = useRef<HTMLDivElement>(null);
  const appRootRef = useRef<HTMLDivElement>(null);
  const titlebarRef = useRef<HTMLElement>(null);
  const editorRef = useRef<MarkdownEditor | null>(null);
  const sourceEditorRef = useRef<SourceEditorHandle | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [searchExtension] = useState(() => createSearchExtension());
  const [tocExtension] = useState(() => createTocExtension());
  const typewriterRef = useRef(false);
  const focusDimActiveRef = useRef(false);
  const [documentBridge] = useState(() => createDocumentBridge({
    isFocusDimActive: () => focusDimActiveRef.current,
    onCaretMove: () => {
      if (!typewriterRef.current || sourceModeRef.current) return;
      const current = editorRef.current;
      const viewport = viewportRef.current;
      if (!current || current.isDestroyed || !current.view.hasFocus() || !viewport) return;
      try {
        const coords = current.view.coordsAtPos(current.view.state.selection.head);
        const rect = viewport.getBoundingClientRect();
        const delta = coords.top - (rect.top + rect.height * 0.45);
        if (Math.abs(delta) > 14) viewport.scrollTop += delta;
      } catch {
        // Ignore transient coordinate lookups during layout changes.
      }
    },
  }));
  const [controller] = useState(() => new DocumentController(welcomeMarkdown));
  const actionBindings = useRef<ApplicationActionBindings>(null!);
  const [actions] = useState(() => createApplicationActions(
    () => actionBindings.current,
    () => !document.querySelector("dialog[open]"),
  ));
  const { document: documentSnapshot, saving, savingCopy, exporting } = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const applyingHistoryRef = useRef(false);
  const resourcePathRef = useRef<string | null>(null);
  const dragDepthRef = useRef(0);
  const [startupReady, setStartupReady] = useState(false);
  const recoveryReadyRef = useRef(false);
  const recoveryRef = useRef<RecoveryJournal | null>(null);
  const [recoveryCandidate, setRecoveryCandidate] = useState<RecoveryRecord | null>(null);
  const closeRequestedRef = useRef(false);
  const [recents, setRecents] = useState<readonly RecentDocument[]>(readStoredRecents);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(readStoredSidebarWidth);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("outline");
  const [tabs, setTabs] = useState<readonly EditorTab[]>(() => [{ id: "tab-1", untitled: 1 }]);
  const [activeTabId, setActiveTabId] = useState("tab-1");
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const tabSequenceRef = useRef(1);
  // Background tabs keep their document, baseline, history and scroll position here.
  const parkedTabsRef = useRef(new Map<string, ParkedTab>());
  const [parkedVersion, setParkedVersion] = useState(0);
  const [searchScope, setSearchScope] = useState<FolderSearchScope | null>(null);
  const [searchPanelFocus, setSearchPanelFocus] = useState(0);
  const [treeReveal, setTreeReveal] = useState<Readonly<{ path: string; token: number }> | null>(null);
  const [editorVersion, setEditorVersion] = useState(0);
  const [sourceEditorVersion, setSourceEditorVersion] = useState(0);
  const [documentRevision, setDocumentRevision] = useState(0);
  const [dropFileName, setDropFileName] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [nativeDialogOpen, setNativeDialogOpen] = useState(false);
  const nativeDialogOpenRef = useRef(false);
  const [errorBanner, setErrorBanner] = useState<ErrorBanner | null>(null);
  const setError = useCallback((message: string | null, action?: ErrorBanner["action"]) => {
    setErrorBanner(message ? { message, ...(action ? { action } : {}) } : null);
  }, []);
  const error = errorBanner?.message ?? null;
  const [tableSaveWarning, setTableSaveWarning] = useState<{ saveAs: boolean; message: string } | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcutsFocusToken, setShortcutsFocusToken] = useState(0);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [preferencesTab, setPreferencesTab] = useState<PreferencesTab>("editor");
  const [preferencesFocusToken, setPreferencesFocusToken] = useState(0);
  const openPreferences = useCallback((tab: PreferencesTab = "editor") => {
    setPreferencesTab(tab);
    setPreferencesOpen(true);
    setPreferencesFocusToken(token => token + 1);
  }, []);
  const openShortcuts = useCallback(() => {
    setShortcutsOpen(true);
    setShortcutsFocusToken(token => token + 1);
  }, []);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [linkRequest, setLinkRequest] = useState<LinkRequest | null>(null);
  const [zoom, setZoom] = useState(readStoredZoom);
  const [preferences, setPreferences] = useState<AppPreferences>(readStoredPreferences);
  const [workspaceTree, setWorkspaceTree] = useState<WorkspaceTree | null>(null);
  // True when the Files tab is following the current document's folder (Typora-style)
  // rather than a folder the user explicitly opened.
  const workspaceFollowsDocumentRef = useRef(false);
  const browserFileReaderRef = useRef<((path: string) => Promise<string>) | null>(null);
  const [externalChange, setExternalChange] = useState<"modified" | "deleted" | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const statusNoticeTimerRef = useRef<number | undefined>(undefined);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const spellcheckRef = useRef(preferences.spellcheck);
  spellcheckRef.current = preferences.spellcheck;
  typewriterRef.current = preferences.typewriterMode;
  const searchOpenRef = useRef(false);
  const lastUiSignatureRef = useRef("");
  const lastSourceHistoryRef = useRef("");
  const themePickerPointerRef = useRef(false);
  useEffect(() => { storeZoom(zoom); }, [zoom]);
  useEffect(() => { storePreferences(preferences); }, [preferences]);

  const flashNotice = useCallback((message: string) => {
    setStatusNotice(message);
    if (statusNoticeTimerRef.current !== undefined) window.clearTimeout(statusNoticeTimerRef.current);
    statusNoticeTimerRef.current = window.setTimeout(() => {
      statusNoticeTimerRef.current = undefined;
      setStatusNotice(null);
    }, 2000);
  }, []);
  useEffect(() => () => { if (statusNoticeTimerRef.current !== undefined) window.clearTimeout(statusNoticeTimerRef.current); }, []);

  const showError = useCallback((cause: unknown, fallback: string) => {
    setError(cause instanceof Error ? cause.message : fallback);

  }, []);

  const sourceSession = useSourceMode({ controller, editorRef, sourceEditorRef, viewportRef,
    finishEditing: () => editorRef.current?.extensions.get(mathExtension).commands.finishEditing() ?? true,
    onSourceEntry: markdown => updateLiveMarkdown(markdown), onError: showError });
  const { sourceMode, sourceModeRef, warning: sourceConversionWarning, toggleSourceMode } = sourceSession;

  const { searchOpen, searchOptions, setSearchOptions, replacement, setReplacement,
    searchIndex, setSearchIndex, searchFocusRequest, searchResults, openSearch,
    closeSearch, nextMatch, replaceMatches, revealMatch } = useDocumentSearch({
      controller, editorRef, sourceEditorRef, sourceMode, sourceModeRef,
      searchExtension, markdown: documentSnapshot.markdown, documentRevision, savingCopy,
    });
  searchOpenRef.current = searchOpen;
  focusDimActiveRef.current = focusMode && preferences.focusDim && !sourceMode;

  useEffect(() => {
    const current = editorRef.current;
    if (!current || current.isDestroyed || sourceMode) return;
    current.extensions.get(documentBridge).commands.refreshFocusDim();
  }, [focusMode, preferences.focusDim, sourceMode, documentBridge]);

  const dirty = documentSnapshot.markdown !== documentSnapshot.savedMarkdown;
  const documentName = documentNameFromPath(documentSnapshot.path);
  const analysis = useDocumentAnalysis(documentSnapshot.markdown, sourceMode && sidebarOpen && sidebarTab === "outline");
  const outline: readonly DocumentOutlineItem[] = sourceMode ? analysis.outline
    : editorRef.current?.extensions.get(tocExtension).state.getSnapshot().headings.map((heading, index) => ({
      id: `heading-${index}`, level: heading.level, text: heading.label, position: heading.position, offset: 0,
    })) ?? [];
  const { words: wordCount, characters: characterCount } = analysis;
  useEffect(() => { if (analysis.error) setError(analysis.error); }, [analysis.error]);

  // Highlight the outline entry for the section currently at the top of the page.
  // Reads live heading positions from tocExtension so typing never tears down listeners or forces layout.
  const pinnedHeadingRef = useRef<string | null>(null);
  const outlineVisible = !sourceMode && sidebarOpen && sidebarTab === "outline" && outline.length > 0;
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !outlineVisible) { setActiveHeadingId(null); return; }
    let frame = 0;
    const update = () => {
      frame = 0;
      const current = editorRef.current;
      if (!current || current.isDestroyed) return;
      const headings = current.extensions.get(tocExtension).state.getSnapshot().headings;
      if (!headings.length) { setActiveHeadingId(null); return; }
      const viewportBox = viewport.getBoundingClientRect();
      if (pinnedHeadingRef.current) {
        const pinnedIndex = Number(pinnedHeadingRef.current.slice("heading-".length));
        const pinned = Number.isInteger(pinnedIndex) ? headings[pinnedIndex] : undefined;
        if (pinned) {
          const dom = current.view.nodeDOM(pinned.position);
          const box = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
          if (box && box.bottom > viewportBox.top && box.top < viewportBox.bottom) {
            setActiveHeadingId(pinnedHeadingRef.current);
            return;
          }
        }
      }
      pinnedHeadingRef.current = null;
      const threshold = viewportBox.top + Math.min(80, viewport.clientHeight / 4);
      let active: string | null = null;
      for (let index = 0; index < headings.length; index += 1) {
        const dom = current.view.nodeDOM(headings[index].position);
        if (!(dom instanceof HTMLElement)) continue;
        if (dom.getBoundingClientRect().top <= threshold) active = `heading-${index}`;
        else break;
      }
      if (!active && viewport.scrollTop < 8) active = "heading-0";
      setActiveHeadingId(active);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const release = () => {
      if (pinnedHeadingRef.current !== null) {
        pinnedHeadingRef.current = null;
        schedule();
      }
    };
    const onNavKeyDown = (event: KeyboardEvent) => {
      if (pinnedHeadingRef.current === null) return;
      if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "PageUp"
        || event.key === "PageDown" || event.key === "Home" || event.key === "End") {
        release();
      }
    };
    schedule();
    viewport.addEventListener("scroll", schedule, { passive: true });
    viewport.addEventListener("wheel", release, { passive: true });
    viewport.addEventListener("touchmove", release, { passive: true });
    viewport.addEventListener("keydown", onNavKeyDown);
    window.addEventListener("resize", schedule);
    return () => {
      viewport.removeEventListener("scroll", schedule);
      viewport.removeEventListener("wheel", release);
      viewport.removeEventListener("touchmove", release);
      viewport.removeEventListener("keydown", onNavKeyDown);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, [outlineVisible, outline.length, documentRevision, tocExtension]);

  useEffect(() => {
    if (!activeHeadingId) return;
    const item = document.querySelector<HTMLElement>(`.app-outline-item[data-active="true"]`);
    const nav = item?.closest<HTMLElement>(".app-outline");
    if (!item || !nav) return;
    const itemBox = item.getBoundingClientRect(), navBox = nav.getBoundingClientRect();
    if (itemBox.top < navBox.top) nav.scrollTop -= navBox.top - itemBox.top + 8;
    else if (itemBox.bottom > navBox.bottom) nav.scrollTop += itemBox.bottom - navBox.bottom + 8;
  }, [activeHeadingId]);

  useEffect(() => {
    desktop.setThemeSource(theme.colorScheme === "auto" ? "system" : theme.colorScheme);
  }, [theme.colorScheme]);

  const hasWebDialog = Boolean(
    pendingAction || recoveryCandidate || tableSaveWarning || quickOpenOpen || linkRequest
    || (!desktop.isNative && (sourceConversionWarning || sourceEdit || shortcutsOpen || preferencesOpen)),
  );
  const hasOpenDialog = Boolean(nativeDialogOpen || hasWebDialog);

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
  }, [theme.id, theme.colorScheme, hasWebDialog, focusMode]);

  useEffect(() => {
    desktop.setWindowState({
      title: `${dirty ? "• " : ""}${documentName} — Markora`,
      dirty,
      filePath: documentSnapshot.path,
    });
  }, [dirty, documentName, documentSnapshot.path]);

  useEffect(() => {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(recents));
  }, [recents]);

  const updateLiveMarkdown = useCallback((markdown: string) => {
    if (sourceModeRef.current && !applyingHistoryRef.current) controller.history.record({
      source: markdown, mode: "source", selection: sourceEditorRef.current?.getSelection(),
    }, "source");
    controller.edit(markdown);
  }, []);

  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) return;

    const renderers = createRenderers();
    renderersRef.current = renderers;
    const editor = createEditor({
      element: host,
      ariaLabel: "Markdown document",
      markdown: controller.markdown,
      autofocus: true,
      placeholder: "Start writing…",
      attributes: { "data-markora-app-editor": "true", spellcheck: spellcheckRef.current ? "true" : "false" },
      typing: preferences.autoPairs ? { autoPairs: DEFAULT_AUTO_PAIRS, wrapSelection: true } : undefined,
      ui: createDefaultUi({ contextMenu: {
        clipboard: desktop.getClipboard(),
        present: ({ items, x, y }) => desktop.showContextMenu(items, x, y),
        providers: [createMathContextMenuProvider(mathExtension, () => { actions.run("math"); }), createDiagramContextMenuProvider(diagramsExtension)],
        onError: cause => showError(cause, "This editor action could not be completed."),
        transform: items => actions.bindHistoryMenu(items),
      } }),
      extensions: [
        frontmatterExtension,
        createFootnotesExtension(),
        tocExtension,
        alertsExtension,
        htmlExtension,
        documentBridge,
        searchExtension,
        mathExtension,
        diagramsExtension,
      ],
      resources: {
        images: { allowedProtocols: ["http:", "https:", "data:", "file:", "markora-file:"] },
        links: { allowedProtocols: ["http:", "https:", "mailto:", "tel:", "file:"] },
        resolveUrl: ({ url }) => desktop.resolveResource(resourcePathRef.current, url),
        openUrl: ({ url }) => desktop.openExternal(url),
        assets: {
          allowedMimeTypes: ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"],
          upload: async ({ file, reportProgress, signal }) => {
            const snapshot = controller.snapshot;
            const prefs = preferencesRef.current;
            const uploadOptions = { onProgress: reportProgress, signal };
            let result = await desktop.uploadImage({
              file,
              mode: prefs.imageMode,
              commandTemplate: prefs.imageUploaderCommand,
              documentPath: snapshot.path,
            }, uploadOptions);
            if (signal.aborted || snapshot.id !== controller.snapshot.id) {
              throw new DOMException("Upload cancelled", "AbortError");
            }
            if (prefs.imageMode !== "custom-cli" && snapshot.path !== controller.path) {
              result = await desktop.uploadImage({
                file,
                mode: prefs.imageMode,
                commandTemplate: prefs.imageUploaderCommand,
                documentPath: controller.path,
              }, uploadOptions);
            }
            if (signal.aborted || snapshot.id !== controller.snapshot.id || sourceModeRef.current) {
              throw new DOMException("Upload cancelled", "AbortError");
            }
            return {
              kind: "image",
              url: result.url,
              alt: result.alt ?? file.name.replace(/\.[^.]+$/u, ""),
              ...(result.title ? { title: result.title } : {}),
            };
          },
        },
      },
      onChange: updateLiveMarkdown,
    });
    editorRef.current = editor;
    setEditorVersion((version) => version + 1);
    const untrackErrors = editor.subscribe("error", event => {
      setError(event.error instanceof Error ? event.error.message : "The editor could not complete this operation.");
    });
    const untrackAssets = editor.subscribe("asset", event => {
      if (event.upload.error) {
        const cause = event.upload.error.cause;
        const message = cause instanceof Error && cause.message ? cause.message : event.upload.error.message;
        const action = preferencesRef.current.imageMode === "custom-cli"
          ? { label: "Image settings", run: () => { setError(null); openPreferences("images"); } }
          : undefined;
        setError(message, action);
      }
    });
    const breakInputHistory = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches("textarea, input")) controller.history.breakGroup();
    };
    editor.view.dom.addEventListener("focusin", breakInputHistory);
    editor.view.dom.addEventListener("focusout", breakInputHistory);
    const readUiSignature = () => {
      const { isActive } = editor.state;
      const { selection } = editor.view.state;
      const heading = ([1, 2, 3, 4, 5, 6] as const).find(level => isActive.heading(level)) ?? 0;
      const headings = editor.extensions.get(tocExtension).state.getSnapshot().headings;
      let outlineSig = String(headings.length);
      for (let i = 0; i < headings.length; i += 1) {
        outlineSig += `\0${headings[i].level}:${headings[i].label}`;
      }
      const searchSig = searchOpenRef.current
        ? (() => {
            const matches = editor.extensions.get(searchExtension).state.getMatches().matches;
            return `${matches.length}:${matches[0]?.from ?? -1}:${matches[matches.length - 1]?.from ?? -1}`;
          })()
        : "";
      const selSig = selection.empty ? "" : `${selection.from}:${selection.to}`;
      return [
        isActive.mark("strong") ? 1 : 0,
        isActive.mark("em") ? 1 : 0,
        isActive.mark("strike") ? 1 : 0,
        isActive.mark("code") ? 1 : 0,
        isActive.mark("link") ? 1 : 0,
        heading,
        controller.history.canUndo ? 1 : 0,
        controller.history.canRedo ? 1 : 0,
        selSig,
        searchSig,
        outlineSig,
      ].join("|");
    };
    lastUiSignatureRef.current = readUiSignature();
    const untrackHistory = editor.subscribe("update", event => {
      if (applyingHistoryRef.current || event.origin === "reset" || sourceModeRef.current) return;
      const { doc, selection } = editor.view.state;
      controller.history.record({ source: doc, mode: "rich", richSelection: selection.getBookmark() },
        event.origin === "user" ? "rich" : null);
      const nextSignature = readUiSignature();
      if (nextSignature !== lastUiSignatureRef.current) {
        lastUiSignatureRef.current = nextSignature;
        setEditorVersion((version) => version + 1);
      }
    });
    const unsubscribe = editor.subscribe("state", () => {
      const nextSignature = readUiSignature();
      if (nextSignature !== lastUiSignatureRef.current) {
        lastUiSignatureRef.current = nextSignature;
        setEditorVersion((version) => version + 1);
      }
    });

    return () => {
      unsubscribe();
      untrackHistory();
      editor.view.dom.removeEventListener("focusin", breakInputHistory);
      editor.view.dom.removeEventListener("focusout", breakInputHistory);
      untrackAssets();
      untrackErrors();
      editor.destroy();
      renderers.destroy();
      renderersRef.current = null;
      editorRef.current = null;
    };
  }, [updateLiveMarkdown, preferences.autoPairs]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      attributes: { "data-markora-app-editor": "true", spellcheck: preferences.spellcheck ? "true" : "false" },
    });
  }, [preferences.spellcheck]);

  const rememberPath = useCallback((path: string) => {
    setRecents((current) => upsertRecentDocument(current, path));
  }, []);


  if (!recoveryRef.current) {
    recoveryRef.current = new RecoveryJournal(snapshot => desktop.writeRecovery(snapshot), cause => showError(cause, "Recovery could not be saved."));
  }

  useEffect(() => {
    if (recoveryReadyRef.current) recoveryRef.current!.schedule(buildRecoveryRecord());
  }, [documentSnapshot, startupReady, tabs, activeTabId, parkedVersion]);

  /** Load a document into the single editor surface; `commit` updates the controller. */
  const loadDocument = useCallback((path: string | null, markdown: string, commit: () => void, restore?: Readonly<{ scrollTop: number }>) => {
    const previousPath = resourcePathRef.current;
    resourcePathRef.current = path;
    try {
      editorRef.current?.commands.resetMarkdown(markdown);
      editorRef.current?.refreshResources();
    } catch (cause) {
      resourcePathRef.current = previousPath;
      editorRef.current?.refreshResources();
      throw cause;
    }
    sourceSession.resetDocument(markdown);
    setSearchIndex(-1);
    setExternalChange(null);
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
    commit();
    lastUiSignatureRef.current = "";
    lastSourceHistoryRef.current = "";
    setDocumentRevision((revision) => revision + 1);
    window.requestAnimationFrame(() => {
      if (sourceModeRef.current) sourceEditorRef.current?.focus();
      else if (restore) editorRef.current?.focus();
      else editorRef.current?.focus("start");
      if (restore && viewportRef.current && !sourceModeRef.current) viewportRef.current.scrollTop = restore.scrollTop;
    });
  }, []);

  const replaceDocument = useCallback((path: string | null, markdown: string) => {
    loadDocument(path, markdown, () => controller.replace(path, markdown));
    if (path && desktop.isNative) rememberPath(path);
  }, [loadDocument, rememberPath]);

  const finishRichInput = () => sourceModeRef.current
    || (editorRef.current?.extensions.get(mathExtension).commands.finishEditing() ?? true);

  const saveDocument = useCallback(async (saveAs = false, acceptTableLoss = false) => {
    if (controller.getSnapshot().saving || !finishRichInput()) return false;
    const editor = editorRef.current;
    const issues = !sourceModeRef.current ? editor?.state.tableIssues() ?? [] : [];
    if (issues.length && !acceptTableLoss) {
      const message = [...new Set(issues.map(issue => issue.message))].join(" ");
      const nativeChoice = desktop.showMessageBox({
        type: "warning",
        title: "Review table conversion",
        message: "Review table conversion",
        detail: message,
        buttons: ["Keep editing", "Save Markdown"],
        defaultId: 0,
        cancelId: 0,
      });
      if (nativeChoice) {
        nativeDialogOpenRef.current = true;
        setNativeDialogOpen(true);
        try {
          const response = await nativeChoice;
          if (response !== 1) return false;
        } finally {
          nativeDialogOpenRef.current = false;
          setNativeDialogOpen(false);
        }
      } else {
        setTableSaveWarning({ saveAs, message });
        return false;
      }
    }
    setError(null);
    try {
      return await controller.save({
        flush: () => { if (!sourceModeRef.current) editorRef.current?.flushChange(); },
        savingCopy: saveAs && !!controller.path && !!editor,
        write: async snapshot => {
          let assets: { sourcePath: string; urls: string[] } | undefined;
          if (saveAs && snapshot.path && editor) {
            const doc = sourceModeRef.current ? editor.extensions.get(documentBridge).state.parse(snapshot.markdown) : editor.view.state.doc;
            const urls: string[] = [];
            doc?.descendants(node => { if (node.type.name === "image") urls.push(String(node.attrs.src)); });
            assets = { sourcePath: snapshot.path, urls };
          }
          const path = await desktop.saveDocument(saveAs ? null : snapshot.path,
            documentNameFromPath(snapshot.path), snapshot.markdown, assets);
          return desktop.isNative && !path ? null : { path };
        },
        didSave: (snapshot, path) => {
          setExternalChange(null);
          if (snapshot.id === controller.snapshot.id && resourcePathRef.current !== controller.path) {
            resourcePathRef.current = controller.path;
            editorRef.current?.refreshResources();
          }
          if (path && desktop.isNative) rememberPath(path);
        },
      });
    } catch (cause) {
      if (cause instanceof DocumentConflictError) setExternalChange("modified");
      showError(cause, "The document could not be saved.");
      return false;
    }
  }, [controller, rememberPath, showError]);

  const guardUnsaved = useCallback((action: PendingAction["action"], title: string, message: string) => {
    if (document.querySelector("dialog[open]") || nativeDialogOpenRef.current || !finishRichInput()) return;
    if (!sourceModeRef.current) editorRef.current?.flushChange();
    const run = async () => {
      try { await action(); }
      catch (cause) { showError(cause, "The document could not be changed."); }
    };
    if (!controller.dirty) {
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
      nativeDialogOpenRef.current = true;
      setNativeDialogOpen(true);
      void nativeChoice.then(async (response) => {
        nativeDialogOpenRef.current = false;
        setNativeDialogOpen(false);
        if (response === 0) {
          if (await saveDocument(false)) await run();
        } else if (response === 1) {
          await run();
        }
      }, (cause) => {
        nativeDialogOpenRef.current = false;
        setNativeDialogOpen(false);
        showError(cause, "Could not confirm unsaved changes.");
      });
      return;
    }
    setPendingAction({ action: run, title, message });
  }, [saveDocument, showError]);

  // ── Tabs ─────────────────────────────────────────────────────────────────────────
  // One editor surface; each tab parks its document, disk baseline, undo history and
  // scroll position while in the background and restores them when activated.
  const tabDocument = (id: string): DocumentSnapshot | null => (
    id === activeTabIdRef.current ? controller.snapshot : parkedTabsRef.current.get(id)?.stash.document ?? null
  );
  const isTabDirty = (id: string) => {
    const doc = tabDocument(id);
    return Boolean(doc && doc.markdown !== doc.savedMarkdown);
  };
  const tabLabel = (tab: EditorTab) => {
    const doc = tabDocument(tab.id);
    if (doc?.path) return basenameOf(doc.path);
    return tab.untitled > 1 ? `Untitled-${tab.untitled}` : "Untitled";
  };
  const findTabByPath = (path: string) => tabsRef.current.find(tab => tabDocument(tab.id)?.path === path)?.id ?? null;
  const nextUntitledNumber = () => {
    const used = new Set(tabsRef.current.filter(tab => !tabDocument(tab.id)?.path).map(tab => tab.untitled));
    let n = 1;
    while (used.has(n)) n += 1;
    return n;
  };
  function buildRecoveryRecord(): RecoveryRecord {
    const background = [...parkedTabsRef.current.values()]
      .map(parked => parked.stash.document)
      .filter(doc => doc.markdown !== doc.savedMarkdown)
      .map(doc => ({ path: doc.path, markdown: doc.markdown, savedMarkdown: doc.savedMarkdown }));
    return { ...controller.snapshot, tabs: background };
  }

  const setTabList = (next: readonly EditorTab[]) => {
    tabsRef.current = next;
    setTabs(next);
  };
  const setActiveTab = (id: string) => {
    activeTabIdRef.current = id;
    setActiveTabId(id);
  };
  const canSwitchTabs = () => !controller.getSnapshot().saving
    && !editorRef.current?.view.composing && !sourceEditorRef.current?.isComposing() && finishRichInput();
  const parkActiveTab = () => {
    if (!sourceModeRef.current) editorRef.current?.flushChange();
    parkedTabsRef.current.set(activeTabIdRef.current, {
      stash: controller.stash(),
      scrollTop: viewportRef.current?.scrollTop ?? 0,
    });
  };
  const restoreParked = (id: string) => {
    const parked = parkedTabsRef.current.get(id);
    if (!parked) return false;
    parkedTabsRef.current.delete(id);
    setActiveTab(id);
    loadDocument(parked.stash.document.path, parked.stash.document.markdown,
      () => controller.restore(parked.stash), { scrollTop: parked.scrollTop });
    return true;
  };

  const activateTab = useCallback((id: string) => {
    if (id === activeTabIdRef.current) return true;
    if (!parkedTabsRef.current.has(id) || !canSwitchTabs()) return false;
    parkActiveTab();
    return restoreParked(id);
  }, [loadDocument]);

  const insertTabAfterActive = (tab: EditorTab) => {
    const list = tabsRef.current;
    const index = list.findIndex(entry => entry.id === activeTabIdRef.current);
    const next = [...list];
    next.splice(index < 0 ? next.length : index + 1, 0, tab);
    setTabList(next);
  };

  /** Open a document in a tab: focus it if already open, reuse a pristine untitled tab,
   * or open a new tab next to the active one. */
  const openInTab = useCallback((path: string | null, content: string) => {
    if (path) {
      const existing = findTabByPath(path);
      if (existing) { activateTab(existing); return; }
    }
    if (!canSwitchTabs()) return;
    if (!sourceModeRef.current) editorRef.current?.flushChange();
    if (controller.path === null && !controller.dirty) {
      replaceDocument(path, content);
      return;
    }
    parkActiveTab();
    const id = `tab-${++tabSequenceRef.current}`;
    insertTabAfterActive({ id, untitled: path ? 0 : nextUntitledNumber() });
    setActiveTab(id);
    replaceDocument(path, content);
  }, [activateTab, replaceDocument]);

  const newTab = useCallback(() => {
    if (!canSwitchTabs()) return;
    const untitled = nextUntitledNumber();
    parkActiveTab();
    const id = `tab-${++tabSequenceRef.current}`;
    insertTabAfterActive({ id, untitled });
    setActiveTab(id);
    replaceDocument(null, "");
  }, [replaceDocument]);

  /** Remove a tab without prompting (callers handle unsaved changes). */
  const removeTab = useCallback((id: string) => {
    const list = tabsRef.current;
    const index = list.findIndex(tab => tab.id === id);
    if (index < 0) return;
    const remaining = list.filter(tab => tab.id !== id);
    parkedTabsRef.current.delete(id);
    if (id !== activeTabIdRef.current) {
      setTabList(remaining);
      setParkedVersion(version => version + 1);
      return;
    }
    const neighbor = list[index + 1] ?? list[index - 1];
    setTabList(remaining.length ? remaining : []);
    if (neighbor) {
      restoreParked(neighbor.id);
      return;
    }
    const fresh: EditorTab = { id: `tab-${++tabSequenceRef.current}`, untitled: 1 };
    setTabList([fresh]);
    setActiveTab(fresh.id);
    replaceDocument(null, "");
  }, [replaceDocument, loadDocument]);

  const runNativeChoice = async (options: Parameters<typeof desktop.showMessageBox>[0]) => {
    const choice = desktop.showMessageBox(options);
    if (!choice) return null;
    nativeDialogOpenRef.current = true;
    setNativeDialogOpen(true);
    try {
      return await choice;
    } finally {
      nativeDialogOpenRef.current = false;
      setNativeDialogOpen(false);
    }
  };

  /** Ask about one unsaved document; browser builds fall back to a discard confirmation. */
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

  const requestCloseTab = useCallback((id: string) => {
    if (!tabsRef.current.some(tab => tab.id === id)) return;
    if (id !== activeTabIdRef.current) {
      if (!isTabDirty(id)) { removeTab(id); return; }
      if (!activateTab(id)) return;
    }
    const name = tabLabel(tabsRef.current.find(tab => tab.id === id)!);
    guardUnsaved(() => removeTab(id), `Save changes to ${name}?`,
      "Your changes will be lost if you close this tab without saving.");
  }, [activateTab, removeTab, guardUnsaved]);

  /** Close several tabs, asking about each unsaved one; stops on Cancel. */
  const closeTabs = useCallback(async (ids: readonly string[]) => {
    for (const id of ids) {
      if (!tabsRef.current.some(tab => tab.id === id)) continue;
      if (id === activeTabIdRef.current && !sourceModeRef.current) editorRef.current?.flushChange();
      if (!isTabDirty(id)) { removeTab(id); continue; }
      if (!activateTab(id)) return;
      const choice = await askSaveChanges(tabLabel(tabsRef.current.find(tab => tab.id === id)!));
      if (choice === "cancel") return;
      if (choice === "save" && !(await saveDocument(false))) return;
      removeTab(id);
    }
  }, [activateTab, removeTab, saveDocument]);

  const cycleTab = useCallback((direction: 1 | -1) => {
    const list = tabsRef.current;
    if (list.length < 2) return;
    const index = list.findIndex(tab => tab.id === activeTabIdRef.current);
    activateTab(list[(index + direction + list.length) % list.length].id);
  }, [activateTab]);

  const reorderTab = useCallback((id: string, targetId: string, before: boolean) => {
    const list = [...tabsRef.current];
    const from = list.findIndex(tab => tab.id === id);
    if (from < 0) return;
    const [moved] = list.splice(from, 1);
    let to = list.findIndex(tab => tab.id === targetId);
    if (to < 0) return;
    if (!before) to += 1;
    list.splice(to, 0, moved);
    setTabList(list);
  }, []);

  /** Keep tabs, the active document and recents pointing at files that moved on disk. */
  const applyPathMoves = useCallback((moves: readonly Readonly<{ from: string; to: string }>[]) => {
    if (!moves.length) return;
    const activePath = controller.path;
    if (activePath) {
      const mapped = applyMoves(activePath, moves);
      if (mapped !== activePath) {
        controller.relocate(mapped);
        resourcePathRef.current = mapped;
        editorRef.current?.refreshResources();
      }
    }
    for (const [id, parked] of parkedTabsRef.current) {
      const path = parked.stash.document.path;
      if (!path) continue;
      const mapped = applyMoves(path, moves);
      if (mapped !== path) {
        parkedTabsRef.current.set(id, { ...parked, stash: { ...parked.stash, document: { ...parked.stash.document, path: mapped } } });
      }
    }
    setRecents(current => current.map(item => {
      const mapped = applyMoves(item.path, moves);
      return mapped === item.path ? item : { ...item, path: mapped, name: basenameOf(mapped) };
    }));
    setParkedVersion(version => version + 1);
  }, []);

  /** After deleting files: close clean tabs that pointed at them; unsaved ones stay open. */
  const closeTabsForDeletedPaths = useCallback((deleted: readonly string[]) => {
    for (const tab of [...tabsRef.current]) {
      const path = tabDocument(tab.id)?.path;
      if (!path || !deleted.some(root => isSameOrInside(root, path))) continue;
      if (tab.id === activeTabIdRef.current && !sourceModeRef.current) editorRef.current?.flushChange();
      if (!isTabDirty(tab.id)) removeTab(tab.id);
    }
    setRecents(current => current.filter(item => !deleted.some(root => isSameOrInside(root, item.path))));
  }, [removeTab]);

  /** Window close: confirm all unsaved tabs (Save All / Don't Save / Cancel). */
  const confirmCloseAll = async () => {
    if (document.querySelector("dialog[open]") || nativeDialogOpenRef.current || !finishRichInput()) return false;
    if (!sourceModeRef.current) editorRef.current?.flushChange();
    const dirty = tabsRef.current.filter(tab => isTabDirty(tab.id));
    if (!dirty.length) return true;
    if (dirty.length === 1) {
      if (!activateTab(dirty[0].id)) return false;
      const choice = await askSaveChanges(tabLabel(dirty[0]));
      if (choice === "cancel") return false;
      return choice === "discard" || await saveDocument(false);
    }
    const names = dirty.map(tabLabel);
    const response = await runNativeChoice({
      type: "warning",
      title: "Save changes?",
      message: `Do you want to save the changes to ${dirty.length} files?`,
      detail: `${names.slice(0, 8).join("\n")}${names.length > 8 ? `\n…and ${names.length - 8} more` : ""}\n\nYour changes will be lost if you don’t save them.`,
      buttons: ["Save All", "Don’t save", "Cancel"],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === null || response === 2) return false;
    if (response === 1) return true;
    for (const tab of dirty) {
      if (!activateTab(tab.id)) return false;
      if (!(await saveDocument(false))) return false;
    }
    return true;
  };

  const restoreRecovered = (recovery: RecoveryRecord) => {
    replaceDocument(recovery.path, recovery.savedMarkdown);
    if (recovery.path) desktop.restoreDiskBaseline(recovery.path, recovery.savedMarkdown);
    if (recovery.markdown !== recovery.savedMarkdown) sourceSession.restoreSource(recovery.markdown, recovery.savedMarkdown);
    const extra: EditorTab[] = [];
    let untitled = recovery.path ? 0 : 1;
    for (const tab of recovery.tabs ?? []) {
      const id = `tab-${++tabSequenceRef.current}`;
      parkedTabsRef.current.set(id, {
        stash: { document: createDetachedSnapshot(tab.path, tab.markdown, tab.savedMarkdown), history: new DocumentHistory(tab.markdown) },
        scrollTop: 0,
      });
      extra.push({ id, untitled: tab.path ? 0 : ++untitled });
      if (tab.path) desktop.restoreDiskBaseline(tab.path, tab.savedMarkdown);
    }
    if (extra.length) {
      setTabList([...tabsRef.current, ...extra]);
      setParkedVersion(version => version + 1);
    }
  };
  const recoveryDetail = (recovery: RecoveryRecord) => {
    const others = recovery.tabs?.length ?? 0;
    const name = documentNameFromPath(recovery.path);
    return others
      ? `Unsaved changes to ${name} and ${others} other ${others === 1 ? "document" : "documents"} were recovered from the previous session.`
      : `Unsaved changes to ${name} were recovered from the previous session.`;
  };

  const acceptOpenedDocument = openInTab;

  const openPath = useCallback(async (path: string) => {
    const existing = findTabByPath(path);
    if (existing) { activateTab(existing); return; }
    await controller.open(async () => {
      if (!desktop.isNative && browserFileReaderRef.current) {
        return await browserFileReaderRef.current(path);
      }
      return await desktop.readDocument(path);
    },
      content => acceptOpenedDocument(path, content),
      cause => showError(cause, `Could not open ${documentNameFromPath(path)}.`));
  }, [controller, acceptOpenedDocument, activateTab, showError]);

  const requestOpenPath = openPath;

  const openFolderPath = useCallback(async (folderPath: string, switchTab = true) => {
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
  }, [showError]);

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

  const copyText = useCallback(async (text: string, notice: string) => {
    try {
      const nativeClipboard = desktop.getClipboard();
      if (nativeClipboard?.write) await nativeClipboard.write({ text });
      else await navigator.clipboard.writeText(text);
      flashNotice(notice);
    } catch (cause) {
      showError(cause, "Could not copy to the clipboard.");
    }
  }, [flashNotice, showError]);

  const revealLabel = desktop.isMac ? "Reveal in Finder" : desktop.isWindows ? "Reveal in File Explorer" : "Open Containing Folder";

  const findInFolder = useCallback((folderPath?: string) => {
    const root = workspaceTree?.rootPath;
    setSidebarOpen(true);
    setSidebarTab("search");
    setSearchScope(root && folderPath && folderPath !== root && isSameOrInside(root, folderPath)
      ? { path: folderPath, label: relativeToRoot(root, folderPath) }
      : null);
    setSearchPanelFocus(token => token + 1);
  }, [workspaceTree?.rootPath]);

  const workspaceActions = useMemo(() => ({
    openFile: (path: string) => { void openPath(path); },
    create: async (kind: "file" | "folder", directory: string, name: string) => {
      if (!workspaceTree) return null;
      try {
        const created = kind === "file"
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
          flashNotice(result.moves.length === 1 ? `Moved ${basenameOf(result.moves[0].to)}` : `Moved ${result.moves.length} items`);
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
        message: paths.length === 1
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
          flashNotice(`${bin} unavailable — deleted ${count === 1 ? `“${basenameOf(result.deletedPermanently[0])}”` : `${count} items`} permanently`);
        }
        await refreshWorkspaceFolder();
      } catch (cause) {
        showError(cause, "Could not delete those items.");
      }
    },
    reveal: (path: string) => desktop.revealFile(path),
    copyPaths: (paths: readonly string[], relative: boolean) => {
      const root = workspaceTree?.rootPath;
      const text = paths.map(path => (relative && root ? relativeToRoot(root, path) : path)).join("\n");
      void copyText(text, paths.length === 1 ? "Copied path" : `Copied ${paths.length} paths`);
    },
    findInFolder: (path: string) => findInFolder(path),
    showMenu: (items: readonly NativeContextMenuItem[], x: number, y: number) => desktop.popupMenu(items, x, y),
  }), [workspaceTree, openPath, refreshWorkspaceFolder, applyPathMoves, closeTabsForDeletedPaths, copyText, findInFolder, showError, flashNotice]);

  const runFolderSearch = useCallback(async (options: FolderSearchOptions) => {
    const tree = workspaceTree;
    if (!tree) return { files: [], totalMatches: 0, searchedFiles: 0, truncated: false };
    const scopePath = searchScope?.path ?? tree.rootPath;
    const reader = browserFileReaderRef.current;
    return await desktop.searchFolder(scopePath, options, reader ? {
      files: tree.files.filter(file => {
        if (!searchScope) return true;
        const scoped = relativeToRoot(tree.rootPath, searchScope.path);
        return file.relativePath === scoped || file.relativePath.startsWith(`${scoped}/`);
      }),
      read: reader,
    } : undefined);
  }, [workspaceTree, searchScope]);

  const openSearchResult = useCallback(async (file: FolderSearchFile, line: FolderSearchLine, options: FolderSearchOptions) => {
    await openPath(file.path);
    if (controller.path !== file.path) return;
    revealMatch({ query: options.query, caseSensitive: options.caseSensitive ?? false, wholeWord: options.wholeWord ?? false }, line.occurrence);
  }, [openPath]);

  const showTabMenu = useCallback(async (id: string, x: number, y: number) => {
    const list = tabsRef.current;
    const index = list.findIndex(tab => tab.id === id);
    const path = tabDocument(id)?.path ?? null;
    const root = workspaceTree?.rootPath;
    const inWorkspace = Boolean(path && root && isSameOrInside(root, path));
    const choice = await desktop.popupMenu([
      { type: "action", id: "close", label: "Close", shortcut: desktop.isMac ? "⌘W" : "Ctrl+W" },
      { type: "action", id: "closeOthers", label: "Close Others", enabled: list.length > 1 },
      { type: "action", id: "closeRight", label: "Close to the Right", enabled: index < list.length - 1 },
      { type: "action", id: "closeSaved", label: "Close Saved" },
      { type: "action", id: "closeAll", label: "Close All" },
      { type: "separator" },
      { type: "action", id: "copyPath", label: "Copy Path", enabled: Boolean(path) },
      { type: "action", id: "copyRelativePath", label: "Copy Relative Path", enabled: inWorkspace },
      { type: "separator" },
      { type: "action", id: "reveal", label: revealLabel, enabled: Boolean(path) },
      { type: "action", id: "revealInSidebar", label: "Reveal in Sidebar", enabled: inWorkspace },
    ], x, y);
    switch (choice) {
      case "close": requestCloseTab(id); break;
      case "closeOthers": void closeTabs(list.filter(tab => tab.id !== id).map(tab => tab.id)); break;
      case "closeRight": void closeTabs(list.slice(index + 1).map(tab => tab.id)); break;
      case "closeSaved": void closeTabs(list.filter(tab => !isTabDirty(tab.id)).map(tab => tab.id)); break;
      case "closeAll": void closeTabs(list.map(tab => tab.id)); break;
      case "copyPath": if (path) void copyText(path, "Copied path"); break;
      case "copyRelativePath": if (path && root) void copyText(relativeToRoot(root, path), "Copied relative path"); break;
      case "reveal": if (path) desktop.revealFile(path); break;
      case "revealInSidebar":
        if (path) {
          setSidebarOpen(true);
          setSidebarTab("files");
          setTreeReveal(current => ({ path, token: (current?.token ?? 0) + 1 }));
        }
        break;
      default: break;
    }
  }, [workspaceTree?.rootPath, requestCloseTab, closeTabs, copyText]);

  const reloadFromDisk = useCallback(async () => {
    const path = documentSnapshot.path;
    if (!path || !desktop.isNative) return;
    try {
      const content = await desktop.readDocument(path);
      replaceDocument(path, content);
      flashNotice("Reloaded from disk");
    } catch (cause) {
      showError(cause, `Could not reload ${documentNameFromPath(path)}.`);
    }
  }, [documentSnapshot.path, replaceDocument, flashNotice, showError]);

  const saveAfterExternalDelete = useCallback(async () => {
    const path = documentSnapshot.path;
    if (!path || !desktop.isNative) return;
    desktop.restoreDiskBaseline(path, null);
    setExternalChange(null);
    await saveDocument(false);
  }, [documentSnapshot.path, saveDocument]);

  const openDocument = useCallback(async () => {
    await controller.open(() => desktop.openDocument(),
      opened => acceptOpenedDocument(opened.path, opened.content),
      cause => showError(cause, "The document could not be opened."));
  }, [controller, acceptOpenedDocument, showError]);

  const newDocument = useCallback(() => {
    newTab();
  }, [newTab]);

  useEffect(() => {
    return desktop.installCloseHandler(() => {
      if (closeRequestedRef.current) return;
      void confirmCloseAll().then(confirmed => {
        if (!confirmed) return;
        closeRequestedRef.current = true;
        const snapshot = controller.snapshot;
        // A clean checkpoint: everything was saved or deliberately discarded.
        recoveryRef.current!.schedule({ ...snapshot, savedMarkdown: snapshot.markdown, tabs: [] });
        void recoveryRef.current!.flush().then(() => {
          if (!sourceModeRef.current) editorRef.current?.flushChange();
          const current = controller.snapshot;
          if (current.id !== snapshot.id || current.revision !== snapshot.revision) {
            closeRequestedRef.current = false;
            recoveryRef.current!.schedule(buildRecoveryRecord());
            return;
          }
          desktop.forceClose();
        }).catch(cause => {
          closeRequestedRef.current = false;
          showError(cause, "Recovery could not be saved before closing.");
        });
      }, cause => showError(cause, "Could not confirm unsaved changes."));
    });
  }, [showError, activateTab, saveDocument]);

  useEffect(() => {
    let cancelled = false;
    void desktop.readRecovery().then(recovery => {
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
          nativeDialogOpenRef.current = true;
          setNativeDialogOpen(true);
          void nativeChoice.then((response) => {
            nativeDialogOpenRef.current = false;
            setNativeDialogOpen(false);
            if (cancelled) return;
            if (response === 0) {
              restoreRecovered(recovery);
              recoveryReadyRef.current = true;
            } else {
              recoveryReadyRef.current = true;
              recoveryRef.current!.schedule(buildRecoveryRecord());
              const startupPath = desktop.getStartupPath();
              if (startupPath) void openPath(startupPath);
            }
          }, (cause) => {
            nativeDialogOpenRef.current = false;
            setNativeDialogOpen(false);
            if (!cancelled) showError(cause, "Could not confirm document recovery.");
          });
        } else {
          setRecoveryCandidate(recovery);
        }
      } else {
        recoveryReadyRef.current = true;
        const startupPath = desktop.getStartupPath();
        if (startupPath) void openPath(startupPath);
      }
    }, cause => {
      if (!cancelled) {
        setStartupReady(true);
        showError(cause, "Recovery could not be read. It has been left intact.");
      }
    });
    const unsubscribe = desktop.onOpenPath(requestOpenPath);
    return () => { cancelled = true; unsubscribe(); };
  }, [openPath, requestOpenPath, showError]);

  // Restore last opened workspace folder on startup (native desktop only).
  useEffect(() => {
    if (!desktop.isNative) return;
    try {
      const savedFolder = localStorage.getItem(WORKSPACE_FOLDER_KEY);
      if (savedFolder) void openFolderPath(savedFolder, false);
    } catch { /* ignore */ }
  }, [openFolderPath]);

  // Typora-style Files tab: with no explicitly opened folder, follow the current
  // document's folder so siblings are one click (or Ctrl+P) away.
  useEffect(() => {
    const path = documentSnapshot.path;
    if (!desktop.isNative || !path) return;
    try { if (localStorage.getItem(WORKSPACE_FOLDER_KEY)) return; } catch { /* ignore */ }
    if (workspaceTree && !workspaceFollowsDocumentRef.current) return;
    const folder = desktop.parentDirectory(path);
    if (!folder || workspaceTree?.rootPath === folder) return;
    // Switching between tabs inside the followed folder keeps the tree stable.
    if (workspaceTree && isSameOrInside(workspaceTree.rootPath, path)) return;
    let cancelled = false;
    void desktop.listFolder(folder).then(tree => {
      if (cancelled || !tree) return;
      try { if (localStorage.getItem(WORKSPACE_FOLDER_KEY)) return; } catch { /* ignore */ }
      workspaceFollowsDocumentRef.current = true;
      browserFileReaderRef.current = null;
      setWorkspaceTree(tree);
    }, () => undefined);
    return () => { cancelled = true; };
  }, [documentSnapshot.path, workspaceTree]);

  useEffect(() => {
    try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth)); } catch { /* ignore */ }
  }, [sidebarWidth]);

  const startSidebarResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = sidebarWidthRef.current;
    setSidebarResizing(true);
    const onMove = (move: PointerEvent) => {
      setSidebarWidth(clampSidebarWidth(startWidth + move.clientX - startX));
    };
    const onEnd = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      setSidebarResizing(false);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  }, []);
  // Watch the active document on disk for external edits or removal.
  useEffect(() => {
    const path = documentSnapshot.path;
    setExternalChange(null);
    if (!path || !desktop.isNative) return;
    return desktop.watchDocument(path, kind => setExternalChange(kind));
  }, [documentSnapshot.path]);

  const requestDroppedDocument = useCallback(async (file: File) => {
    await controller.open(() => desktop.openDroppedDocument(file),
      opened => acceptOpenedDocument(opened.path, opened.content),
      cause => showError(cause, `Could not open ${file.name}.`));
  }, [controller, acceptOpenedDocument, showError]);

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
      resetDropTarget();
      requestDroppedDocument(file);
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

  const navigateHistory = useCallback((direction: "undo" | "redo") => {
    const editor = editorRef.current;
    if (!editor || editor.view.composing || sourceEditorRef.current?.isComposing() || !finishRichInput()) return;
    if (!sourceModeRef.current) editor.flushChange();
    const entry = controller.history[direction]();
    if (!entry) return;
    const markdown = typeof entry.source === "string"
      ? entry.source : editor.extensions.get(documentBridge).state.serialize(entry.source);
    applyingHistoryRef.current = true;
    try {
      if (!sourceModeRef.current) {
        if (typeof entry.source === "string") {
          editor.commands.resetMarkdown(markdown);
        } else {
          // Rich snapshots can contain structure that Markdown cannot encode.
          // Restore the stored model so undo never silently flattens that data.
          editor.view.dispatch(editor.view.state.tr
            .replaceWith(0, editor.view.state.doc.content.size, entry.source.content)
            .setMeta("addToHistory", false));
        }
        sourceSession.setRichBaseline(markdown);
      }
      controller.edit(markdown);
      if (sourceModeRef.current) {
        sourceEditorRef.current?.setMarkdown(markdown, entry.mode === "source" ? entry.selection : undefined);
        sourceEditorRef.current?.focus();
      } else {
        if (entry.mode === "rich" && entry.richSelection) {
          editor.view.dispatch(editor.view.state.tr.setSelection(entry.richSelection.resolve(editor.view.state.doc)));
        }
        editor.focus();
      }
      lastUiSignatureRef.current = "";
      lastSourceHistoryRef.current = "";
      setEditorVersion(version => version + 1);
    } catch (cause) {
      controller.history[direction === "undo" ? "redo" : "undo"]();
      showError(cause, "This change could not be restored. Try source mode.");
    } finally { applyingHistoryRef.current = false; }
  }, [showError]);

  const openMath = useCallback(() => {
    const current = editorRef.current;
    if (!current || sourceModeRef.current || controller.getSnapshot().exporting
      || current.view.composing || document.querySelector("dialog[open]")) return;
    controller.history.breakGroup();
    current.extensions.get(mathExtension).commands.editSelection();
  }, []);
  const exportDocument = useDocumentExport({ controller, editorRef, sourceEditorRef,
    sourceModeRef, documentBridge, documentName, themeController, finishRichInput, showError });

  const copyAsMarkdown = useCallback(async () => {
    const current = editorRef.current;
    if (!current || sourceModeRef.current) return;
    const captured = current.clipboard.captureSelection();
    if (!captured) return;
    const text = captured.content.markdown ?? captured.content.text;
    if (!text) return;
    try {
      const nativeClipboard = desktop.getClipboard();
      if (nativeClipboard?.write) await nativeClipboard.write({ text });
      else await navigator.clipboard.writeText(text);
      flashNotice("Copied Markdown");
    } catch (cause) {
      showError(cause, "Could not copy Markdown to the clipboard.");
    }
  }, [flashNotice, showError]);

  const pasteAsPlainText = useCallback(async () => {
    const current = editorRef.current;
    if (!current || sourceModeRef.current) return;
    try {
      const nativeClipboard = desktop.getClipboard();
      const text = nativeClipboard?.read ? (await nativeClipboard.read()).text : await navigator.clipboard.readText();
      if (text) current.commands.pastePlainText(text);
    } catch (cause) {
      showError(cause, "Could not paste plain text from the clipboard.");
    }
  }, [showError]);

  const insertFrontmatter = useCallback(() => {
    const current = editorRef.current;
    if (!current || sourceModeRef.current) return;
    const handle = current.extensions.get(frontmatterExtension);
    const snapshot = handle.state.getSnapshot();
    if (snapshot) {
      setSourceEdit({
        title: "Edit YAML front matter",
        source: snapshot.source,
        update: source => handle.commands.update(source),
      });
      return;
    }
    const title = documentNameFromPath(controller.path).replace(/\.[^.]+$/u, "");
    handle.commands.insert(`---\ntitle: ${title}\n---`);
  }, [controller, frontmatterExtension]);

  const insertAlert = useCallback((kind: AlertKind) => {
    const current = editorRef.current;
    if (!current || sourceModeRef.current) return;
    current.extensions.get(alertsExtension).commands.toggle(kind);
  }, [alertsExtension]);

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
    nativeDialogOpenRef.current = true;
    setNativeDialogOpen(true);
    void nativeChoice.then((response) => {
      nativeDialogOpenRef.current = false;
      setNativeDialogOpen(false);
      if (cancelled) return;
      sourceSession.dismissWarning();
      if (response === 1) toggleSourceMode(true);
    }, (cause) => {
      nativeDialogOpenRef.current = false;
      setNativeDialogOpen(false);
      sourceSession.dismissWarning();
      if (!cancelled) showError(cause, "Could not confirm source conversion.");
    });
    return () => { cancelled = true; };
  }, [sourceConversionWarning, toggleSourceMode, showError]);

  // Auto-save documents that already have a path on disk after typing pauses.
  useEffect(() => {
    if (!preferences.autoSave || !desktop.isNative || !documentSnapshot.path || !dirty
      || saving || exporting || hasOpenDialog || externalChange) return;
    const timer = window.setTimeout(() => {
      if (editorRef.current?.view.composing || sourceEditorRef.current?.isComposing()) return;
      if (!sourceModeRef.current && (editorRef.current?.state.tableIssues().length ?? 0) > 0) return;
      void saveDocument(false);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [preferences.autoSave, documentSnapshot.path, documentSnapshot.markdown, dirty, saving, exporting, hasOpenDialog, externalChange, saveDocument, sourceModeRef]);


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
  }, [navigateHistory]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && searchOpen && !event.isComposing && !document.querySelector("dialog[open]")) {
        event.preventDefault(); closeSearch(); return;
      }
      if (document.querySelector("dialog[open]") || event.isComposing) return;
      const ownsHistory = event.target instanceof Element && !event.target.closest("textarea, input") && !!event.target.closest(".app-editor, .app-source-editor");
      if (ownsHistory && !sourceModeRef.current && (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "v") {
        event.preventDefault();
        event.stopPropagation();
        void pasteAsPlainText();
        return;
      }
      const action = matchApplicationShortcut(event, ownsHistory);
      if (!action || (RICH_ONLY_ACTIONS.has(action) && sourceModeRef.current)) return;
      event.preventDefault();
      event.stopPropagation();
      actions.run(action);
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [navigateHistory, newDocument, openDocument, openSearch, closeSearch, searchOpen, pendingAction, recoveryCandidate, tableSaveWarning, sourceConversionWarning, saveDocument, toggleSourceMode, openMath]);

  const editor = editorRef.current;
  const active = {
    bold: editor?.state.isActive.mark("strong") ?? false,
    italic: editor?.state.isActive.mark("em") ?? false,
    strike: editor?.state.isActive.mark("strike") ?? false,
    code: editor?.state.isActive.mark("code") ?? false,
  };
  const activeBlock = ([1, 2, 3, 4, 5, 6] as const)
    .find((level) => editor?.state.isActive.heading(level))?.toString() ?? "";
  const selectionWords = (() => {
    if (sourceMode || !editor) return 0;
    const { from, to, empty } = editor.view.state.selection;
    if (empty || to - from > 500_000) return 0;
    return countDocumentWords(editor.view.state.doc.textBetween(from, to, " ", " "));
  })();
  const readingTime = formatReadingTime(wordCount);
  const folderName = parentFolderName(documentSnapshot.path);
  void editorVersion;
  void sourceEditorVersion;
  void parkedVersion;

  const tabViews: EditorTabView[] = (() => {
    const entries = tabs.map(tab => {
      const active = tab.id === activeTabId;
      const doc = active ? documentSnapshot : parkedTabsRef.current.get(tab.id)?.stash.document;
      const label = doc?.path ? basenameOf(doc.path) : tab.untitled > 1 ? `Untitled-${tab.untitled}` : "Untitled";
      return { tab, doc, label, active };
    });
    const counts = new Map<string, number>();
    for (const entry of entries) counts.set(entry.label, (counts.get(entry.label) ?? 0) + 1);
    return entries.map(({ tab, doc, label, active }) => ({
      id: tab.id,
      label,
      // Same-named files from different folders are told apart by their folder.
      description: (counts.get(label) ?? 0) > 1 && doc?.path ? parentFolderName(doc.path) ?? undefined : undefined,
      title: doc?.path ?? "Unsaved document",
      dirty: Boolean(doc && doc.markdown !== doc.savedMarkdown),
      active,
    }));
  })();

  const sourceShortcut = desktop.isMac ? "⌘/" : "Ctrl+/";
  // Presentation follows React state. Reading the previous committed DOM here
  // can leave toolbar actions disabled after a dialog unmounts.
  const canInteract = () => !hasOpenDialog
    && !editorRef.current?.view.composing && !sourceEditorRef.current?.isComposing();
  const canEditHistory = () => canInteract() && (sourceModeRef.current || !!editorRef.current?.view.editable);
  const canRichEdit = () => canInteract() && startupReady && !sourceModeRef.current && !!editorRef.current?.view.editable;
  actionBindings.current = {
    new: { enabled: canInteract, run: newDocument },
    open: { enabled: canInteract, run: openDocument },
    openFolder: { enabled: canInteract, run: openFolder },
    quickOpen: { enabled: canInteract, run: () => setQuickOpenOpen(true) },
    save: { enabled: () => canInteract() && !controller.getSnapshot().saving, run: async () => { await saveDocument(false); } },
    saveAs: { enabled: () => canInteract() && !controller.getSnapshot().saving, run: async () => { await saveDocument(true); } },
    undo: { enabled: () => canEditHistory() && controller.history.canUndo, run: () => navigateHistory("undo") },
    redo: { enabled: () => canEditHistory() && controller.history.canRedo, run: () => navigateHistory("redo") },
    exportHtml: { enabled: () => canInteract() && !controller.getSnapshot().exporting, run: () => exportDocument("html") },
    exportPdf: { enabled: () => canInteract() && !controller.getSnapshot().exporting, run: () => exportDocument("pdf") },
    math: { enabled: () => canInteract() && startupReady && !sourceModeRef.current && !controller.getSnapshot().exporting, run: openMath },
    search: { enabled: canInteract, run: openSearch },
    source: { enabled: canInteract, run: toggleSourceMode },
    sidebar: { enabled: canInteract, run: () => setSidebarOpen(open => !open) },
    focus: { enabled: canInteract, run: () => setFocusMode(on => !on) },
    typewriter: { enabled: canInteract, run: () => setPreferences(current => ({ ...current, typewriterMode: !current.typewriterMode })) },
    link: { enabled: canRichEdit, run: () => insertLink() },
    table: { enabled: canRichEdit, run: () => { editorRef.current?.ui?.createTable(); } },
    horizontalRule: { enabled: canRichEdit, run: () => { editorRef.current?.commands.insertHorizontalRule(); } },
    paragraph: { enabled: canRichEdit, run: () => { editorRef.current?.commands.setParagraph(); } },
    heading1: { enabled: canRichEdit, run: () => { editorRef.current?.commands.setHeading(1); } },
    heading2: { enabled: canRichEdit, run: () => { editorRef.current?.commands.setHeading(2); } },
    heading3: { enabled: canRichEdit, run: () => { editorRef.current?.commands.setHeading(3); } },
    heading4: { enabled: canRichEdit, run: () => { editorRef.current?.commands.setHeading(4); } },
    heading5: { enabled: canRichEdit, run: () => { editorRef.current?.commands.setHeading(5); } },
    heading6: { enabled: canRichEdit, run: () => { editorRef.current?.commands.setHeading(6); } },
    blockquote: { enabled: canRichEdit, run: () => { editorRef.current?.commands.toggleBlockquote(); } },
    codeBlock: { enabled: canRichEdit, run: () => { editorRef.current?.commands.setCodeBlock(); } },
    bulletList: { enabled: canRichEdit, run: () => { editorRef.current?.commands.toggleBulletList(); } },
    orderedList: { enabled: canRichEdit, run: () => { editorRef.current?.commands.toggleOrderedList(); } },
    taskList: { enabled: canRichEdit, run: () => { editorRef.current?.commands.toggleTaskList(); } },
    copyMarkdown: { enabled: canRichEdit, run: copyAsMarkdown },
    preferences: { enabled: canInteract, run: () => openPreferences("editor") },
    shortcuts: { enabled: canInteract, run: openShortcuts },
    zoomIn: { enabled: () => !hasOpenDialog, run: () => setZoom(current => stepZoom(current, 1)) },
    zoomOut: { enabled: () => !hasOpenDialog, run: () => setZoom(current => stepZoom(current, -1)) },
    zoomReset: { enabled: () => !hasOpenDialog, run: () => setZoom(1) },
    closeTab: { enabled: canInteract, run: () => requestCloseTab(activeTabIdRef.current) },
    nextTab: { enabled: canInteract, run: () => cycleTab(1) },
    previousTab: { enabled: canInteract, run: () => cycleTab(-1) },
    findInFolder: { enabled: canInteract, run: () => findInFolder() },
  };
  const canUndo = actions.can("undo");
  const canRedo = actions.can("redo");
  const canFormat = actions.can("paragraph");
  const canExport = actions.can("exportPdf");
  const canInsertMath = actions.can("math");
  const canInsertLink = actions.can("link");

  // Shared menu action snapshot — updates only when menu labels, checkmarks, or enabled flags change,
  // never on per-keystroke editor state ticks.
  const desktopMenuActions = useMemo<DesktopMenuActions>(() => ({
    newDocument: () => { actions.run("new"); },
    openDocument: () => { actions.run("open"); },
    openFolder: () => { actions.run("openFolder"); },
    quickOpen: () => { actions.run("quickOpen"); },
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
    pastePlainText: () => { void pasteAsPlainText(); },
    canFormat,
    toggleBold: () => { editorRef.current?.commands.toggleMark("strong"); },
    toggleItalic: () => { editorRef.current?.commands.toggleMark("em"); },
    toggleStrike: () => { editorRef.current?.commands.toggleMark("strike"); },
    toggleCode: () => { editorRef.current?.commands.toggleMark("code"); },
    setParagraph: () => { actions.run("paragraph"); },
    setHeading: level => { actions.run(`heading${level}` as const); },
    toggleBlockquote: () => { actions.run("blockquote"); },
    setCodeBlock: () => { actions.run("codeBlock"); },
    toggleBulletList: () => { actions.run("bulletList"); },
    toggleOrderedList: () => { actions.run("orderedList"); },
    toggleTaskList: () => { actions.run("taskList"); },
    insertAlert,
    insertTable: () => { actions.run("table"); },
    insertHorizontalRule: () => { actions.run("horizontalRule"); },
    insertFrontmatter,
    toggleSidebar: () => { actions.run("sidebar"); },
    toggleSourceMode: () => { actions.run("source"); },
    toggleFocusMode: () => { actions.run("focus"); },
    typewriterMode: preferences.typewriterMode,
    toggleTypewriterMode: () => { actions.run("typewriter"); },
    showPreferences: () => { actions.run("preferences"); },
    showShortcuts: () => { actions.run("shortcuts"); },
    insertLink: () => { actions.run("link"); },
    canInsertLink,
    zoomIn: () => { actions.run("zoomIn"); },
    zoomOut: () => { actions.run("zoomOut"); },
    zoomReset: () => { actions.run("zoomReset"); },
    exportPdf: () => { actions.run("exportPdf"); },
    exportHtml: () => { actions.run("exportHtml"); },
    canExport,
    insertMath: () => { actions.run("math"); },
    canInsertMath,
    themes: themeController.themes,
    theme: theme.id,
    setTheme: themeController.setTheme,
  }), [actions, themeController, theme.id, preferences.typewriterMode, canUndo, canRedo, canFormat, canExport, canInsertMath, canInsertLink, insertAlert, insertFrontmatter, pasteAsPlainText]);

  const handleEditRole = useCallback((role: NativeEditRole) => {
    desktop.editCommand(role);
  }, []);

  const handleRequestClose = useCallback(() => {
    desktop.requestClose();
  }, []);

  useEffect(() => {
    desktop.installMenu(desktopMenuActions);
  }, [desktopMenuActions]);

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
    if (!documentSnapshot.path || !desktop.isNative) return null;
    const directory = desktop.parentDirectory(documentSnapshot.path);
    if (!directory) return null;
    return { name: parentFolderName(documentSnapshot.path) ?? directory, path: directory };
  }, [documentSnapshot.path]);

  const appStyle: CSSProperties = {
    "--app-zoom": zoom,
    "--app-editor-width": EDITOR_WIDTH_VALUES[preferences.width],
    "--app-sidebar-width": `${sidebarWidth}px`,
    ...(preferences.font !== "theme" ? { "--app-pref-font-family": EDITOR_FONT_VALUES[preferences.font] } : {}),
    ...(preferences.lineHeight !== "comfortable" ? { "--app-pref-line-height": EDITOR_LINE_HEIGHT_VALUES[preferences.lineHeight] } : {}),
  } as CSSProperties;

  const insertLink = () => {
    const current = editorRef.current;
    if (!current || sourceModeRef.current) return;
    if (current.state.isActive.mark("link")) {
      current.ui?.editLink();
      return;
    }
    const { from, to, empty } = current.view.state.selection;
    const text = empty ? "" : current.view.state.doc.textBetween(from, to, " ", " ");
    controller.history.breakGroup();
    setLinkRequest({ needsText: empty || !text.trim(), text });
  };

  const applyLink = (url: string, text: string) => {
    const current = editorRef.current;
    const request = linkRequest;
    setLinkRequest(null);
    if (!current || !request || sourceModeRef.current) return;
    if (!request.needsText) {
      current.commands.setLink(url);
      return;
    }
    const { state } = current.view;
    const mark = state.schema.marks.link?.create({ href: url });
    current.view.dispatch(state.tr.replaceSelectionWith(state.schema.text(text, mark ? [mark] : []), false).scrollIntoView());
    current.focus();
  };

  const insertImage = async () => {
    const snapshot = controller.snapshot;
    try {
      const file = await desktop.chooseImage();
      if (!file || snapshot.id !== controller.snapshot.id || sourceModeRef.current) return;
      editorRef.current?.assets.upload([file]);
    } catch (cause) {
      showError(cause, "The image could not be inserted.");
    }
  };

  const scrollToHeading = (item: DocumentOutlineItem, index: number) => {
    if (sourceMode) {
      sourceEditorRef.current?.revealOffset(item.offset);
      return;
    }
    if (!editor) return;
    const position = editor.extensions.get(tocExtension).state.getSnapshot().headings[index]?.position ?? item.position;
    if (position === undefined) return;
    pinnedHeadingRef.current = item.id;
    setActiveHeadingId(item.id);
    editor.focus({ anchor: position + 1 });
    const heading = editor.view.nodeDOM(position);
    if (heading instanceof HTMLElement) heading.scrollIntoView({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center",
    });
  };

  return (
    <div
      ref={appRootRef}
      className="markora-app mdw-ui"
      data-desktop-chrome={desktop.isNative ? (desktop.isMac ? "mac" : desktop.isWindows ? "overlay" : "linux") : undefined}
      data-theme={theme.id}
      data-focus-mode={focusMode || undefined}
      data-focus-dim={preferences.focusDim || undefined}
      data-typewriter={preferences.typewriterMode || undefined}
      data-sidebar-resizing={sidebarResizing || undefined}
      inert={!startupReady}
      style={appStyle}
    >
      <header className="app-titlebar" ref={titlebarRef}>
        <div className="app-titlebar-leading">
          <button
            aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            className="app-sidebar-toggle"
            onClick={() => setSidebarOpen((open) => !open)}
            title={`Toggle sidebar (${desktop.isMac ? "⌘⇧\\" : "Ctrl+Shift+\\"})`}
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
        <h1 className="app-document-title" title={documentSnapshot.path ?? "Unsaved document"}>
          {folderName && <><span className="app-document-folder">{folderName}</span><span className="app-document-separator" aria-hidden="true">/</span></>}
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
            data-swatch={theme.id}
            title={theme.description}
            value={theme.id}
            onPointerDown={() => { themePickerPointerRef.current = true; }}
            onKeyDown={() => { themePickerPointerRef.current = false; }}
            onBlur={() => { themePickerPointerRef.current = false; }}
            onChange={event => {
              themeController.setTheme(event.target.value);
              if (themePickerPointerRef.current) {
                themePickerPointerRef.current = false;
                event.currentTarget.blur();
              }
            }}
          >
            {themeController.themes.map(option => (
              <option key={option.id} value={option.id}>
                <span className="app-theme-swatch" data-swatch={option.id} aria-hidden="true" />
                <span>{option.label}</span>
              </option>
            ))}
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
              currentPath={documentSnapshot.path}
              currentFolderHint={currentFolderHint}
              isNative={desktop.isNative}
              revealRequest={treeReveal}
              actions={workspaceActions}
              onOpenFolder={() => { void openFolder(); }}
              onOpenFolderPath={path => { void openFolderPath(path); }}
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
            <nav className="app-outline" aria-label="Document outline" aria-busy={sourceMode && analysis.stale}>
              {outline.length ? outline.map((item, index) => (
                <button
                  className="app-outline-item"
                  data-active={item.id === activeHeadingId || undefined}
                  data-level={item.level}
                  disabled={sourceMode && analysis.stale}
                  key={item.id}
                  onClick={() => scrollToHeading(item, index)}
                  style={{ "--outline-depth": Math.min(item.level - 1, 4) } as CSSProperties}
                  title={item.text}
                  type="button"
                >
                  {item.text || <span className="app-outline-untitled">Untitled section</span>}
                </button>
              )) : (
                <div className="app-sidebar-empty">
                  <span className="app-sidebar-empty-icon"><Icon icon={ListTree} size={20} /></span>
                  <strong>No headings yet</strong>
                  <span>Start a line with <code>#</code> to add a section to the outline.</span>
                </div>
              )}
            </nav>
          ) : (
            <div className="app-recents">
              {recents.length ? <>
                {recents.map((item) => (
                  <div className="app-recent-row" data-current={item.path === documentSnapshot.path || undefined} key={item.path}>
                    <button className="app-recent-document" onClick={() => requestOpenPath(item.path)} type="button" title={item.path}>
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
                      onClick={() => setRecents(current => current.filter(entry => entry.path !== item.path))}
                      title="Remove from list"
                      type="button"
                    >
                      <Icon icon={X} size={15} />
                    </button>
                    </span>
                  </div>
                ))}
                <button className="app-recents-clear" onClick={() => setRecents([])} type="button">Clear recent documents</button>
              </> : (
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
            onKeyDown={event => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                const step = event.shiftKey ? 40 : 10;
                setSidebarWidth(width => clampSidebarWidth(width + (event.key === "ArrowLeft" ? -step : step)));
              }
            }}
            onPointerDown={startSidebarResize}
            role="separator"
            tabIndex={0}
            title="Drag to resize · double-click to reset"
          />
        )}

        <main className="app-main">
          <EditorTabs
            tabs={tabViews}
            onActivate={id => { activateTab(id); }}
            onClose={requestCloseTab}
            onNew={() => { actions.run("new"); }}
            onReorder={reorderTab}
            onContextMenu={(id, x, y) => { void showTabMenu(id, x, y); }}
          />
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
                if (level) editor?.commands.setHeading(level as MarkdownEditorHeadingLevel);
                else editor?.commands.setParagraph();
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
              <ToolbarButton active={!sourceMode && active.bold} disabled={sourceMode} icon={Bold} label="Bold" onClick={() => editor?.commands.toggleMark("strong")} shortcut="Ctrl+B" />
              <ToolbarButton active={!sourceMode && active.italic} disabled={sourceMode} icon={Italic} label="Italic" onClick={() => editor?.commands.toggleMark("em")} shortcut="Ctrl+I" />
              <ToolbarButton active={!sourceMode && active.strike} disabled={sourceMode} icon={Strikethrough} label="Strikethrough" onClick={() => editor?.commands.toggleMark("strike")} shortcut="Ctrl+Shift+X" />
              <ToolbarButton active={!sourceMode && active.code} disabled={sourceMode} icon={Code2} label="Inline code" onClick={() => editor?.commands.toggleMark("code")} shortcut="Ctrl+E" />
            </div>
            <span className="app-toolbar-divider" />
            <div className="app-toolbar-group">
              <ToolbarButton disabled={sourceMode || exporting} icon={Sigma} label="Insert math" onClick={() => { actions.run("math"); }} shortcut={desktop.isMac ? "⌘Shift+M" : "Ctrl+Shift+M"} />
              <ToolbarButton active={!sourceMode && !!editor?.state.isActive.mark("link")} disabled={sourceMode} icon={Link2} label="Add or edit link" onClick={() => { actions.run("link"); }} shortcut="Ctrl+K" />
              <ToolbarButton disabled={sourceMode} icon={ImagePlus} label="Insert image" onClick={() => void insertImage()} />
              <ToolbarButton disabled={sourceMode} icon={Table2} label="Insert table" onClick={() => { actions.run("table"); }} shortcut="Ctrl+T" />
            </div>
            <span className="app-toolbar-divider" />
            <div className="app-toolbar-group app-source-tools">
              <ToolbarButton icon={Search} label="Find and replace" onClick={() => { actions.run("search"); }} shortcut="Ctrl+F" />
              <ToolbarButton
                active={sourceMode}
                icon={FileCode}
                label={sourceMode ? "Return to rich text" : "Edit Markdown source"}
                onClick={toggleSourceMode}
                shortcut={sourceShortcut}
              />
            </div>
          </div>

          {searchOpen && <FindBar options={searchOptions} onOptions={options => { setSearchOptions(options); setSearchIndex(-1); }}
            replacement={replacement} onReplacement={setReplacement} results={searchResults} index={searchIndex}
            focusRequest={searchFocusRequest} onNext={nextMatch} onReplace={replaceMatches} onClose={closeSearch} />}

          {externalChange && (
            <div className="app-external-banner" role="status">
              <span className="app-external-banner-copy">
                <Icon icon={RefreshCw} size={15} />
                {externalChange === "deleted"
                  ? "This file was moved or removed on disk."
                  : dirty
                    ? "This file changed outside Markora. Reloading will replace your unsaved edits."
                    : "This file changed outside Markora."}
              </span>
              <div className="app-external-banner-actions">
                {externalChange === "modified" ? (
                  <button className="app-external-button app-external-button-primary" onClick={() => { void reloadFromDisk(); }} type="button">
                    Reload from disk
                  </button>
                ) : (
                  <button className="app-external-button app-external-button-primary" onClick={() => { void saveAfterExternalDelete(); }} type="button">
                    Save again
                  </button>
                )}
                <button className="app-external-button" onClick={() => setExternalChange(null)} type="button">
                  Keep current
                </button>
              </div>
            </div>
          )}

          <div className="app-document-viewport" ref={viewportRef} inert={savingCopy} data-source-mode={sourceMode || undefined}>
            <div className="app-editor" hidden={sourceMode} ref={editorHostRef} />
            {sourceMode && (
              <div className="app-source-shell">
                <Suspense fallback={<div className="app-source-loading">Opening source editor…</div>}>
                  <SourceEditor
                    key={documentRevision}
                    markdown={documentSnapshot.markdown}
                    savedView={sourceSession.savedView}
                    onChange={updateLiveMarkdown}
                    onHistoryChange={() => {
                      const sig = `${controller.history.canUndo ? 1 : 0}:${controller.history.canRedo ? 1 : 0}`;
                      if (sig !== lastSourceHistoryRef.current) {
                        lastSourceHistoryRef.current = sig;
                        setSourceEditorVersion((version) => version + 1);
                      }
                    }}
                    ref={sourceEditorRef}
                  />
                </Suspense>
              </div>
            )}
          </div>

          <footer className="app-statusbar">
            <div className="app-status-leading">
              <button
                className="app-file-location"
                data-state={dirty ? "edited" : documentSnapshot.path ? "saved" : "ready"}
                disabled={!documentSnapshot.path || !desktop.isNative}
                onClick={() => documentSnapshot.path && desktop.revealFile(documentSnapshot.path)}
                title={documentSnapshot.path ? `${documentSnapshot.path}${desktop.isNative ? "\nClick to show in folder" : ""}` : "Save the document to choose a location"}
                type="button"
              >
                {saving ? "Saving…" : dirty ? "Edited" : documentSnapshot.path ? "Saved" : "Ready"}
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
              <button aria-label="Keyboard shortcuts" className="app-status-button app-status-icon" onClick={() => { actions.run("shortcuts"); }}
                title={`Keyboard shortcuts (${desktop.isMac ? "⌘?" : "Ctrl+?"})`} type="button">
                <Icon icon={Keyboard} size={14} />
              </button>
            </div>
          </footer>
        </main>
      </div>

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
        <Dialog title={pendingAction.title} message={pendingAction.message}
          onCancel={() => setPendingAction(null)} busy={saving} error={error ?? undefined}>
          <button className="markora-dialog-button" disabled={saving} onClick={() => setPendingAction(null)} type="button">Cancel</button>
          <button className="markora-dialog-button markora-dialog-button-danger" disabled={saving} onClick={() => {
            const action = pendingAction.action;
            setPendingAction(null);
            void action();
          }} type="button">Don’t save</button>
          <button autoFocus className="markora-dialog-button markora-dialog-button-primary" disabled={saving} onClick={async () => {
            const action = pendingAction.action;
            if (await saveDocument(false)) {
              setPendingAction(null);
              await action();
            }
          }} type="button">{saving ? "Saving…" : "Save"}</button>
        </Dialog>
      )}

      {sourceEdit && <SourceDialog request={sourceEdit} themeId={theme.id} onClose={() => setSourceEdit(null)} onSaved={() => {
        editorRef.current?.flushChange(); controller.history.breakGroup();
      }} />}
      {!desktop.isNative && sourceConversionWarning && (
        <Dialog title="Review source conversion" message={`${sourceConversionWarning} Editing Markdown source may flatten this structure. You can undo the change to recover the rich document.`}
          onCancel={() => sourceSession.dismissWarning()}>
          <button autoFocus className="markora-dialog-button" type="button" onClick={() => sourceSession.dismissWarning()}>Keep rich text</button>
          <button className="markora-dialog-button markora-dialog-button-primary" type="button" onClick={() => {
            sourceSession.dismissWarning();
            toggleSourceMode(true);
          }}>Continue to source</button>
        </Dialog>
      )}

      {tableSaveWarning && (
        <Dialog title="Review table conversion" message={tableSaveWarning.message}
          onCancel={() => setTableSaveWarning(null)} busy={saving} error={error ?? undefined}>
          <button autoFocus className="markora-dialog-button" disabled={saving} onClick={() => setTableSaveWarning(null)} type="button">Keep editing</button>
          <button className="markora-dialog-button markora-dialog-button-primary" disabled={saving} onClick={async () => {
            if (await saveDocument(tableSaveWarning.saveAs, true)) {
              setTableSaveWarning(null);
              if (pendingAction) { const action = pendingAction.action; setPendingAction(null); await action(); }
            }
          }} type="button">Save Markdown</button>
        </Dialog>
      )}

      {recoveryCandidate && (
        <Dialog title="Recover your document?" message={recoveryDetail(recoveryCandidate)}
          onCancel={() => {}}>
          <button className="markora-dialog-button" type="button" onClick={() => {
            recoveryReadyRef.current = true;
            setRecoveryCandidate(null);
            recoveryRef.current!.schedule(buildRecoveryRecord());
            const startupPath = desktop.getStartupPath();
            if (startupPath) void openPath(startupPath);
          }}>Discard recovery</button>
          <button autoFocus className="markora-dialog-button markora-dialog-button-primary" type="button" onClick={() => {
            restoreRecovered(recoveryCandidate);
            recoveryReadyRef.current = true;
            setRecoveryCandidate(null);
          }}>Restore</button>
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
          isNative={desktop.isNative}
          themeId={theme.id}
          initialTab={preferencesTab}
          focusToken={preferencesFocusToken}
          onChange={setPreferences}
          onTestUploader={command => desktop.testImageUploader(command)}
          onClose={() => setPreferencesOpen(false)}
        />
      )}
      {quickOpenOpen && (
        <QuickOpenDialog
          items={quickOpenItems}
          currentPath={documentSnapshot.path}
          hasFolder={Boolean(workspaceTree)}
          onSelect={path => { void openPath(path); }}
          onOpenFolder={() => { void openFolder(); }}
          onClose={() => setQuickOpenOpen(false)}
        />
      )}
      {linkRequest && <LinkDialog request={linkRequest} onCancel={() => setLinkRequest(null)} onSubmit={applyLink} />}

      {errorBanner && (
        <div className="app-toast" role="alert">
          <span className="app-toast-icon"><Icon icon={CircleAlert} size={17} /></span>
          <span className="app-toast-copy"><strong>Something went wrong</strong><span>{errorBanner.message}</span></span>
          {errorBanner.action && (
            <button className="app-toast-action" onClick={errorBanner.action.run} type="button">
              {errorBanner.action.label}
            </button>
          )}
          <button aria-label="Dismiss" className="app-toast-dismiss" onClick={() => setError(null)} type="button"><Icon icon={X} size={16} /></button>
        </div>
      )}
    </div>
  );
}
