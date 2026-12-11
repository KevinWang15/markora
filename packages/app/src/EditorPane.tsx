import RefreshCw from "@lucide/icons/icons/refresh-cw";
import { createEditor, type MarkdownEditor, type MarkdownEditorHeadingLevel } from "markora";
import type { EditorState } from "markora/extension-api";
import { createAlertsExtension, type AlertKind } from "markora-extension-alerts";
import { createDiagramsExtension } from "markora-extension-diagrams";
import { createFootnotesExtension } from "markora-extension-footnotes";
import { createFrontmatterExtension } from "markora-extension-frontmatter";
import { createHtmlExtension } from "markora-extension-html";
import { createMathExtension } from "markora-extension-math";
import { createTocExtension } from "markora-extension-toc";
import type { MarkoraRenderers } from "markora-renderers";
import { createDefaultUi, type ContextMenuItem } from "markora-ui";
import { createDiagramContextMenuProvider } from "@markora/react-ui/diagramContextMenu";
import { createMathContextMenuProvider } from "@markora/react-ui/mathContextMenu";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject,
  type RefObject,
} from "react";
import type { MarkdownThemeController } from "markora/themes";
import { DocumentController, type DocumentStash } from "./DocumentController";
import { DocumentHistory } from "./DocumentHistory";
import { EditorTabs, type EditorTabView } from "./EditorTabs";
import { FindBar } from "./FindBar";
import { Icon } from "./Icon";
import type { LinkRequest } from "./LinkDialog";
import type { ActiveHeadingStore } from "./OutlinePanel";
import { SlashCommandMenu } from "./SlashCommandMenu";
import type { SourceEdit } from "./SourceDialog";
import type { SourceEditorHandle } from "./SourceEditor";
import { desktop, type PandocExportFormat, type TransferredTab, type WorkspaceDragVisualState } from "./desktop";
import { countDocumentWords, documentNameFromPath, parseDocumentOutline, type DocumentOutlineItem } from "./document";
import { createDocumentBridge } from "./documentBridge";
import { createDetachedSnapshot, type DocumentSnapshot } from "./documentSession";
import { renderHtmlBlockPreview } from "./htmlPreview";
import { findHeadingByFragment } from "./markdownLinks";
import type { PaneBounds } from "./paneLayout";
import { DocumentConflictError } from "./persistence";
import { DEFAULT_AUTO_PAIRS, type AppPreferences } from "./preferences";
import type { SearchOptions } from "./search";
import { createSearchExtension } from "./searchExtension";
import { detectSlashQuery, filterSlashCommands, type SlashCommandItem } from "./slashCommands";
import { useDocumentAnalysis } from "./useDocumentAnalysis";
import { useDocumentExport } from "./useDocumentExport";
import { useDocumentSearch } from "./useDocumentSearch";
import { useSourceMode } from "./useSourceMode";

const SourceEditor = lazy(async () => ({
  default: (await import("./SourceEditor")).SourceEditor,
}));

export type CachedRichTabState = Readonly<{
  editor: MarkdownEditor;
  markdown: string;
  state: EditorState;
  cachedAt: number;
}>;

export type ParkedTab = Readonly<{
  stash: DocumentStash;
  scrollTop: number;
  sourceMode: boolean;
  cachedRich?: CachedRichTabState;
}>;

const MAX_CACHED_RICH_TABS = 6;

function pruneCachedRichTabs(parkedTabs: Map<string, ParkedTab>) {
  const cached: Array<{ id: string; tab: ParkedTab; cachedAt: number }> = [];
  for (const [id, tab] of parkedTabs) {
    if (tab.cachedRich) cached.push({ id, tab, cachedAt: tab.cachedRich.cachedAt });
  }
  if (cached.length <= MAX_CACHED_RICH_TABS) return;
  cached.sort((a, b) => a.cachedAt - b.cachedAt);
  for (let i = 0; i < cached.length - MAX_CACHED_RICH_TABS; i += 1) {
    const { id, tab } = cached[i]!;
    parkedTabs.set(id, { stash: tab.stash, scrollTop: tab.scrollTop, sourceMode: tab.sourceMode });
  }
}

export type ActivePaneSnapshot = Readonly<{
  paneId: string;
  activeTabId: string;
  document: DocumentSnapshot;
  dirty: boolean;
  saving: boolean;
  savingCopy: boolean;
  exporting: boolean;
  sourceMode: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canEditRich: boolean;
  canEditHistory: boolean;
  activeMarks: Readonly<{ bold: boolean; italic: boolean; strike: boolean; code: boolean; link: boolean }>;
  activeHeading: string;
  outline: readonly DocumentOutlineItem[];
  wordCount: number;
  characterCount: number;
  selectionWords: number;
  outlineStale: boolean;
  searchOpen: boolean;
  externalChange: "modified" | "deleted" | null;
  sourceConversionWarning: string | null;
}>;

export interface EditorPaneHandle {
  getPaneId(): string;
  getActiveTabId(): string;
  getDocumentSnapshot(): DocumentSnapshot;
  getController(): DocumentController;
  isDirty(): boolean;
  isComposing(): boolean;
  isSaving(): boolean;
  isSourceMode(): boolean;
  getScrollTop(): number;
  flushChange(): void;
  finishRichInput(): boolean;
  parkActiveTab(): ParkedTab;
  replaceActiveDocument(path: string | null, markdown: string, savedMarkdown?: string, restoreSourceMode?: boolean): void;
  relocateActivePath(path: string): void;
  focusEditor(position?: "start"): void;
  extractActiveTab(untitled: number): TransferredTab;
  saveDocument(saveAs?: boolean, acceptTableLoss?: boolean): Promise<boolean>;
  exportDocument(kind: "html" | "pdf"): void;
  exportPandoc(format: PandocExportFormat): void;
  navigateHistory(direction: "undo" | "redo"): void;
  toggleSourceMode(acceptConversion?: boolean): void;
  dismissSourceWarning(): void;
  openSearch(): void;
  closeSearch(): void;
  revealMatch(options: SearchOptions, index: number): void;
  openMath(): void;
  insertLink(): void;
  applyLink(url: string, text: string, needsText: boolean): void;
  insertImage(): Promise<void>;
  insertDiagram(kind: "mermaid" | "plantuml"): void;
  insertFrontmatter(): void;
  insertAlert(kind: AlertKind): void;
  copyAsMarkdown(): Promise<void>;
  pasteAsPlainText(): Promise<void>;
  toggleMark(mark: "strong" | "em" | "strike" | "code"): void;
  setParagraph(): void;
  setHeading(level: MarkdownEditorHeadingLevel): void;
  toggleBlockquote(): void;
  setCodeBlock(): void;
  toggleBulletList(): void;
  toggleOrderedList(): void;
  toggleTaskList(): void;
  createTable(): void;
  insertHorizontalRule(): void;
  scrollToHeading(item: DocumentOutlineItem, index: number): void;
  scrollToHeadingFragment(fragment: string): boolean;
  didSaveSourceDialog(): void;
  getUiSnapshot(): ActivePaneSnapshot;
}

