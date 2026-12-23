import type { AlertKind } from "markora";
import type { BuiltInThemeId } from "markora/themes";
import type { RecoveryRecord } from "../src/documentSession";
import type { FolderSearchOptions, FolderSearchResult } from "../src/folderSearch";
import type { PaneBounds, PanePlacement } from "../src/paneLayout";
import type { WorkspaceTree } from "../src/workspace";

export type { FolderSearchOptions, FolderSearchResult, PaneBounds, PanePlacement };

export type TransferredTab = Readonly<{
  path: string | null;
  markdown: string;
  savedMarkdown: string;
  untitled: number;
  scrollTop: number;
  sourceMode: boolean;
}>;

export type TransferredPayload = Readonly<{
  tabs: readonly TransferredTab[];
  activeIndex: number;
}>;

export type WindowInitData =
  | Readonly<{ kind: "primary"; startupPath: string | null }>
  | Readonly<{ kind: "blank" }>
  | Readonly<{ kind: "transfer"; payload: TransferredPayload }>;

export type DragThemeColors = Readonly<{
  surface: string;
  text: string;
  accent: string;
  border: string;
}>;

export type DragItemIdentity =
  | Readonly<{ kind: "tab"; paneId: string; tabId: string }>
  | Readonly<{ kind: "pane"; paneId: string }>;

export type DragStartRequest = DragItemIdentity & Readonly<{
  title: string;
  subtitle?: string;
  tabCount: number;
  theme: DragThemeColors;
}>;

export type TabSlotRect = Readonly<{
  id: string;
  left: number;
  right: number;
}>;

export type PaneBarRect = Readonly<{
  paneId: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  viewportRight: number;
  tabs: readonly TabSlotRect[];
  tabCount: number;
}>;

export type PaneBodyRect = Readonly<{
  paneId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tabCount: number;
}>;

export type WindowDragGeometry = Readonly<{
  panes: readonly PaneBodyRect[];
  tabBars: readonly PaneBarRect[];
  totalTabCount: number;
}>;

export type WorkspaceDragVisualState = Readonly<{
  active: boolean;
  isSource: boolean;
  sourcePaneId: string;
  sourceTabId: string | null;
  targetPaneId: string | null;
  beforeTabId: string | null;
  tabBarDrop: boolean;
  scroll: -1 | 0 | 1;
  highlight: PaneBounds | null;
}>;

export type WindowSummary = Readonly<{
  id: number;
  title: string;
}>;

export type LocalDropEvent = Readonly<{
  item: DragItemIdentity;
  placement: PanePlacement;
}>;

export type ExtractTransferRequest = Readonly<{
  requestId: string;
  item: DragItemIdentity;
}>;

export type AcceptTransferRequest = Readonly<{
  transferId: string;
  payload: TransferredPayload;
  placement: PanePlacement;
}>;

export type MoveToWindowRequest = Readonly<{
  targetWindowId: number | null;
  payload: TransferredPayload;
  placement?: PanePlacement;
}>;

export type NativePathMove = Readonly<{ from: string; to: string }>;

export type NativeMoveResult = Readonly<{
  moves: readonly NativePathMove[];
  errors: readonly string[];
}>;

export type NativeTrashResult = Readonly<{
  /** Moved to the OS trash / Recycle Bin. */
  trashed: readonly string[];
  /** Deleted permanently because the trash was unavailable. */
  deletedPermanently: readonly string[];
  errors: readonly string[];
}>;

export type NativeThemeSource = "system" | "light" | "dark";

export type NativeThemeOption = Readonly<{
  id: string;
  label: string;
}>;

export type NativeRecentFile = Readonly<{
  name: string;
  path: string;
}>;

export type NativeMenuState = Readonly<{
  canExport: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canFormat: boolean;
  canInsertAlert?: boolean;
  canInsertMath: boolean;
  canInsertLink: boolean;
  showToolbar: boolean;
  typewriterMode: boolean;
  theme: string;
  themes: readonly NativeThemeOption[];
  recentFiles: readonly NativeRecentFile[];
}>;

