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
import SunMoon from "@lucide/icons/icons/sun-moon";
import Table2 from "@lucide/icons/icons/table-2";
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
import { DocumentController } from "./DocumentController";
import { DocumentConflictError } from "./persistence";
import { createMathContextMenuProvider } from "@markora/react-ui/mathContextMenu";
import { createDiagramContextMenuProvider } from "@markora/react-ui/diagramContextMenu";
import { createDefaultUi } from "markora-ui";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { MarkdownThemeController } from "markora/themes";
import { desktop } from "./desktop";
import { useDocumentExport } from "./useDocumentExport";
import { type DocumentSnapshot } from "./documentSession";
import { Dialog } from "./Dialog";
import { LinkDialog, type LinkRequest } from "./LinkDialog";
import { PreferencesDialog } from "./PreferencesDialog";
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

type SidebarTab = "files" | "outline" | "recent";
type PendingAction = Readonly<{
  action: () => void | Promise<void>;
  message: string;
  title: string;
}>;

const RECENTS_KEY = "markora-app.recent-documents";
const WORKSPACE_FOLDER_KEY = "markora-app.workspace-folder";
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
  const editorRef = useRef<MarkdownEditor | null>(null);
  const sourceEditorRef = useRef<SourceEditorHandle | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [searchExtension] = useState(() => createSearchExtension());
  const [tocExtension] = useState(() => createTocExtension());
  const typewriterRef = useRef(false);
  const [documentBridge] = useState(() => createDocumentBridge(() => {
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
  const [recoveryCandidate, setRecoveryCandidate] = useState<DocumentSnapshot | null>(null);
  const closeRequestedRef = useRef(false);
  const [recents, setRecents] = useState<readonly RecentDocument[]>(readStoredRecents);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("outline");
  const [editorVersion, setEditorVersion] = useState(0);
  const [sourceEditorVersion, setSourceEditorVersion] = useState(0);
  const [documentRevision, setDocumentRevision] = useState(0);
  const [dropFileName, setDropFileName] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tableSaveWarning, setTableSaveWarning] = useState<{ saveAs: boolean; message: string } | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [linkRequest, setLinkRequest] = useState<LinkRequest | null>(null);
  const [zoom, setZoom] = useState(readStoredZoom);
  const [preferences, setPreferences] = useState<AppPreferences>(readStoredPreferences);
  const [workspaceTree, setWorkspaceTree] = useState<WorkspaceTree | null>(null);
  const browserFileReaderRef = useRef<((path: string) => Promise<string>) | null>(null);
  const [externalChange, setExternalChange] = useState<"modified" | "deleted" | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const statusNoticeTimerRef = useRef<number | undefined>(undefined);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const spellcheckRef = useRef(preferences.spellcheck);
  spellcheckRef.current = preferences.spellcheck;
  typewriterRef.current = preferences.typewriterMode;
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
    closeSearch, nextMatch, replaceMatches } = useDocumentSearch({
      controller, editorRef, sourceEditorRef, sourceMode, sourceModeRef,
      searchExtension, markdown: documentSnapshot.markdown, documentRevision, savingCopy,
    });

  const dirty = documentSnapshot.markdown !== documentSnapshot.savedMarkdown;
  const documentName = documentNameFromPath(documentSnapshot.path);
  const analysis = useDocumentAnalysis(documentSnapshot.markdown, sourceMode && sidebarOpen && sidebarTab === "outline");
  const outline: readonly DocumentOutlineItem[] = sourceMode ? analysis.outline
    : editorRef.current?.extensions.get(tocExtension).state.getSnapshot().headings.map(heading => ({
      id: `heading-${heading.position}`, level: heading.level, text: heading.label, position: heading.position, offset: 0,
    })) ?? [];
  const { words: wordCount, characters: characterCount } = analysis;
  useEffect(() => { if (analysis.error) setError(analysis.error); }, [analysis.error]);

  // Highlight the outline entry for the section currently at the top of the page.
  const outlineKey = sourceMode ? "" : outline.map(item => item.id).join("|");
  const outlineRef = useRef(outline);
  outlineRef.current = outline;
  // A heading chosen in the outline stays highlighted until the reader scrolls themselves.
  const pinnedHeadingRef = useRef<string | null>(null);
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !outlineKey) { setActiveHeadingId(null); return; }
    let frame = 0;
    const update = () => {
      frame = 0;
      const current = editorRef.current;
      if (!current || current.isDestroyed) return;
      const viewportBox = viewport.getBoundingClientRect();
      const pinned = pinnedHeadingRef.current && outlineRef.current.find(item => item.id === pinnedHeadingRef.current);
      if (pinned && pinned.position !== undefined) {
        const dom = current.view.nodeDOM(pinned.position);
        const box = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
        if (box && box.bottom > viewportBox.top && box.top < viewportBox.bottom) { setActiveHeadingId(pinned.id); return; }
      }
      pinnedHeadingRef.current = null;
      const threshold = viewportBox.top + Math.min(80, viewport.clientHeight / 4);
      let active: string | null = null;
      for (const item of outlineRef.current) {
        if (item.position === undefined) continue;
        const dom = current.view.nodeDOM(item.position);
        if (!(dom instanceof HTMLElement)) continue;
        if (dom.getBoundingClientRect().top <= threshold) active = item.id;
        else break;
      }
      if (!active && viewport.scrollTop < 8) active = outlineRef.current[0]?.id ?? null;
      setActiveHeadingId(active);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const release = () => { pinnedHeadingRef.current = null; schedule(); };
    schedule();
    viewport.addEventListener("scroll", schedule, { passive: true });
    viewport.addEventListener("wheel", release, { passive: true });
    viewport.addEventListener("touchmove", release, { passive: true });
    viewport.addEventListener("keydown", release);
    window.addEventListener("resize", schedule);
    return () => {
      viewport.removeEventListener("scroll", schedule);
      viewport.removeEventListener("wheel", release);
      viewport.removeEventListener("touchmove", release);
      viewport.removeEventListener("keydown", release);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, [outlineKey]);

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
    desktop.setWindowTitle(`${dirty ? "• " : ""}${documentName} — Markora`);
  }, [dirty, documentName, documentSnapshot.markdown, documentSnapshot.path]);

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
        images: { allowedProtocols: ["http:", "https:", "data:", "file:"] },
        links: { allowedProtocols: ["http:", "https:", "mailto:", "tel:", "file:"] },
        resolveUrl: ({ url }) => desktop.resolveResource(resourcePathRef.current, url),
        openUrl: ({ url }) => desktop.openExternal(url),
        assets: {
          allowedMimeTypes: ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"],
          upload: async ({ file, reportProgress, signal }) => {
            reportProgress(0.2);
            const snapshot = controller.snapshot;
            const image = { file, path: (file as File & { path?: string }).path ?? null };
            let storedUrl = await desktop.storeImage(image, snapshot.path);
            if (signal.aborted || snapshot.id !== controller.snapshot.id) throw new DOMException("Upload cancelled", "AbortError");
            if (snapshot.path !== controller.path) storedUrl = await desktop.storeImage(image, controller.path);
            if (signal.aborted || snapshot.id !== controller.snapshot.id || sourceModeRef.current) throw new DOMException("Upload cancelled", "AbortError");
            reportProgress(1);
            return { kind: "image", url: storedUrl, alt: file.name.replace(/\.[^.]+$/u, "") };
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
      if (event.upload.error) setError(event.upload.error.message);
    });
    const breakInputHistory = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches("textarea, input")) controller.history.breakGroup();
    };
    editor.view.dom.addEventListener("focusin", breakInputHistory);
    editor.view.dom.addEventListener("focusout", breakInputHistory);
    const untrackHistory = editor.subscribe("update", event => {
      if (applyingHistoryRef.current || event.origin === "reset" || sourceModeRef.current) return;
      const { doc, selection } = editor.view.state;
      controller.history.record({ source: doc, mode: "rich", richSelection: selection.getBookmark() },
        event.origin === "user" ? "rich" : null);
    });
    const unsubscribe = editor.subscribe("state", () => setEditorVersion((version) => version + 1));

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
    if (recoveryReadyRef.current) recoveryRef.current!.schedule(documentSnapshot);
  }, [documentSnapshot, startupReady]);

  const replaceDocument = useCallback((path: string | null, markdown: string) => {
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
    controller.replace(path, markdown);
    setDocumentRevision((revision) => revision + 1);
    if (path && desktop.isNative) rememberPath(path);
    window.requestAnimationFrame(() => {
      if (sourceModeRef.current) sourceEditorRef.current?.focus();
      else editorRef.current?.focus("start");
    });
  }, [rememberPath]);

  const finishRichInput = () => sourceModeRef.current
    || (editorRef.current?.extensions.get(mathExtension).commands.finishEditing() ?? true);

  const saveDocument = useCallback(async (saveAs = false, acceptTableLoss = false) => {
    if (controller.getSnapshot().saving || !finishRichInput()) return false;
    const editor = editorRef.current;
    const issues = !sourceModeRef.current ? editor?.state.tableIssues() ?? [] : [];
    if (issues.length && !acceptTableLoss) {
      setTableSaveWarning({ saveAs, message: [...new Set(issues.map(issue => issue.message))].join(" ") });
      return false;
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
    if (document.querySelector("dialog[open]") || !finishRichInput()) return;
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
    setPendingAction({ action: run, title, message });
  }, [showError]);

  const acceptOpenedDocument = useCallback((path: string | null, content: string) => {
    guardUnsaved(() => replaceDocument(path, content), "Save your changes?",
      "Your changes will be lost if you open another document.");
  }, [guardUnsaved, replaceDocument]);

  const openPath = useCallback(async (path: string) => {
    await controller.open(async () => {
      if (!desktop.isNative && browserFileReaderRef.current) {
        return await browserFileReaderRef.current(path);
      }
      return await desktop.readDocument(path);
    },
      content => acceptOpenedDocument(path, content),
      cause => showError(cause, `Could not open ${documentNameFromPath(path)}.`));
  }, [controller, acceptOpenedDocument, showError]);

  const requestOpenPath = openPath;

  const openFolderPath = useCallback(async (folderPath: string, switchTab = true) => {
    try {
      const tree = await desktop.listFolder(folderPath);
      if (!tree) return;
      browserFileReaderRef.current = null;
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

  const createWorkspaceFile = useCallback(async (rawName: string) => {
    if (!workspaceTree || !desktop.isNative) return false;
    try {
      const createdPath = await desktop.createFileInFolder(workspaceTree.rootPath, rawName);
      const refreshed = await desktop.listFolder(workspaceTree.rootPath);
      if (refreshed) setWorkspaceTree(refreshed);
      await openPath(createdPath);
      return true;
    } catch (cause) {
      showError(cause, "Could not create that file.");
      return false;
    }
  }, [workspaceTree, openPath, showError]);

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
    guardUnsaved(
      () => replaceDocument(null, ""),
      "Save your changes?",
      "Your changes will be lost if you create a new document.",
    );
  }, [guardUnsaved, replaceDocument]);

  useEffect(() => {
    return desktop.installCloseHandler(() => {
      if (closeRequestedRef.current) return;
      guardUnsaved(() => {
        closeRequestedRef.current = true;
        const snapshot = controller.snapshot;
        recoveryRef.current!.schedule({ ...snapshot, savedMarkdown: snapshot.markdown });
        void recoveryRef.current!.flush().then(() => {
          if (!sourceModeRef.current) editorRef.current?.flushChange();
          const current = controller.snapshot;
          if (current.id !== snapshot.id || current.revision !== snapshot.revision) {
            closeRequestedRef.current = false;
            recoveryRef.current!.schedule(current);
            return;
          }
          desktop.forceClose();
        }).catch(cause => {
          closeRequestedRef.current = false;
          showError(cause, "Recovery could not be saved before closing.");
        });
      }, "Save before closing?", "Your unsaved changes will be lost when Markora closes.");
    });
  }, [guardUnsaved, showError]);

  useEffect(() => {
    let cancelled = false;
    void desktop.readRecovery().then(recovery => {
      if (cancelled) return;
      setStartupReady(true);
      if (recovery) {
        setRecoveryCandidate(recovery);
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
    const title = documentName.replace(/\.[^.]+$/u, "");
    handle.commands.insert(`---\ntitle: ${title}\n---`);
  }, [frontmatterExtension, documentName]);

  const insertAlert = useCallback((kind: AlertKind) => {
    const current = editorRef.current;
    if (!current || sourceModeRef.current) return;
    current.extensions.get(alertsExtension).commands.toggle(kind);
  }, [alertsExtension]);

  const hasOpenDialog = Boolean(pendingAction || recoveryCandidate || sourceEdit
    || sourceConversionWarning || tableSaveWarning || shortcutsOpen || preferencesOpen || quickOpenOpen || linkRequest);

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
    desktop.installMenu({
      newDocument: () => { actions.run("new"); },
      openDocument: () => { actions.run("open"); },
      openFolder: () => { actions.run("openFolder"); },
      quickOpen: () => { actions.run("quickOpen"); },
      saveDocument: () => { actions.run("save"); },
      saveDocumentAs: () => { actions.run("saveAs"); },
      undo: () => { actions.run("undo"); },
      canUndo: actions.can("undo"),
      redo: () => { actions.run("redo"); },
      canRedo: actions.can("redo"),
      find: () => { actions.run("search"); },
      copyMarkdown: () => { actions.run("copyMarkdown"); },
      pastePlainText: () => { void pasteAsPlainText(); },
      canFormat: actions.can("paragraph"),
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
      canInsertLink: actions.can("link"),
      zoomIn: () => { actions.run("zoomIn"); },
      zoomOut: () => { actions.run("zoomOut"); },
      zoomReset: () => { actions.run("zoomReset"); },
      exportPdf: () => { actions.run("exportPdf"); },
      exportHtml: () => { actions.run("exportHtml"); },
      canExport: actions.can("exportPdf"),
      insertMath: () => { actions.run("math"); },
      canInsertMath: actions.can("math"),
      themes: themeController.themes,
      theme: theme.id,
      setTheme: themeController.setTheme,
    });
  }, [actions, themeController, theme.id, exporting, startupReady, sourceMode, hasOpenDialog, preferences.typewriterMode, editorVersion, sourceEditorVersion, insertAlert, insertFrontmatter, pasteAsPlainText]);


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
    preferences: { enabled: canInteract, run: () => setPreferencesOpen(true) },
    shortcuts: { enabled: canInteract, run: () => setShortcutsOpen(true) },
    zoomIn: { enabled: () => !hasOpenDialog, run: () => setZoom(current => stepZoom(current, 1)) },
    zoomOut: { enabled: () => !hasOpenDialog, run: () => setZoom(current => stepZoom(current, -1)) },
    zoomReset: { enabled: () => !hasOpenDialog, run: () => setZoom(1) },
  };
  const canUndo = actions.can("undo");
  const canRedo = actions.can("redo");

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
      const image = await desktop.chooseImage();
      if (!image || snapshot.id !== controller.snapshot.id) return;
      let url = await desktop.storeImage(image, snapshot.path);
      if (snapshot.id !== controller.snapshot.id) return;
      if (snapshot.path !== controller.path) url = await desktop.storeImage(image, controller.path);
      if (snapshot.id !== controller.snapshot.id || sourceModeRef.current) return;
      editorRef.current?.commands.insertImage({
        src: url,
        alt: image.file.name.replace(/\.[^.]+$/u, ""),
      });
    } catch (cause) {
      showError(cause, "The image could not be inserted.");
    }
  };

  const scrollToHeading = (item: DocumentOutlineItem) => {
    if (sourceMode) {
      sourceEditorRef.current?.revealOffset(item.offset);
      return;
    }
    if (item.position === undefined || !editor) return;
    pinnedHeadingRef.current = item.id;
    setActiveHeadingId(item.id);
    editor.focus({ anchor: item.position + 1 });
    const heading = editor.view.nodeDOM(item.position);
    if (heading instanceof HTMLElement) heading.scrollIntoView({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center",
    });
  };

  return (
    <div
      className="markora-app mdw-ui"
      data-theme={theme.id}
      data-focus-mode={focusMode || undefined}
      data-focus-dim={preferences.focusDim || undefined}
      data-typewriter={preferences.typewriterMode || undefined}
      inert={!startupReady}
      style={appStyle}
    >
      <header className="app-titlebar">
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
          <label className="app-theme-picker" title={theme.description}>
            <Icon icon={SunMoon} size={16} />
            <span className="app-visually-hidden">Theme</span>
            <select aria-label="Theme" value={theme.id} onChange={event => themeController.setTheme(event.target.value)}>
              {themeController.themes.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </label>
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
          </div>

          {sidebarTab === "files" ? (
            <WorkspaceTreeView
              tree={workspaceTree}
              currentPath={documentSnapshot.path}
              currentFolderHint={currentFolderHint}
              isNative={desktop.isNative}
              onOpenFile={path => { void openPath(path); }}
              onOpenFolder={() => { void openFolder(); }}
              onOpenFolderPath={path => { void openFolderPath(path); }}
              onRefresh={() => { void refreshWorkspaceFolder(); }}
              onCreateFile={createWorkspaceFile}
            />
          ) : sidebarTab === "outline" ? (
            <nav className="app-outline" aria-label="Document outline" aria-busy={sourceMode && analysis.stale}>
              {outline.length ? outline.map((item) => (
                <button
                  className="app-outline-item"
                  data-active={item.id === activeHeadingId || undefined}
                  data-level={item.level}
                  disabled={sourceMode && analysis.stale}
                  key={item.id}
                  onClick={() => scrollToHeading(item)}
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

        <main className="app-main">
          <div className="app-toolbar" role="toolbar" aria-label="Document tools">
            <div className="app-toolbar-group app-file-tools">
              <ToolbarButton icon={FilePlus2} label="New document" onClick={() => { actions.run("new"); }} shortcut="Ctrl+N" />
              <ToolbarButton icon={FolderOpen} label="Open document" onClick={() => { actions.run("open"); }} shortcut="Ctrl+O" />
              <ToolbarButton disabled={saving} icon={saving ? Check : Save} label="Save document" onClick={() => { actions.run("save"); }} shortcut="Ctrl+S" />
              <ToolbarButton disabled={exporting} icon={Download} label="Export HTML" onClick={() => { actions.run("exportHtml"); }} />
              <ToolbarButton disabled={exporting} icon={Printer} label={desktop.isNative ? "Export PDF" : "Print / Save as PDF"} onClick={() => { actions.run("exportPdf"); }} />
            </div>
            <span className="app-toolbar-divider" />
            <div className="app-toolbar-group">
              <ToolbarButton disabled={!canUndo} icon={Undo2} label="Undo" onClick={() => { actions.run("undo"); }} shortcut="Ctrl+Z" />
              <ToolbarButton disabled={!canRedo} icon={Redo2} label="Redo" onClick={() => { actions.run("redo"); }} shortcut="Ctrl+Shift+Z" />
            </div>
            <span className="app-toolbar-divider" />
            <select
              aria-label="Text style"
              className="app-block-select"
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
                    onHistoryChange={() => setSourceEditorVersion((version) => version + 1)}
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

      {sourceEdit && <SourceDialog request={sourceEdit} onClose={() => setSourceEdit(null)} onSaved={() => {
        editorRef.current?.flushChange(); controller.history.breakGroup();
      }} />}
      {sourceConversionWarning && (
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
        <Dialog title="Recover your document?" message={`Unsaved changes to ${documentNameFromPath(recoveryCandidate.path)} were recovered from the previous session.`}
          onCancel={() => {}}>
          <button className="markora-dialog-button" type="button" onClick={() => {
            recoveryReadyRef.current = true;
            setRecoveryCandidate(null);
            recoveryRef.current!.schedule(controller.snapshot);
            const startupPath = desktop.getStartupPath();
            if (startupPath) void openPath(startupPath);
          }}>Discard recovery</button>
          <button autoFocus className="markora-dialog-button markora-dialog-button-primary" type="button" onClick={() => {
            const recovered = recoveryCandidate;
            replaceDocument(recovered.path, recovered.savedMarkdown);
            if (recovered.path) desktop.restoreDiskBaseline(recovered.path, recovered.savedMarkdown);
            sourceSession.restoreSource(recovered.markdown, recovered.savedMarkdown);
            recoveryReadyRef.current = true;
            setRecoveryCandidate(null);
          }}>Restore</button>
        </Dialog>
      )}

      {shortcutsOpen && <ShortcutsDialog isMac={desktop.isMac} onClose={() => setShortcutsOpen(false)} />}
      {preferencesOpen && (
        <PreferencesDialog
          preferences={preferences}
          isNative={desktop.isNative}
          onChange={setPreferences}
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

      {error && (
        <div className="app-toast" role="alert">
          <span className="app-toast-icon"><Icon icon={CircleAlert} size={17} /></span>
          <span className="app-toast-copy"><strong>Something went wrong</strong><span>{error}</span></span>
          <button aria-label="Dismiss" onClick={() => setError(null)} type="button"><Icon icon={X} size={16} /></button>
        </div>
      )}
    </div>
  );
}