export interface EditorPaneProps {
  paneId: string;
  activeTabId: string;
  tabs: readonly EditorTabView[];
  bounds: PaneBounds | "full" | null;
  isActivePane: boolean;
  isSplit: boolean;
  isZoomed: boolean;
  focusMode: boolean;
  startupReady: boolean;
  hasOpenDialog: boolean;
  outlinePanelOpen: boolean;
  activeHeadingStore: ActiveHeadingStore;
  preferences: AppPreferences;
  themeController: MarkdownThemeController;
  getCustomThemeCss?: () => string;
  renderersRef: RefObject<MarkoraRenderers | null>;
  parkedTabsRef: MutableRefObject<Map<string, ParkedTab>>;
  isTabAlive: (tabId: string) => boolean;
  dragVisual: WorkspaceDragVisualState | null;
  bindHistoryMenu: (items: readonly ContextMenuItem[]) => readonly ContextMenuItem[];
  registerHandle: (paneId: string, handle: EditorPaneHandle | null) => void;
  onPaneSnapshot: (paneId: string, snapshot: ActivePaneSnapshot) => void;
  onDocumentChanged: () => void;
  onFocusPane: (paneId: string) => void;
  onActivateTab: (paneId: string, tabId: string) => void;
  onCloseTab: (paneId: string, tabId: string) => void;
  onNewTab: (paneId: string) => void;
  onSplitPane: (paneId: string, direction: "columns" | "rows") => void;
  onToggleZoom: (paneId: string) => void;
  onTabContextMenu: (paneId: string, tabId: string, x: number, y: number) => void;
  onGeometryChange: () => void;
  onRememberPath: (path: string) => void;
  onSourceEdit: (edit: SourceEdit) => void;
  onLinkRequest: (paneId: string, request: LinkRequest) => void;
  onOpenLink: (paneId: string, storedUrl: string, resolvedUrl: string) => void;
  onTableSaveWarning: (paneId: string, warning: { saveAs: boolean; message: string }) => void;
  onNativeDialogChange: (open: boolean) => void;
  onError: (message: string | null, action?: Readonly<{ label: string; run: () => void }>) => void;
  onShowError: (cause: unknown, fallback: string) => void;
  onFlashNotice: (message: string) => void;
  onExportComplete: (exportedPath: string) => void;
  onOpenImagePreferences: () => void;
  onOpenExportPreferences: () => void;
  onRunMathAction: () => void;
}