export type NativeMenuCommand =
  | Readonly<{ kind: "newDocument" }>
  | Readonly<{ kind: "newWindow" }>
  | Readonly<{ kind: "openDocument" }>
  | Readonly<{ kind: "openFolder" }>
  | Readonly<{ kind: "openRecentFile"; path: string }>
  | Readonly<{ kind: "clearRecentFiles" }>
  | Readonly<{ kind: "quickOpen" }>
  | Readonly<{ kind: "commandPalette" }>
  | Readonly<{ kind: "saveDocument" }>
  | Readonly<{ kind: "saveDocumentAs" }>
  | Readonly<{ kind: "closeTab" }>
  | Readonly<{ kind: "findInFolder" }>
  | Readonly<{ kind: "exportPdf" }>
  | Readonly<{ kind: "exportHtml" }>
  | Readonly<{ kind: "exportDocx" }>
  | Readonly<{ kind: "exportEpub" }>
  | Readonly<{ kind: "exportLatex" }>
  | Readonly<{ kind: "undo" }>
  | Readonly<{ kind: "redo" }>
  | Readonly<{ kind: "find" }>
  | Readonly<{ kind: "copyMarkdown" }>
  | Readonly<{ kind: "pastePlainText" }>
  | Readonly<{ kind: "toggleBold" }>
  | Readonly<{ kind: "toggleItalic" }>
  | Readonly<{ kind: "toggleStrike" }>
  | Readonly<{ kind: "toggleCode" }>
  | Readonly<{ kind: "setParagraph" }>
  | Readonly<{ kind: "setHeading"; level: 1 | 2 | 3 | 4 | 5 | 6 }>
  | Readonly<{ kind: "toggleBlockquote" }>
  | Readonly<{ kind: "setCodeBlock" }>
  | Readonly<{ kind: "toggleBulletList" }>
  | Readonly<{ kind: "toggleOrderedList" }>
  | Readonly<{ kind: "toggleTaskList" }>
  | Readonly<{ kind: "insertAlert"; alertKind: AlertKind }>
  | Readonly<{ kind: "insertTable" }>
  | Readonly<{ kind: "insertHorizontalRule" }>
  | Readonly<{ kind: "insertFrontmatter" }>
  | Readonly<{ kind: "insertMath" }>
  | Readonly<{ kind: "insertLink" }>
  | Readonly<{ kind: "toggleSidebar" }>
  | Readonly<{ kind: "toggleToolbar" }>
  | Readonly<{ kind: "toggleSourceMode" }>
  | Readonly<{ kind: "toggleFocusMode" }>
  | Readonly<{ kind: "toggleTypewriterMode" }>
  | Readonly<{ kind: "splitRight" }>
  | Readonly<{ kind: "splitDown" }>
  | Readonly<{ kind: "toggleZoomPane" }>
  | Readonly<{ kind: "focusNextPane" }>
  | Readonly<{ kind: "focusPreviousPane" }>
  | Readonly<{ kind: "showPreferences" }>
  | Readonly<{ kind: "showShortcuts" }>
  | Readonly<{ kind: "zoomIn" }>
  | Readonly<{ kind: "zoomOut" }>
  | Readonly<{ kind: "zoomReset" }>
  | Readonly<{ kind: "setTheme"; themeId: string }>
  | Readonly<{ kind: "openThemesFolder" }>
  | Readonly<{ kind: "reloadUserThemes" }>
  | Readonly<{ kind: "checkForUpdates" }>;

export type NativeContextMenuItem =
  | Readonly<{ type: "separator" }>
  | Readonly<{
      type: "action";
      id: string;
      label: string;
      shortcut?: string;
      enabled?: boolean;
      checked?: boolean;
    }>
  | Readonly<{
      type: "submenu";
      id: string;
      label: string;
      items: readonly NativeContextMenuItem[];
    }>;

export type NativeMessageBoxOptions = Readonly<{
  type?: "none" | "info" | "error" | "question" | "warning";
  title: string;
  message: string;
  detail?: string;
  buttons: readonly string[];
  defaultId?: number;
  cancelId?: number;
}>;

export type NativeSaveDocumentResult =
  | Readonly<{ status: "saved"; path: string }>
  | Readonly<{ status: "cancelled" }>
  | Readonly<{ status: "conflict"; message: string }>;

export type NativeClipboardContent = Readonly<{
  text: string;
  html?: string;
}>;

export type NativeImageInsertMode = "path" | "copy-assets" | "custom-cli";

export type NativePickedImage = Readonly<{
  path: string;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}>;

