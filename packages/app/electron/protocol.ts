import type { AlertKind } from "markora-extension-alerts";
import type { RecoveryRecord } from "../src/documentSession";
import type { FolderSearchOptions, FolderSearchResult } from "../src/folderSearch";
import type { WorkspaceTree } from "../src/workspace";

export type { FolderSearchOptions, FolderSearchResult };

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

export type NativeMenuState = Readonly<{
  canExport: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canFormat: boolean;
  canInsertMath: boolean;
  canInsertLink: boolean;
  typewriterMode: boolean;
  theme: string;
  themes: readonly NativeThemeOption[];
}>;

export type NativeMenuCommand =
  | Readonly<{ kind: "newDocument" }>
  | Readonly<{ kind: "openDocument" }>
  | Readonly<{ kind: "openFolder" }>
  | Readonly<{ kind: "quickOpen" }>
  | Readonly<{ kind: "saveDocument" }>
  | Readonly<{ kind: "saveDocumentAs" }>
  | Readonly<{ kind: "closeTab" }>
  | Readonly<{ kind: "findInFolder" }>
  | Readonly<{ kind: "exportPdf" }>
  | Readonly<{ kind: "exportHtml" }>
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
  | Readonly<{ kind: "toggleSourceMode" }>
  | Readonly<{ kind: "toggleFocusMode" }>
  | Readonly<{ kind: "toggleTypewriterMode" }>
  | Readonly<{ kind: "showPreferences" }>
  | Readonly<{ kind: "showShortcuts" }>
  | Readonly<{ kind: "zoomIn" }>
  | Readonly<{ kind: "zoomOut" }>
  | Readonly<{ kind: "zoomReset" }>
  | Readonly<{ kind: "setTheme"; themeId: string }>;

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

export type MarkoraDesktopBridge = Readonly<{
  platform: string;
  isMac: boolean;
  getStartupPath: () => string | null;
  getPathForFile: (file: File) => string | null;
  resolveResource: (documentPath: string | null, storedUrl: string) => string;
  showMessageBox: (options: NativeMessageBoxOptions) => Promise<number>;
  showContextMenu: (items: readonly NativeContextMenuItem[], x?: number, y?: number) => Promise<string | null>;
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
  exportHtml: (suggestedName: string, content: string) => Promise<boolean>;
  exportPdf: (suggestedName: string) => Promise<boolean>;
  exportImage: (documentPath: string | null, storedUrl: string) => Promise<string>;
  readRecovery: () => Promise<RecoveryRecord | null>;
  writeRecovery: (snapshot: RecoveryRecord) => Promise<void>;
  openFolder: () => Promise<WorkspaceTree | null>;
  listFolder: (rootPath: string) => Promise<WorkspaceTree | null>;
  createFileInFolder: (directoryPath: string, rawName: string) => Promise<string>;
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