export const EditorPane = memo(function EditorPane({
  paneId,
  activeTabId,
  tabs,
  bounds,
  isActivePane,
  isSplit,
  isZoomed,
  focusMode,
  startupReady,
  hasOpenDialog,
  outlinePanelOpen,
  activeHeadingStore,
  preferences,
  themeController,
  getCustomThemeCss,
  renderersRef,
  parkedTabsRef,
  isTabAlive,
  dragVisual,
  bindHistoryMenu,
  registerHandle,
  onPaneSnapshot,
  onDocumentChanged,
  onFocusPane,
  onActivateTab,
  onCloseTab,
  onNewTab,
  onSplitPane,
  onToggleZoom,
  onTabContextMenu,
  onGeometryChange,
  onRememberPath,
  onSourceEdit,
  onLinkRequest,
  onOpenLink,
  onTableSaveWarning,
  onNativeDialogChange,
  onError,
  onShowError,
  onFlashNotice,
  onExportComplete,
  onOpenImagePreferences,
  onOpenExportPreferences,
  onRunMathAction,
}: EditorPaneProps) {
  const initialSeedRef = useRef<ParkedTab | null | undefined>(undefined);
  if (initialSeedRef.current === undefined) {
    initialSeedRef.current = parkedTabsRef.current.get(activeTabId) ?? null;
  }

  const [controller] = useState(() => {
    const seed = initialSeedRef.current;
    const ctrl = new DocumentController(seed?.stash.document.markdown ?? "");
    if (seed) ctrl.restore(seed.stash);
    return ctrl;
  });

  const [mathExtension] = useState(() =>
    createMathExtension({ renderer: (request) => renderersRef.current!.math(request) }),
  );
  const [diagramsExtension] = useState(() =>
    createDiagramsExtension({
      renderers: {
        mermaid: (request) => renderersRef.current!.diagrams.mermaid(request),
        plantuml: (request) => renderersRef.current!.diagrams.plantuml(request),
      },
      onEditSource: (request) =>
        onSourceEdit({
          title: `Edit ${request.kind}`,
          source: request.source,
          update: (source) => request.update({ source }),
        }),
    }),
  );
  const [frontmatterExtension] = useState(() =>
    createFrontmatterExtension({
      onEditSource: (request) =>
        onSourceEdit({
          title: "Edit YAML front matter",
          source: request.source,
          update: (source) => request.update(source),
        }),
    }),
  );
  const [alertsExtension] = useState(() => createAlertsExtension());
  const [htmlExtension] = useState(() =>
    createHtmlExtension({
      renderer: renderHtmlBlockPreview,
      onEditSource: (request) =>
        onSourceEdit({
          title: "Edit HTML",
          source: request.source,
          update: (source) => request.update(source),
        }),
    }),
  );
  const [searchExtension] = useState(() => createSearchExtension());
  const [tocExtension] = useState(() => createTocExtension());

  const editorHostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MarkdownEditor | null>(null);
  const sourceEditorRef = useRef<SourceEditorHandle | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const loadedTabIdRef = useRef(activeTabId);
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  const isActivePaneRef = useRef(isActivePane);
  isActivePaneRef.current = isActivePane;
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const spellcheckRef = useRef(preferences.spellcheck);
  spellcheckRef.current = preferences.spellcheck;
  const typewriterRef = useRef(preferences.typewriterMode);
  typewriterRef.current = preferences.typewriterMode;
  const focusDimActiveRef = useRef(false);
  const applyingHistoryRef = useRef(false);
  const resourcePathRef = useRef<string | null>(controller.path);
  const searchOpenRef = useRef(false);
  const lastUiSignatureRef = useRef("");
  const lastSourceHistoryRef = useRef("");
  const pendingInitialRestoreRef = useRef<Readonly<{ scrollTop: number; sourceMode: boolean }> | null>(
    initialSeedRef.current
      ? { scrollTop: initialSeedRef.current.scrollTop, sourceMode: initialSeedRef.current.sourceMode }
      : null,
  );

  const [editorVersion, setEditorVersion] = useState(0);
  const [sourceEditorVersion, setSourceEditorVersion] = useState(0);
  const [documentRevision, setDocumentRevision] = useState(0);
  const [externalChange, setExternalChange] = useState<"modified" | "deleted" | null>(null);
  const [slashMenu, setSlashMenu] = useState<Readonly<{
    query: string;
    from: number;
    to: number;
    position: Readonly<{ left: number; top: number; placeAbove: boolean }>;
  }> | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const slashMenuRef = useRef(slashMenu);
  slashMenuRef.current = slashMenu;
  const slashIndexRef = useRef(slashIndex);
  slashIndexRef.current = slashIndex;
  const dismissedSlashPosRef = useRef<number | null>(null);
  const onOpenLinkRef = useRef(onOpenLink);
  onOpenLinkRef.current = onOpenLink;
  const hasOpenDialogRef = useRef(hasOpenDialog);
  hasOpenDialogRef.current = hasOpenDialog;
  const slashItems = useMemo(
    () => (slashMenu ? filterSlashCommands(slashMenu.query) : []),
    [slashMenu],
  );
  const slashItemsRef = useRef(slashItems);
  slashItemsRef.current = slashItems;
  const runSlashCommandRef = useRef<(item: SlashCommandItem) => void>(() => {});
  const outlineRevisionRef = useRef(0);
  const lastTocHeadingsRef = useRef<readonly { level: number; label: string }[]>([]);
  const [outlineRevision, setOutlineRevision] = useState(0);

  const [documentBridge] = useState(() =>
    createDocumentBridge({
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
    }),
  );

  const { document: documentSnapshot, saving, savingCopy, exporting } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );

  const updateLiveMarkdown = useCallback((markdown: string) => {
    if (sourceModeRef.current && !applyingHistoryRef.current) {
      controller.history.record(
        { source: markdown, mode: "source", selection: sourceEditorRef.current?.getSelection() },
        "source",
      );
    }
    controller.edit(markdown);
  }, [controller]);

  const finishRichInput = useCallback(
    () => sourceModeRef.current || (editorRef.current?.extensions.get(mathExtension).commands.finishEditing() ?? true),
    [mathExtension],
  );

  const sourceSession = useSourceMode({
    controller,
    editorRef,
    sourceEditorRef,
    viewportRef,
    finishEditing: () => editorRef.current?.extensions.get(mathExtension).commands.finishEditing() ?? true,
    onSourceEntry: (markdown) => updateLiveMarkdown(markdown),
    onError: onShowError,
  });
  const { sourceMode, sourceModeRef, warning: sourceConversionWarning, toggleSourceMode } = sourceSession;

  const {
    searchOpen,
    searchOptions,
    setSearchOptions,
    replacement,
    setReplacement,
    searchIndex,
    setSearchIndex,
    searchFocusRequest,
    searchResults,
    openSearch,
    closeSearch,
    nextMatch,
    replaceMatches,
    revealMatch,
  } = useDocumentSearch({
    controller,
    editorRef,
    sourceEditorRef,
    viewportRef,
    sourceMode,
    sourceModeRef,
    searchExtension,
    markdown: documentSnapshot.markdown,
    documentRevision,
    savingCopy,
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
  const analysis = useDocumentAnalysis(
    documentSnapshot.markdown,
    isActivePane && sourceMode && outlinePanelOpen,
  );
  const syncSourceOutline = useMemo(() => {
    if (!sourceMode || !isActivePane || !outlinePanelOpen) return null;
    if (analysis.outlineEnabled && analysis.markdown === documentSnapshot.markdown) return null;
    if (documentSnapshot.markdown.length > 200_000) return null;
    return parseDocumentOutline(documentSnapshot.markdown);
  }, [sourceMode, isActivePane, outlinePanelOpen, analysis.outlineEnabled, analysis.markdown, documentSnapshot.markdown]);
  const outline: readonly DocumentOutlineItem[] = useMemo(() => {
    void outlineRevision;
    void documentRevision;
    if (sourceMode) {
      if (analysis.outlineEnabled && analysis.markdown === documentSnapshot.markdown) return analysis.outline;
      if (syncSourceOutline) return syncSourceOutline;
      if (analysis.outlineEnabled) return analysis.outline;
    }
    return (
      editorRef.current?.extensions
        .get(tocExtension)
        .state.getSnapshot()
        .headings.map((heading, index) => ({
          id: `heading-${index}`,
          level: heading.level,
          text: heading.label,
          position: heading.position,
          offset: 0,
        })) ?? []
    );
  }, [sourceMode, analysis.outlineEnabled, analysis.outline, syncSourceOutline, outlineRevision, documentRevision, tocExtension]);
  const { words: wordCount, characters: characterCount } = analysis;
  useEffect(() => {
    if (analysis.error) onError(analysis.error);
  }, [analysis.error, onError]);

  // Scroll-spy for document outline (only when this pane is active and Outline tab is visible).
  const pinnedHeadingRef = useRef<string | null>(null);
  const outlineVisible = isActivePane && !sourceMode && outlinePanelOpen && outline.length > 0;
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !outlineVisible) {
      if (isActivePane) activeHeadingStore.set(null);
      return;
    }
    let frame = 0;
    let timer = 0;
    let lastRun = 0;
    const SCROLL_SPY_INTERVAL_MS = 70;
    const update = () => {
      frame = 0;
      lastRun = performance.now();
      const current = editorRef.current;
      if (!current || current.isDestroyed) return;
      const headings = current.extensions.get(tocExtension).state.getSnapshot().headings;
      if (!headings.length) {
        activeHeadingStore.set(null);
        return;
      }
      const viewportBox = viewport.getBoundingClientRect();
      if (pinnedHeadingRef.current) {
        const pinnedIndex = Number(pinnedHeadingRef.current.slice("heading-".length));
        const pinned = Number.isInteger(pinnedIndex) ? headings[pinnedIndex] : undefined;
        if (pinned) {
          const dom = current.view.nodeDOM(pinned.position);
          const box = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
          if (box && box.bottom > viewportBox.top && box.top < viewportBox.bottom) {
            activeHeadingStore.set(pinnedHeadingRef.current);
            return;
          }
        }
      }
      pinnedHeadingRef.current = null;
      const threshold = viewportBox.top + Math.min(80, viewport.clientHeight / 4);
      // Binary search headings by document vertical order: O(log H) DOM reads instead of O(H).
      let low = 0;
      let high = headings.length - 1;
      let activeIndex = -1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const dom = current.view.nodeDOM(headings[mid].position);
        if (!(dom instanceof HTMLElement)) {
          low = mid + 1;
          continue;
        }
        if (dom.getBoundingClientRect().top <= threshold) {
          activeIndex = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      let active: string | null = activeIndex >= 0 ? `heading-${activeIndex}` : null;
      if (!active && viewport.scrollTop < 8) active = "heading-0";
      activeHeadingStore.set(active);
    };
    const schedule = () => {
      if (frame) return;
      const elapsed = performance.now() - lastRun;
      if (elapsed >= SCROLL_SPY_INTERVAL_MS) {
        if (timer) {
          window.clearTimeout(timer);
          timer = 0;
        }
        frame = requestAnimationFrame(update);
      } else if (!timer) {
        timer = window.setTimeout(() => {
          timer = 0;
          if (!frame) frame = requestAnimationFrame(update);
        }, SCROLL_SPY_INTERVAL_MS - elapsed);
      }
    };
    const release = () => {
      if (pinnedHeadingRef.current !== null) {
        pinnedHeadingRef.current = null;
        schedule();
      }
    };
    const onNavKeyDown = (event: KeyboardEvent) => {
      if (pinnedHeadingRef.current === null) return;
      if (
        event.key === "ArrowUp"
        || event.key === "ArrowDown"
        || event.key === "PageUp"
        || event.key === "PageDown"
        || event.key === "Home"
        || event.key === "End"
      ) {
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
      if (timer) window.clearTimeout(timer);
    };
  }, [isActivePane, outlineVisible, outline.length, documentRevision, tocExtension, activeHeadingStore]);

  // Mount ProseMirror rich editor for this pane.
  const bindHistoryMenuRef = useRef(bindHistoryMenu);
  bindHistoryMenuRef.current = bindHistoryMenu;
  const onRunMathActionRef = useRef(onRunMathAction);
  onRunMathActionRef.current = onRunMathAction;

  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) return;

    const editor = createEditor({
      element: host,
      ariaLabel: "Markdown document",
      markdown: controller.markdown,
      autofocus: isActivePaneRef.current,
      placeholder: "Start writing…",
      attributes: { "data-markora-app-editor": "true", spellcheck: spellcheckRef.current ? "true" : "false" },
      typing: preferences.autoPairs ? { autoPairs: DEFAULT_AUTO_PAIRS, wrapSelection: true } : undefined,
      virtualization: true,
      ui: createDefaultUi({
        contextMenu: {
          clipboard: desktop.getClipboard(),
          present: ({ items, x, y, source }) => desktop.presentEditorContextMenu(items, x, y, source),
          providers: [
            createMathContextMenuProvider(mathExtension, () => { onRunMathActionRef.current(); }),
            createDiagramContextMenuProvider(diagramsExtension),
          ],
          onError: (cause) => onShowError(cause, "This editor action could not be completed."),
          transform: (items) => bindHistoryMenuRef.current(items),
        },
      }),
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
        links: { allowedProtocols: ["http:", "https:", "mailto:", "tel:", "file:", "markora-file:"] },
        resolveUrl: ({ url }) => desktop.resolveResource(resourcePathRef.current, url),
        openUrl: ({ storedUrl, url }) => onOpenLinkRef.current(paneId, storedUrl, url),
        assets: {
          allowedMimeTypes: ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"],
          upload: async ({ file, reportProgress, signal }) => {
            const snapshot = controller.snapshot;
            const prefs = preferencesRef.current;
            const uploadOptions = { onProgress: reportProgress, signal };
            let result = await desktop.uploadImage(
              {
                file,
                mode: prefs.imageMode,
                commandTemplate: prefs.imageUploaderCommand,
                documentPath: snapshot.path,
              },
              uploadOptions,
            );
            if (signal.aborted || snapshot.id !== controller.snapshot.id) {
              throw new DOMException("Upload cancelled", "AbortError");
            }
            if (prefs.imageMode !== "custom-cli" && snapshot.path !== controller.path) {
              result = await desktop.uploadImage(
                {
                  file,
                  mode: prefs.imageMode,
                  commandTemplate: prefs.imageUploaderCommand,
                  documentPath: controller.path,
                },
                uploadOptions,
              );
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
    outlineRevisionRef.current += 1;
    setOutlineRevision(outlineRevisionRef.current);

    const pendingRestore = pendingInitialRestoreRef.current;
    if (pendingRestore) {
      pendingInitialRestoreRef.current = null;
      if (pendingRestore.sourceMode) {
        sourceSession.setMode(true, controller.markdown);
      } else if (pendingRestore.scrollTop > 0) {
        window.requestAnimationFrame(() => {
          if (viewportRef.current && !sourceModeRef.current) {
            viewportRef.current.scrollTop = pendingRestore.scrollTop;
          }
        });
      }
    }

    const untrackErrors = editor.subscribe("error", (event) => {
      onError(event.error instanceof Error ? event.error.message : "The editor could not complete this operation.");
    });
    const untrackAssets = editor.subscribe("asset", (event) => {
      if (event.upload.error) {
        const cause = event.upload.error.cause;
        const message = cause instanceof Error && cause.message ? cause.message : event.upload.error.message;
        const action =
          preferencesRef.current.imageMode === "custom-cli"
            ? { label: "Image settings", run: () => { onError(null); onOpenImagePreferences(); } }
            : undefined;
        onError(message, action);
      }
    });
    const breakInputHistory = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches("textarea, input")) controller.history.breakGroup();
    };
    editor.view.dom.addEventListener("focusin", breakInputHistory);
    editor.view.dom.addEventListener("focusout", breakInputHistory);

    const checkOutlineChanged = () => {
      const headings = editor.extensions.get(tocExtension).state.getSnapshot().headings;
      const prev = lastTocHeadingsRef.current;
      if (headings === prev) return false;
      let changed = headings.length !== prev.length;
      if (!changed) {
        for (let i = 0; i < headings.length; i += 1) {
          if (headings[i].level !== prev[i].level || headings[i].label !== prev[i].label) {
            changed = true;
            break;
          }
        }
      }
      lastTocHeadingsRef.current = headings;
      if (changed) {
        outlineRevisionRef.current += 1;
        setOutlineRevision(outlineRevisionRef.current);
      }
      return changed;
    };

    const readUiSignature = (checkOutline: boolean) => {
      const { isActive } = editor.state;
      const { selection } = editor.view.state;
      const heading = ([1, 2, 3, 4, 5, 6] as const).find((level) => isActive.heading(level)) ?? 0;
      if (checkOutline) checkOutlineChanged();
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
        outlineRevisionRef.current,
      ].join("|");
    };
    lastTocHeadingsRef.current = editor.extensions.get(tocExtension).state.getSnapshot().headings;
    lastUiSignatureRef.current = readUiSignature(false);

    const untrackHistory = editor.subscribe("update", (event) => {
      if (applyingHistoryRef.current || event.origin === "reset" || sourceModeRef.current) return;
      const { doc, selection } = editor.view.state;
      controller.history.record(
        { source: doc, mode: "rich", richSelection: selection.getBookmark() },
        event.origin === "user" ? "rich" : null,
      );
      const nextSignature = readUiSignature(true);
      if (nextSignature !== lastUiSignatureRef.current) {
        lastUiSignatureRef.current = nextSignature;
        setEditorVersion((version) => version + 1);
      }
    });
    const syncSlashMenu = () => {
      if (
        !preferencesRef.current.slashCommands
        || sourceModeRef.current
        || hasOpenDialogRef.current
        || editor.view.composing
        || !editor.view.hasFocus()
      ) {
        if (slashMenuRef.current) setSlashMenu(null);
        return;
      }
      const { selection } = editor.view.state;
      if (!selection.empty) {
        if (slashMenuRef.current) setSlashMenu(null);
        return;
      }
      const { $from } = selection;
      if (
        $from.parent.type.name !== "paragraph"
        || $from.parentOffset !== $from.parent.content.size
      ) {
        dismissedSlashPosRef.current = null;
        if (slashMenuRef.current) setSlashMenu(null);
        return;
      }
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\ufffc", "\ufffc");
      const matched = detectSlashQuery(textBefore);
      if (!matched) {
        dismissedSlashPosRef.current = null;
        if (slashMenuRef.current) setSlashMenu(null);
        return;
      }
      const from = selection.from - matched.triggerLength;
      if (dismissedSlashPosRef.current === from) {
        if (slashMenuRef.current) setSlashMenu(null);
        return;
      }
      const matches = filterSlashCommands(matched.query);
      if (!matches.length) {
        if (slashMenuRef.current) setSlashMenu(null);
        return;
      }
      try {
        const coords = editor.view.coordsAtPos(selection.from);
        const menuWidth = 264;
        const estimatedHeight = 290;
        const left = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, Math.round(coords.left)));
        const placeAbove = coords.bottom + estimatedHeight > window.innerHeight - 16 && coords.top > estimatedHeight;
        const top = Math.round(placeAbove ? coords.top - 6 : coords.bottom + 6);
        const prev = slashMenuRef.current;
        if (!prev || prev.query !== matched.query || prev.from !== from || prev.to !== selection.from) {
          setSlashIndex(0);
        }
        setSlashMenu({ query: matched.query, from, to: selection.from, position: { left, top, placeAbove } });
      } catch {
        if (slashMenuRef.current) setSlashMenu(null);
      }
    };

    const handleSlashKeyDown = (event: KeyboardEvent) => {
      const active = slashMenuRef.current;
      const items = slashItemsRef.current;
      if (!active || !items.length || event.isComposing) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        setSlashIndex((i) => (i + 1) % items.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        setSlashIndex((i) => (i - 1 + items.length) % items.length);
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        const chosen = items[Math.min(slashIndexRef.current, items.length - 1)];
        if (chosen) runSlashCommandRef.current(chosen);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismissedSlashPosRef.current = active.from;
        setSlashMenu(null);
      }
    };

    const handleEditorBlur = () => {
      if (slashMenuRef.current) setSlashMenu(null);
    };

    editor.view.dom.addEventListener("keydown", handleSlashKeyDown, true);
    editor.view.dom.addEventListener("blur", handleEditorBlur);

    const unsubscribe = editor.subscribe("state", (event) => {
      if (!event.docChanged && !event.selectionChanged) {
        if (!searchOpenRef.current) return;
      } else {
        syncSlashMenu();
      }
      // When docChanged triggers the synchronous "update" listener right after this,
      // defer UI signature check to "update" so we don't compute it twice per keystroke.
      if (event.docChanged && !applyingHistoryRef.current && event.origin !== "reset" && !sourceModeRef.current) {
        return;
      }
      const nextSignature = readUiSignature(event.docChanged);
      if (nextSignature !== lastUiSignatureRef.current) {
        lastUiSignatureRef.current = nextSignature;
        setEditorVersion((version) => version + 1);
      }
    });

    return () => {
      unsubscribe();
      untrackHistory();
      editor.view.dom.removeEventListener("keydown", handleSlashKeyDown, true);
      editor.view.dom.removeEventListener("blur", handleEditorBlur);
      editor.view.dom.removeEventListener("focusin", breakInputHistory);
      editor.view.dom.removeEventListener("focusout", breakInputHistory);
      untrackAssets();
      untrackErrors();
      if (loadFocusFrameRef.current !== null) {
        window.cancelAnimationFrame(loadFocusFrameRef.current);
        loadFocusFrameRef.current = null;
      }
      setSlashMenu(null);
      editor.destroy();
      editorRef.current = null;
    };
  }, [controller, updateLiveMarkdown, preferences.autoPairs]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      attributes: { "data-markora-app-editor": "true", spellcheck: preferences.spellcheck ? "true" : "false" },
    });
  }, [preferences.spellcheck]);

  // Keep parkedTabsRef clean on mount (StrictMode-safe: re-park on unmount if tab still exists).
  const isTabAliveRef = useRef(isTabAlive);
  isTabAliveRef.current = isTabAlive;
  useLayoutEffect(() => {
    parkedTabsRef.current.delete(loadedTabIdRef.current);
    return () => {
      const id = loadedTabIdRef.current;
      if (isTabAliveRef.current(id) && !parkedTabsRef.current.has(id)) {
        parkedTabsRef.current.set(id, {
          stash: controller.stash(),
          scrollTop: viewportRef.current?.scrollTop ?? 0,
          sourceMode: sourceModeRef.current,
        });
      }
    };
  }, [controller, parkedTabsRef, sourceModeRef]);

  const loadFocusFrameRef = useRef<number | null>(null);

  const loadDocument = useCallback(
    (
      path: string | null,
      markdown: string,
      commit: () => void,
      restore?: Readonly<{ scrollTop: number; sourceMode?: boolean; cachedRich?: CachedRichTabState }>,
    ) => {
      const previousPath = resourcePathRef.current;
      resourcePathRef.current = path;
      try {
        const editor = editorRef.current;
        if (
          editor
          && !editor.isDestroyed
          && !restore?.sourceMode
          && restore?.cachedRich
          && restore.cachedRich.editor === editor
          && restore.cachedRich.markdown === markdown
        ) {
          editor.flushChange();
          editor.view.updateState(restore.cachedRich.state);
        } else {
          editor?.commands.resetMarkdown(markdown);
        }
      } catch (cause) {
        resourcePathRef.current = previousPath;
        editorRef.current?.refreshResources();
        throw cause;
      }
      if (restore?.sourceMode !== undefined) {
        sourceSession.setMode(restore.sourceMode, markdown);
      } else {
        sourceSession.resetDocument(markdown);
      }
      setSearchIndex(-1);
      setExternalChange(null);
      if (viewportRef.current) viewportRef.current.scrollTop = restore?.scrollTop ?? 0;
      commit();
      lastTocHeadingsRef.current = [];
      lastUiSignatureRef.current = "";
      lastSourceHistoryRef.current = "";
      outlineRevisionRef.current += 1;
      setOutlineRevision(outlineRevisionRef.current);
      setDocumentRevision((revision) => revision + 1);
      if (loadFocusFrameRef.current !== null) {
        window.cancelAnimationFrame(loadFocusFrameRef.current);
      }
      loadFocusFrameRef.current = window.requestAnimationFrame(() => {
        loadFocusFrameRef.current = null;
        if (isActivePaneRef.current) {
          if (sourceModeRef.current) sourceEditorRef.current?.focus();
          else if (restore) editorRef.current?.focus();
          else editorRef.current?.focus("start");
        }
        if (viewportRef.current && !sourceModeRef.current) {
          viewportRef.current.scrollTop = restore?.scrollTop ?? 0;
        }
      });
    },
    [],
  );

  // Switch active tab in this pane whenever `activeTabId` prop changes.
  useLayoutEffect(() => {
    if (activeTabId === loadedTabIdRef.current) return;
    const parked = parkedTabsRef.current.get(activeTabId);
    loadedTabIdRef.current = activeTabId;
    if (!parked) return;
    parkedTabsRef.current.delete(activeTabId);
    loadDocument(
      parked.stash.document.path,
      parked.stash.document.markdown,
      () => controller.restore(parked.stash),
      { scrollTop: parked.scrollTop, sourceMode: parked.sourceMode, cachedRich: parked.cachedRich },
    );
  }, [activeTabId, controller, loadDocument, parkedTabsRef]);

  // Watch this pane's active file on disk for external changes.
  useEffect(() => {
    const path = documentSnapshot.path;
    setExternalChange(null);
    if (!path || !desktop.isNative) return;
    return desktop.watchDocument(path, (kind) => setExternalChange(kind));
  }, [documentSnapshot.path]);

  // Notify App whenever document identity/content/dirty changes (for recovery & tab labels).
  useEffect(() => {
    onDocumentChanged();
  }, [documentSnapshot, onDocumentChanged]);

  const saveDocument = useCallback(
    async (saveAs = false, acceptTableLoss = false) => {
      if (controller.getSnapshot().saving || !finishRichInput()) return false;
      const editor = editorRef.current;
      const issues = !sourceModeRef.current ? editor?.state.tableIssues() ?? [] : [];
      if (issues.length && !acceptTableLoss) {
        const message = [...new Set(issues.map((issue) => issue.message))].join(" ");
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
          onNativeDialogChange(true);
          try {
            const response = await nativeChoice;
            if (response !== 1) return false;
          } finally {
            onNativeDialogChange(false);
          }
        } else {
          onTableSaveWarning(paneId, { saveAs, message });
          return false;
        }
      }
      onError(null);
      try {
        return await controller.save({
          flush: () => { if (!sourceModeRef.current) editorRef.current?.flushChange(); },
          savingCopy: saveAs && !!controller.path && !!editor,
          write: async (snapshot) => {
            let assets: { sourcePath: string; urls: string[] } | undefined;
            if (saveAs && snapshot.path && editor) {
              const doc = sourceModeRef.current
                ? editor.extensions.get(documentBridge).state.parse(snapshot.markdown)
                : editor.view.state.doc;
              const urls: string[] = [];
              doc?.descendants((node) => { if (node.type.name === "image") urls.push(String(node.attrs.src)); });
              assets = { sourcePath: snapshot.path, urls };
            }
            const path = await desktop.saveDocument(
              saveAs ? null : snapshot.path,
              documentNameFromPath(snapshot.path),
              snapshot.markdown,
              assets,
            );
            return desktop.isNative && !path ? null : { path };
          },
          didSave: (snapshot, path) => {
            setExternalChange(null);
            if (snapshot.id === controller.snapshot.id && resourcePathRef.current !== controller.path) {
              resourcePathRef.current = controller.path;
              editorRef.current?.refreshResources();
            }
            if (path && desktop.isNative) onRememberPath(path);
          },
        });
      } catch (cause) {
        if (cause instanceof DocumentConflictError) setExternalChange("modified");
        onShowError(cause, "The document could not be saved.");
        return false;
      }
    },
    [controller, documentBridge, finishRichInput, onError, onNativeDialogChange, onRememberPath, onShowError, onTableSaveWarning, paneId, sourceModeRef],
  );

  // Auto-save documents with a disk path after typing pauses.
  useEffect(() => {
    if (
      !preferences.autoSave
      || !desktop.isNative
      || !documentSnapshot.path
      || !dirty
      || saving
      || exporting
      || hasOpenDialog
      || externalChange
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (editorRef.current?.view.composing || sourceEditorRef.current?.isComposing()) return;
      if (!sourceModeRef.current && (editorRef.current?.state.tableIssues().length ?? 0) > 0) return;
      void saveDocument(false);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [preferences.autoSave, documentSnapshot.path, documentSnapshot.markdown, dirty, saving, exporting, hasOpenDialog, externalChange, saveDocument, sourceModeRef]);

  const exportDocument = useDocumentExport({
    controller,
    editorRef,
    sourceEditorRef,
    sourceModeRef,
    documentBridge,
    documentName,
    themeController,
    getCustomThemeCss,
    finishRichInput,
    showError: onShowError,
    onExportComplete,
  });

  const exportPandoc = useCallback(
    async (format: PandocExportFormat) => {
      if (
        controller.getSnapshot().exporting
        || document.querySelector("dialog[open]")
        || editorRef.current?.view.composing
        || sourceEditorRef.current?.isComposing()
      ) {
        return;
      }
      if (!finishRichInput()) return;
      if (!sourceModeRef.current) editorRef.current?.flushChange();
      const markdown = sourceModeRef.current
        ? (sourceEditorRef.current?.getMarkdown() ?? controller.markdown)
        : controller.markdown;
      const ext = format === "latex" ? "tex" : format;
      const stem = documentName.replace(/\.[^.]+$/u, "") || "Untitled";
      onError(null);
      let exportedPath: string | null = null;
      try {
        await controller.export(async () => {
          onNativeDialogChange(true);
          let result;
          try {
            result = await desktop.exportPandoc({
              format,
              suggestedName: `${stem}.${ext}`,
              title: stem,
              markdown,
              documentPath: controller.snapshot.path,
              pandocPath: preferences.pandocPath || undefined,
              extraArgs: preferences.pandocExtraArgs || undefined,
            });
          } finally {
            onNativeDialogChange(false);
          }
          if (result.status === "exported") {
            exportedPath = result.path;
          } else if (result.status === "error") {
            if (result.missingPandoc) {
              onError(result.error, { label: "Export settings…", run: onOpenExportPreferences });
            } else {
              onError(`Pandoc export failed: ${result.error}`);
            }
          }
        });
      } catch (cause) {
        onShowError(cause, "The document could not be exported with Pandoc.");
        return;
      }
      if (exportedPath) onExportComplete(exportedPath);
    },
    [
      controller,
      documentName,
      finishRichInput,
      onError,
      onExportComplete,
      onNativeDialogChange,
      onOpenExportPreferences,
      onShowError,
      preferences.pandocExtraArgs,
      preferences.pandocPath,
      sourceModeRef,
    ],
  );

  const navigateHistory = useCallback(
    (direction: "undo" | "redo") => {
      const editor = editorRef.current;
      if (!editor || editor.view.composing || sourceEditorRef.current?.isComposing() || !finishRichInput()) return;
      if (!sourceModeRef.current) editor.flushChange();
      const entry = controller.history[direction]();
      if (!entry) return;
      const markdown =
        typeof entry.source === "string"
          ? entry.source
          : editor.extensions.get(documentBridge).state.serialize(entry.source);
      applyingHistoryRef.current = true;
      try {
        if (!sourceModeRef.current) {
          const targetDoc =
            typeof entry.source === "string"
              ? editor.extensions.get(documentBridge).state.parse(entry.source)
              : entry.source;
          if (!targetDoc) {
            editor.commands.resetMarkdown(markdown);
          } else {
            const oldDoc = editor.view.state.doc;
            const tr = editor.view.state.tr.setMeta("addToHistory", false);
            const diffStart = oldDoc.content.findDiffStart(targetDoc.content);
            if (diffStart !== null) {
              const diffEnd = oldDoc.content.findDiffEnd(targetDoc.content);
              if (diffEnd) {
                const from = Math.min(diffStart, diffEnd.a, diffEnd.b);
                const toA = Math.max(from, diffEnd.a);
                const toB = Math.max(from, diffEnd.b);
                tr.replace(from, toA, targetDoc.slice(from, toB));
              }
              if (!tr.doc.eq(targetDoc)) {
                tr.replaceWith(0, tr.doc.content.size, targetDoc.content);
              }
            }
            if (entry.mode === "rich" && entry.richSelection) {
              tr.setSelection(entry.richSelection.resolve(tr.doc)).scrollIntoView();
            }
            editor.view.dispatch(tr);
          }
          sourceSession.setRichBaseline(markdown);
        }
        controller.edit(markdown);
        if (sourceModeRef.current) {
          sourceEditorRef.current?.setMarkdown(markdown, entry.mode === "source" ? entry.selection : undefined);
          sourceEditorRef.current?.focus();
        } else {
          editor.focus();
        }
        lastUiSignatureRef.current = "";
        lastSourceHistoryRef.current = "";
        setEditorVersion((version) => version + 1);
      } catch (cause) {
        controller.history[direction === "undo" ? "redo" : "undo"]();
        onShowError(cause, "This change could not be restored. Try source mode.");
      } finally {
        applyingHistoryRef.current = false;
      }
    },
    [controller, documentBridge, finishRichInput, onShowError, sourceModeRef, sourceSession],
  );

  const reloadFromDisk = useCallback(async () => {
    const path = documentSnapshot.path;
    if (!path || !desktop.isNative) return;
    try {
      const content = await desktop.readDocument(path);
      loadDocument(path, content, () => controller.replace(path, content));
      onFlashNotice("Reloaded from disk");
    } catch (cause) {
      onShowError(cause, `Could not reload ${documentNameFromPath(path)}.`);
    }
  }, [controller, documentSnapshot.path, loadDocument, onFlashNotice, onShowError]);

  const saveAfterExternalDelete = useCallback(async () => {
    const path = documentSnapshot.path;
    if (!path || !desktop.isNative) return;
    desktop.restoreDiskBaseline(path, null);
    setExternalChange(null);
    await saveDocument(false);
  }, [documentSnapshot.path, saveDocument]);

  const editor = editorRef.current;
  const activeMarks = {
    bold: editor?.state.isActive.mark("strong") ?? false,
    italic: editor?.state.isActive.mark("em") ?? false,
    strike: editor?.state.isActive.mark("strike") ?? false,
    code: editor?.state.isActive.mark("code") ?? false,
    link: editor?.state.isActive.mark("link") ?? false,
  };
  const activeHeading =
    ([1, 2, 3, 4, 5, 6] as const).find((level) => editor?.state.isActive.heading(level))?.toString() ?? "";
  const selectionWords = (() => {
    if (sourceMode || !editor) return 0;
    const { from, to, empty } = editor.view.state.selection;
    if (empty || to - from > 500_000) return 0;
    return countDocumentWords(editor.view.state.doc.textBetween(from, to, " ", " "));
  })();
  void editorVersion;
  void sourceEditorVersion;

  const canInteract =
    !hasOpenDialog && !editor?.view.composing && !sourceEditorRef.current?.isComposing();
  const canEditHistory = canInteract && (sourceMode || Boolean(editor?.view.editable));
  const canEditRich = canInteract && startupReady && !sourceMode && Boolean(editor?.view.editable);

  const buildUiSnapshot = (): ActivePaneSnapshot => ({
    paneId,
    activeTabId,
    document: documentSnapshot,
    dirty,
    saving,
    savingCopy,
    exporting,
    sourceMode,
    canUndo: canEditHistory && controller.history.canUndo,
    canRedo: canEditHistory && controller.history.canRedo,
    canEditRich,
    canEditHistory,
    activeMarks,
    activeHeading,
    outline,
    wordCount,
    characterCount,
    selectionWords,
    outlineStale: sourceMode && analysis.stale && !syncSourceOutline,
    searchOpen,
    externalChange,
    sourceConversionWarning,
  });

  const uiSnapshotRef = useRef<ActivePaneSnapshot>(null!);
  uiSnapshotRef.current = buildUiSnapshot();

  useEffect(() => {
    if (isActivePane) onPaneSnapshot(paneId, uiSnapshotRef.current);
  }, [
    isActivePane,
    paneId,
    activeTabId,
    documentSnapshot,
    saving,
    savingCopy,
    exporting,
    sourceMode,
    editorVersion,
    sourceEditorVersion,
    wordCount,
    characterCount,
    analysis.stale,
    searchOpen,
    externalChange,
    sourceConversionWarning,
    hasOpenDialog,
    startupReady,
    onPaneSnapshot,
  ]);

  const handleRef = useRef<EditorPaneHandle>(null!);
  handleRef.current = {
    getPaneId: () => paneId,
    getActiveTabId: () => activeTabIdRef.current,
    getDocumentSnapshot: () => controller.snapshot,
    getController: () => controller,
    isDirty: () => controller.dirty,
    isComposing: () => Boolean(editorRef.current?.view.composing || sourceEditorRef.current?.isComposing()),
    isSaving: () => controller.getSnapshot().saving,
    isSourceMode: () => sourceModeRef.current,
    getScrollTop: () => viewportRef.current?.scrollTop ?? 0,
    flushChange: () => {
      if (!sourceModeRef.current) editorRef.current?.flushChange();
    },
    finishRichInput,
    parkActiveTab: () => {
      if (!sourceModeRef.current) editorRef.current?.flushChange();
      const stash = controller.stash();
      const editor = editorRef.current;
      const parked: ParkedTab = {
        stash,
        scrollTop: viewportRef.current?.scrollTop ?? 0,
        sourceMode: sourceModeRef.current,
        ...(!sourceModeRef.current && editor && !editor.isDestroyed
          ? {
              cachedRich: {
                editor,
                markdown: stash.document.markdown,
                state: editor.view.state,
                cachedAt: Date.now(),
              },
            }
          : {}),
      };
      parkedTabsRef.current.set(loadedTabIdRef.current, parked);
      pruneCachedRichTabs(parkedTabsRef.current);
      return parked;
    },
    replaceActiveDocument: (path, markdown, savedMarkdown = markdown, restoreSourceMode = false) => {
      loadDocument(
        path,
        restoreSourceMode ? savedMarkdown : markdown,
        () => controller.replace(path, restoreSourceMode ? savedMarkdown : markdown, savedMarkdown),
        restoreSourceMode ? undefined : { scrollTop: 0, sourceMode: false },
      );
      if (restoreSourceMode && markdown !== savedMarkdown) {
        sourceSession.restoreSource(markdown, savedMarkdown);
      }
      if (path && desktop.isNative) onRememberPath(path);
    },
    relocateActivePath: (path) => {
      controller.relocate(path);
      resourcePathRef.current = path;
      editorRef.current?.refreshResources();
    },
    focusEditor: (position) => {
      window.requestAnimationFrame(() => {
        if (sourceModeRef.current) sourceEditorRef.current?.focus();
        else editorRef.current?.focus(position);
      });
    },
    extractActiveTab: (untitled) => {
      if (!sourceModeRef.current) editorRef.current?.flushChange();
      const snap = controller.snapshot;
      return {
        path: snap.path,
        markdown: snap.markdown,
        savedMarkdown: snap.savedMarkdown,
        untitled,
        scrollTop: viewportRef.current?.scrollTop ?? 0,
        sourceMode: sourceModeRef.current,
      };
    },
    saveDocument,
    exportDocument,
    exportPandoc,
    navigateHistory,
    toggleSourceMode,
    dismissSourceWarning: () => sourceSession.dismissWarning(),
    openSearch,
    closeSearch,
    revealMatch,
    openMath: () => {
      const current = editorRef.current;
      if (!current || sourceModeRef.current || controller.getSnapshot().exporting || current.view.composing || document.querySelector("dialog[open]")) return;
      controller.history.breakGroup();
      current.extensions.get(mathExtension).commands.editSelection();
    },
    insertLink: () => {
      const current = editorRef.current;
      if (!current || sourceModeRef.current) return;
      if (current.state.isActive.mark("link")) {
        current.ui?.editLink();
        return;
      }
      const { from, to, empty } = current.view.state.selection;
      const text = empty ? "" : current.view.state.doc.textBetween(from, to, " ", " ");
      controller.history.breakGroup();
      onLinkRequest(paneId, { needsText: empty || !text.trim(), text });
    },
    applyLink: (url, text, needsText) => {
      const current = editorRef.current;
      if (!current || sourceModeRef.current) return;
      if (!needsText) {
        current.commands.setLink(url);
        return;
      }
      const { state } = current.view;
      const mark = state.schema.marks.link?.create({ href: url });
      current.view.dispatch(
        state.tr.replaceSelectionWith(state.schema.text(text, mark ? [mark] : []), false).scrollIntoView(),
      );
      current.focus();
    },
    insertImage: async () => {
      const snapshot = controller.snapshot;
      try {
        const file = await desktop.chooseImage();
        if (!file || snapshot.id !== controller.snapshot.id || sourceModeRef.current) return;
        editorRef.current?.assets.upload([file]);
      } catch (cause) {
        onShowError(cause, "The image could not be inserted.");
      }
    },
    insertDiagram: (kind) => {
      const current = editorRef.current;
      if (!current || sourceModeRef.current) return;
      controller.history.breakGroup();
      const source =
        kind === "mermaid"
          ? "flowchart LR\n  Start --> Finish"
          : "@startuml\nAlice -> Bob: Hello\n@enduml";
      current.extensions.get(diagramsExtension).commands.insert({ info: kind, source });
    },
    insertFrontmatter: () => {
      const current = editorRef.current;
      if (!current || sourceModeRef.current) return;
      const handle = current.extensions.get(frontmatterExtension);
      const snapshot = handle.state.getSnapshot();
      if (snapshot) {
        onSourceEdit({
          title: "Edit YAML front matter",
          source: snapshot.source,
          update: (source) => handle.commands.update(source),
        });
        return;
      }
      const title = documentNameFromPath(controller.path).replace(/\.[^.]+$/u, "");
      handle.commands.insert(`---\ntitle: ${title}\n---`);
    },
    insertAlert: (kind) => {
      const current = editorRef.current;
      if (!current || sourceModeRef.current) return;
      current.extensions.get(alertsExtension).commands.toggle(kind);
    },
    copyAsMarkdown: async () => {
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
        onFlashNotice("Copied Markdown");
      } catch (cause) {
        onShowError(cause, "Could not copy Markdown to the clipboard.");
      }
    },
    pasteAsPlainText: async () => {
      const current = editorRef.current;
      if (!current || sourceModeRef.current) return;
      try {
        const nativeClipboard = desktop.getClipboard();
        const text = nativeClipboard?.read ? (await nativeClipboard.read()).text : await navigator.clipboard.readText();
        if (text) current.commands.pastePlainText(text);
      } catch (cause) {
        onShowError(cause, "Could not paste plain text from the clipboard.");
      }
    },
    toggleMark: (mark) => { editorRef.current?.commands.toggleMark(mark); },
    setParagraph: () => { editorRef.current?.commands.setParagraph(); },
    setHeading: (level) => { editorRef.current?.commands.setHeading(level); },
    toggleBlockquote: () => { editorRef.current?.commands.toggleBlockquote(); },
    setCodeBlock: () => { editorRef.current?.commands.setCodeBlock(); },
    toggleBulletList: () => { editorRef.current?.commands.toggleBulletList(); },
    toggleOrderedList: () => { editorRef.current?.commands.toggleOrderedList(); },
    toggleTaskList: () => { editorRef.current?.commands.toggleTaskList(); },
    createTable: () => { editorRef.current?.ui?.createTable(); },
    insertHorizontalRule: () => { editorRef.current?.commands.insertHorizontalRule(); },
    scrollToHeading: (item, index) => {
      if (sourceModeRef.current) {
        sourceEditorRef.current?.revealOffset(item.offset);
        return;
      }
      const current = editorRef.current;
      if (!current) return;
      const position = current.extensions.get(tocExtension).state.getSnapshot().headings[index]?.position ?? item.position;
      if (position === undefined) return;
      pinnedHeadingRef.current = item.id;
      activeHeadingStore.set(item.id);
      current.focus({ anchor: position + 1 });
      const heading = current.view.nodeDOM(position);
      if (heading instanceof HTMLElement) {
        heading.scrollIntoView({
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
          block: "center",
        });
      }
    },
    scrollToHeadingFragment: (fragment) => {
      const current = editorRef.current;
      const headings =
        !sourceModeRef.current && current
          ? current.extensions.get(tocExtension).state.getSnapshot().headings.map((h, idx) => ({
              id: `heading-${idx}`,
              level: h.level,
              text: h.label,
              offset: 0,
              position: h.position,
            }))
          : analysis.outline;
      const found = findHeadingByFragment(headings, fragment);
      if (!found) return false;
      handleRef.current.scrollToHeading(found.item, found.index);
      return true;
    },
    didSaveSourceDialog: () => {
      editorRef.current?.flushChange();
      controller.history.breakGroup();
    },
    getUiSnapshot: () => uiSnapshotRef.current,
  };

  useLayoutEffect(() => {
    const proxy = new Proxy({} as EditorPaneHandle, {
      get: (_target, prop) => (...args: unknown[]) =>
        (handleRef.current[prop as keyof EditorPaneHandle] as (...a: unknown[]) => unknown)(...args),
    });
    registerHandle(paneId, proxy);
    return () => registerHandle(paneId, null);
  }, [paneId, registerHandle]);

  const hidden = bounds === null;
  const style = hidden
    ? { left: "0px", top: "0px", width: "0px", height: "0px" }
    : bounds === "full"
      ? { left: "0px", top: "0px", right: "0px", bottom: "0px" }
      : {
          left: `${bounds.x}px`,
          top: `${bounds.y}px`,
          width: `${bounds.width}px`,
          height: `${bounds.height}px`,
        };

  runSlashCommandRef.current = (item) => {
    const current = editorRef.current;
    const active = slashMenuRef.current;
    if (!current || !active || sourceModeRef.current) {
      setSlashMenu(null);
      return;
    }
    const { state } = current.view;
    if (active.from >= 0 && active.to <= state.doc.content.size && active.from <= active.to) {
      current.view.dispatch(state.tr.delete(active.from, active.to));
    }
    dismissedSlashPosRef.current = null;
    setSlashMenu(null);
    switch (item.id) {
      case "heading1": handleRef.current.setHeading(1); break;
      case "heading2": handleRef.current.setHeading(2); break;
      case "heading3": handleRef.current.setHeading(3); break;
      case "taskList": handleRef.current.toggleTaskList(); break;
      case "bulletList": handleRef.current.toggleBulletList(); break;
      case "orderedList": handleRef.current.toggleOrderedList(); break;
      case "blockquote": handleRef.current.toggleBlockquote(); break;
      case "alertNote": handleRef.current.insertAlert("note"); break;
      case "alertTip": handleRef.current.insertAlert("tip"); break;
      case "alertWarning": handleRef.current.insertAlert("warning"); break;
      case "table": handleRef.current.createTable(); break;
      case "image": void handleRef.current.insertImage(); break;
      case "codeBlock": handleRef.current.setCodeBlock(); break;
      case "math": onRunMathAction(); break;
      case "mermaid": handleRef.current.insertDiagram("mermaid"); break;
      case "plantuml": handleRef.current.insertDiagram("plantuml"); break;
      case "horizontalRule": handleRef.current.insertHorizontalRule(); break;
      case "frontmatter": handleRef.current.insertFrontmatter(); break;
    }
    current.focus();
  };

  useEffect(() => {
    if (sourceMode || hasOpenDialog || !preferences.slashCommands) {
      setSlashMenu(null);
    }
  }, [sourceMode, hasOpenDialog, preferences.slashCommands]);

  return (
    <section
      aria-hidden={hidden || undefined}
      className="app-pane"
      data-active-pane={isActivePane || undefined}
      data-hidden={hidden ? "true" : undefined}
      data-pane-id={paneId}
      data-split={isSplit || undefined}
      inert={hidden || undefined}
      onFocusCapture={() => { if (!isActivePaneRef.current) onFocusPane(paneId); }}
      onPointerDownCapture={() => { if (!isActivePaneRef.current) onFocusPane(paneId); }}
      style={style}
    >
      <EditorTabs
        paneId={paneId}
        tabs={tabs}
        isSplit={isSplit}
        isZoomed={isZoomed}
        isMac={desktop.isMac}
        dragVisual={dragVisual}
        onActivate={(tabId) => onActivateTab(paneId, tabId)}
        onClose={(tabId) => onCloseTab(paneId, tabId)}
        onNew={() => onNewTab(paneId)}
        onSplitRight={() => onSplitPane(paneId, "columns")}
        onSplitDown={() => onSplitPane(paneId, "rows")}
        onToggleZoom={() => onToggleZoom(paneId)}
        onContextMenu={(tabId, x, y) => onTabContextMenu(paneId, tabId, x, y)}
        onGeometryChange={onGeometryChange}
      />
      <div className="app-pane-body">
        {searchOpen && (
          <FindBar
            options={searchOptions}
            onOptions={(options) => { setSearchOptions(options); setSearchIndex(-1); }}
            replacement={replacement}
            onReplacement={setReplacement}
            results={searchResults}
            index={searchIndex}
            focusRequest={searchFocusRequest}
            onNext={nextMatch}
            onReplace={replaceMatches}
            onClose={closeSearch}
          />
        )}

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
                <button
                  className="app-external-button app-external-button-primary"
                  onClick={() => { void reloadFromDisk(); }}
                  type="button"
                >
                  Reload from disk
                </button>
              ) : (
                <button
                  className="app-external-button app-external-button-primary"
                  onClick={() => { void saveAfterExternalDelete(); }}
                  type="button"
                >
                  Save again
                </button>
              )}
              <button className="app-external-button" onClick={() => setExternalChange(null)} type="button">
                Keep current
              </button>
            </div>
          </div>
        )}

        <div
          className="app-document-viewport"
          ref={viewportRef}
          inert={savingCopy}
          data-source-mode={sourceMode || undefined}
        >
          <div className="app-editor" hidden={sourceMode} ref={editorHostRef} />
          {sourceMode && (
            <div className="app-source-shell">
              <Suspense fallback={<div className="app-source-loading">Opening source editor…</div>}>
                <SourceEditor
                  key={documentRevision}
                  markdown={documentSnapshot.markdown}
                  savedView={sourceSession.savedView}
                  syncTarget={sourceSession.syncTarget}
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
        {slashMenu && slashItems.length > 0 && (
          <SlashCommandMenu
            items={slashItems}
            activeIndex={Math.min(slashIndex, slashItems.length - 1)}
            position={slashMenu.position}
            onHover={setSlashIndex}
            onSelect={(item) => runSlashCommandRef.current(item)}
          />
        )}
      </div>
    </section>
  );
});

/** Helper to create a ParkedTab for newly opened, created, recovered, or transferred tabs. */
export function createParkedTab(
  path: string | null,
  markdown: string,
  savedMarkdown = markdown,
  options: Readonly<{ scrollTop?: number; sourceMode?: boolean }> = {},
): ParkedTab {
  return {
    stash: {
      document: createDetachedSnapshot(path, markdown, savedMarkdown),
      history: new DocumentHistory(markdown),
    },
    scrollTop: options.scrollTop ?? 0,
    sourceMode: options.sourceMode ?? false,
  };
}