export type NativeImageUploadRequest = Readonly<{
  uploadId: string;
  mode: NativeImageInsertMode;
  commandTemplate?: string;
  sourcePath: string | null;
  fileName: string;
  mimeType: string;
  bytes?: Uint8Array;
  documentPath: string | null;
}>;

export type NativeImageUploadResult = Readonly<{
  url: string;
  alt?: string;
  title?: string;
}>;

export type NativeImageUploadOutcome =
  | Readonly<{ ok: true; result: NativeImageUploadResult }>
  | Readonly<{ ok: false; aborted?: boolean; error: string }>;

export type NativeTestUploaderResult =
  | Readonly<{ ok: true; url: string; progressSteps: number }>
  | Readonly<{ ok: false; error: string }>;

export type NativeWindowState = Readonly<{
  title: string;
  dirty: boolean;
  filePath: string | null;
}>;

export type NativeTitleBarOverlay = Readonly<{
  color: string;
  symbolColor: string;
  height?: number;
}>;

export type NativeEditRole = "cut" | "copy" | "paste" | "selectAll";

export type UserThemeDefinition = Readonly<{
  id: string;
  label: string;
  description: string;
  base: BuiltInThemeId;
  swatch: string;
  fileName: string;
  filePath: string;
  css: string;
}>;

export type UserThemesSnapshot = Readonly<{
  directory: string;
  themes: readonly UserThemeDefinition[];
}>;

export type PandocExportFormat = "docx" | "epub" | "latex";

export type PandocDetectResult =
  | Readonly<{ available: true; path: string; version: string }>
  | Readonly<{ available: false; error: string }>;

export type PandocExportRequest = Readonly<{
  format: PandocExportFormat;
  suggestedName: string;
  title: string;
  markdown: string;
  documentPath: string | null;
  pandocPath?: string;
  extraArgs?: string;
}>;

export type PandocExportResult =
  | Readonly<{ status: "exported"; path: string }>
  | Readonly<{ status: "cancelled" }>
  | Readonly<{ status: "error"; error: string; missingPandoc?: boolean }>;

export type UpdateCheckResult =
  | Readonly<{
      status: "available";
      currentVersion: string;
      latestVersion: string;
      tag: string;
      releaseUrl: string;
      downloadUrl: string;
      publishedAt: string | null;
    }>
  | Readonly<{
      status: "up-to-date";
      currentVersion: string;
      latestVersion: string;
    }>
  | Readonly<{
      status: "error";
      currentVersion: string;
      error: string;
    }>;

export type FileAssociationStatus = Readonly<{
  supported: boolean;
  registered: boolean;
  detail: string;
}>;

export type MarkoraDesktopBridge = Readonly<{
  platform: string;
  isMac: boolean;
  appVersion: string;
  isPackaged: boolean;
  getStartupPath: () => string | null;
  getWindowInit: () => WindowInitData;
  notifyWindowReady: () => void;
  newWindow: () => void;
  listOtherWindows: () => Promise<readonly WindowSummary[]>;
  reportDragGeometry: (geometry: WindowDragGeometry) => void;
  startTabDrag: (request: DragStartRequest) => Promise<void>;
  updateTabDragPointer: (clientX: number, clientY: number) => void;
  endTabDrag: (cancel: boolean) => Promise<void>;
  moveToWindow: (request: MoveToWindowRequest) => Promise<boolean>;
  onDragState: (listener: (state: WorkspaceDragVisualState | null) => void) => () => void;
  onRequestGeometry: (listener: () => void) => () => void;
  onCommitLocalDrop: (listener: (event: LocalDropEvent) => void) => () => void;
  onExtractTransfer: (listener: (request: ExtractTransferRequest) => void) => () => void;
  replyExtractTransfer: (requestId: string, payload: TransferredPayload | null) => void;
  onCompleteTransferSource: (listener: (item: DragItemIdentity) => void) => () => void;
  onAcceptTransfer: (listener: (request: AcceptTransferRequest) => void) => () => void;
  replyAcceptTransfer: (transferId: string, ok: boolean) => void;
  getPathForFile: (file: File) => string | null;
  resolveResource: (documentPath: string | null, storedUrl: string) => string;
  showMessageBox: (options: NativeMessageBoxOptions) => Promise<number>;
  showContextMenu: (items: readonly NativeContextMenuItem[], x?: number, y?: number) => Promise<string | null>;
  stageContextMenu: (items: readonly NativeContextMenuItem[], x?: number, y?: number) => Promise<string | null>;
  listDictionaryWords: () => Promise<string[]>;
  addDictionaryWord: (word: string) => Promise<string[]>;
  removeDictionaryWord: (word: string) => Promise<string[]>;
  onDictionaryChanged: (listener: (words: string[]) => void) => () => void;
  clipboardRead: () => Promise<NativeClipboardContent>;
  clipboardWrite: (content: NativeClipboardContent) => Promise<void>;
  openDocument: () => Promise<Readonly<{ path: string; content: string }> | null>;
  readDocument: (filePath: string) => Promise<string>;
  saveDocument: (request: Readonly<{
    path: string | null;
    suggestedName: string;
    content: string;
    assets?: Readonly<{ sourcePath: string; urls: readonly string[] }>;
  }>) => Promise<NativeSaveDocumentResult>;
  restoreDiskBaseline: (filePath: string, content: string | null) => Promise<void>;
  exportHtml: (suggestedName: string, content: string, documentPath?: string | null) => Promise<string | null>;
  exportPdf: (suggestedName: string, documentPath?: string | null) => Promise<string | null>;
  exportImage: (documentPath: string | null, storedUrl: string) => Promise<string>;
  detectPandoc: (customPath?: string) => Promise<PandocDetectResult>;
  exportPandoc: (request: PandocExportRequest) => Promise<PandocExportResult>;
  listUserThemes: () => Promise<UserThemesSnapshot>;
  openThemesFolder: () => Promise<string>;
  reloadUserThemes: () => Promise<UserThemesSnapshot>;
  onUserThemesChanged: (listener: (snapshot: UserThemesSnapshot) => void) => () => void;
  checkForUpdates: () => Promise<UpdateCheckResult>;
  getFileAssociationStatus: () => Promise<FileAssociationStatus>;
  registerFileAssociations: () => Promise<FileAssociationStatus>;
  unregisterFileAssociations: () => Promise<FileAssociationStatus>;
  readRecovery: () => Promise<RecoveryRecord | null>;
  writeRecovery: (snapshot: RecoveryRecord) => Promise<void>;
  openFolder: () => Promise<WorkspaceTree | null>;
  listFolder: (rootPath: string) => Promise<WorkspaceTree | null>;
  createFileInFolder: (directoryPath: string, rawName: string) => Promise<string>;
  createLinkedDocument: (filePath: string, initialContent: string) => Promise<string>;
  createFolder: (directoryPath: string, rawName: string) => Promise<string>;
  renamePath: (fromPath: string, newName: string) => Promise<string>;
  movePaths: (paths: readonly string[], targetDirectory: string) => Promise<NativeMoveResult>;
  trashPaths: (paths: readonly string[]) => Promise<NativeTrashResult>;
  searchFolder: (rootPath: string, options: FolderSearchOptions) => Promise<FolderSearchResult>;
  watchDocument: (filePath: string, listener: (kind: "modified" | "deleted") => void) => () => void;
  chooseImage: () => Promise<NativePickedImage | null>;
  uploadImage: (
    request: NativeImageUploadRequest,
    onProgress?: (progress: number) => void,
  ) => Promise<NativeImageUploadOutcome>;
  cancelImageUpload: (uploadId: string) => void;
  testImageUploader: (commandTemplate: string) => Promise<NativeTestUploaderResult>;
  openExternal: (url: string) => void;
  revealFile: (filePath: string) => void;
  setThemeSource: (source: NativeThemeSource) => void;
  setTitleBarOverlay: (overlay: NativeTitleBarOverlay) => void;
  setWindowState: (state: NativeWindowState) => void;
  editCommand: (role: NativeEditRole) => void;
  requestClose: () => void;
  syncMenu: (state: NativeMenuState) => void;
  onMenuCommand: (listener: (command: NativeMenuCommand) => void) => () => void;
  onOpenPath: (listener: (filePath: string) => void) => () => void;
  onCloseRequest: (listener: () => void) => () => void;
  forceClose: () => void;
}>;

declare global {
  interface Window {
    markoraDesktop?: MarkoraDesktopBridge;
  }
}
