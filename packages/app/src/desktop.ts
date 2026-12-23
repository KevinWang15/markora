import type {
  ContextMenuClipboard,
  ContextMenuContext,
  ContextMenuItem,
  ContextMenuPresentationHandle,
} from "markora-ui";
import type { AlertKind } from "markora";
import type {
  AcceptTransferRequest,
  DragItemIdentity,
  DragStartRequest,
  DragThemeColors,
  ExtractTransferRequest,
  FileAssociationStatus,
  LocalDropEvent,
  MarkoraDesktopBridge,
  MoveToWindowRequest,
  NativeContextMenuItem,
  NativeEditRole,
  NativeImageInsertMode,
  NativeImageUploadResult,
  NativeMenuCommand,
  NativeMessageBoxOptions,
  NativeMoveResult,
  NativeTestUploaderResult,
  NativeThemeSource,
  NativeTitleBarOverlay,
  NativeTrashResult,
  NativeWindowState,
  PandocDetectResult,
  PandocExportFormat,
  PandocExportRequest,
  PandocExportResult,
  PaneBarRect,
  PaneBodyRect,
  TransferredPayload,
  TransferredTab,
  UpdateCheckResult,
  UserThemeDefinition,
  UserThemesSnapshot,
  WindowDragGeometry,
  WindowInitData,
  WindowSummary,
  WorkspaceDragVisualState,
} from "../electron/protocol";
import { searchFiles, type FolderSearchOptions, type FolderSearchResult, type SearchableFile } from "./folderSearch";
import { DocumentConflictError } from "./persistence";
import { parseRecoveryRecord, type RecoveryRecord } from "./documentSession";
import { buildBrowserWorkspaceTree, type WorkspaceTree } from "./workspace";

export type {
  AcceptTransferRequest,
  DragItemIdentity,
  DragStartRequest,
  DragThemeColors,
  ExtractTransferRequest,
  FileAssociationStatus,
  LocalDropEvent,
  MoveToWindowRequest,
  NativeContextMenuItem,
  NativeEditRole,
  NativeImageInsertMode,
  NativeImageUploadResult,
  NativeMessageBoxOptions,
  NativeTestUploaderResult,
  NativeThemeSource,
  NativeTitleBarOverlay,
  NativeWindowState,
  PandocDetectResult,
  PandocExportFormat,
  PandocExportRequest,
  PandocExportResult,
  PaneBarRect,
  PaneBodyRect,
  TransferredPayload,
  TransferredTab,
  UpdateCheckResult,
  UserThemeDefinition,
  UserThemesSnapshot,
  WindowDragGeometry,
  WindowInitData,
  WindowSummary,
  WorkspaceDragVisualState,
};

export type OpenedDocument = Readonly<{
  content: string;
  path: string | null;
}>;

export type UploadImageRequest = Readonly<{
  file: File;
  mode: NativeImageInsertMode;
  commandTemplate?: string;
  documentPath: string | null;
}>;

export type OpenedFolder = Readonly<{
  tree: WorkspaceTree;
  readBrowserFile?: (path: string) => Promise<string>;
}>;

export type DesktopMenuActions = Readonly<{
  newDocument: () => void;
  newWindow: () => void;
  openDocument: () => void;
  openFolder: () => void;
  recentFiles?: readonly Readonly<{ name: string; path: string }>[];
  openRecentFile?: (path: string) => void;
  clearRecentFiles?: () => void;
  quickOpen: () => void;
  commandPalette?: () => void;
  saveDocument: () => void;
  saveDocumentAs: () => void;
  closeTab: () => void;
  findInFolder: () => void;
  exportPdf: () => void;
  exportHtml: () => void;
  exportDocx?: () => void;
  exportEpub?: () => void;
  exportLatex?: () => void;
  canExport: boolean;
  undo: () => void;
  canUndo: boolean;
  redo: () => void;
  canRedo: boolean;
  find: () => void;
  copyMarkdown: () => void;
  pastePlainText: () => void;
  canFormat: boolean;
  toggleBold: () => void;
  toggleItalic: () => void;
  toggleStrike: () => void;
  toggleCode: () => void;
  setParagraph: () => void;
  setHeading: (level: 1 | 2 | 3 | 4 | 5 | 6) => void;
  toggleBlockquote: () => void;
  setCodeBlock: () => void;
  toggleBulletList: () => void;
  toggleOrderedList: () => void;
  toggleTaskList: () => void;
  insertAlert: (kind: AlertKind) => void;
  canInsertAlert?: boolean;
  insertTable: () => void;
  insertHorizontalRule: () => void;
  insertFrontmatter: () => void;
  insertMath: () => void;
  canInsertMath: boolean;
  insertLink: () => void;
  canInsertLink: boolean;
  toggleSidebar: () => void;
  showToolbar: boolean;
  toggleToolbar: () => void;
  toggleSourceMode: () => void;
  toggleFocusMode: () => void;
  typewriterMode: boolean;
  toggleTypewriterMode: () => void;
  splitRight: () => void;
  splitDown: () => void;
  toggleZoomPane: () => void;
  focusNextPane: () => void;
  focusPreviousPane: () => void;
  showPreferences: () => void;
  showShortcuts: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  themes: readonly Readonly<{ id: string; label: string }>[];
  theme: string;
  setTheme: (id: string) => void;
  openThemesFolder?: () => void;
  reloadUserThemes?: () => void;
  checkForUpdates?: () => void;
}>;

function getBridge(): MarkoraDesktopBridge | undefined {
  return window.markoraDesktop;
}

function pickBrowserFile(accept: string) {
  return new Promise<File | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.display = "none";

    let settled = false;
    const finish = (file: File | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(file);
    };
    input.addEventListener("change", () => finish(input.files?.[0] ?? null), { once: true });
    input.addEventListener("cancel", () => finish(null), { once: true });
    document.body.append(input);
    input.click();
  });
}

function pickBrowserFolder() {
  return new Promise<FileList | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.setAttribute("webkitdirectory", "");
    input.multiple = true;
    input.style.display = "none";

    let settled = false;
    const finish = (files: FileList | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => finish(input.files && input.files.length ? input.files : null), { once: true });
    input.addEventListener("cancel", () => finish(null), { once: true });
    document.body.append(input);
    input.click();
  });
}

async function fileAsDataUrl(file: File) {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)), { once: true });
    reader.addEventListener("error", () => reject(reader.error ?? new Error("Could not read image.")), { once: true });
    reader.readAsDataURL(file);
  });
}

function serializeContextMenuItems(items: readonly ContextMenuItem[]): readonly NativeContextMenuItem[] {
  return items.map((item): NativeContextMenuItem => {
    if (item.type === "separator") return { type: "separator" };
    if (item.type === "submenu") {
      return {
        type: "submenu",
        id: item.id,
        label: item.label,
        items: serializeContextMenuItems(item.items),
      };
    }
    return {
      type: "action",
      id: item.id,
      label: item.label,
      ...(item.shortcut ? { shortcut: item.shortcut } : {}),
      ...(item.enabled !== undefined ? { enabled: item.enabled } : {}),
      ...(item.checked !== undefined ? { checked: item.checked } : {}),
    };
  });
}

const pickedFilePaths = new WeakMap<File, string>();
let nextUploadId = 1;

let latestMenuActions: DesktopMenuActions | null = null;
let subscribedMenuBridge: MarkoraDesktopBridge | null = null;
let unsubscribeMenuCommands: (() => void) | null = null;

function dispatchMenuCommand(command: NativeMenuCommand) {
  const actions = latestMenuActions;
  if (!actions) return;
  switch (command.kind) {
    case "newDocument": actions.newDocument(); break;
    case "newWindow": actions.newWindow(); break;
    case "openDocument": actions.openDocument(); break;
    case "openFolder": actions.openFolder(); break;
    case "openRecentFile": actions.openRecentFile?.(command.path); break;
    case "clearRecentFiles": actions.clearRecentFiles?.(); break;
    case "quickOpen": actions.quickOpen(); break;
    case "commandPalette": actions.commandPalette?.(); break;
    case "saveDocument": actions.saveDocument(); break;
    case "saveDocumentAs": actions.saveDocumentAs(); break;
    case "closeTab": actions.closeTab(); break;
    case "findInFolder": actions.findInFolder(); break;
    case "exportPdf": actions.exportPdf(); break;
    case "exportHtml": actions.exportHtml(); break;
    case "exportDocx": actions.exportDocx?.(); break;
    case "exportEpub": actions.exportEpub?.(); break;
    case "exportLatex": actions.exportLatex?.(); break;
    case "undo": actions.undo(); break;
    case "redo": actions.redo(); break;
    case "find": actions.find(); break;
    case "copyMarkdown": actions.copyMarkdown(); break;
    case "pastePlainText": actions.pastePlainText(); break;
    case "toggleBold": actions.toggleBold(); break;
    case "toggleItalic": actions.toggleItalic(); break;
    case "toggleStrike": actions.toggleStrike(); break;
    case "toggleCode": actions.toggleCode(); break;
    case "setParagraph": actions.setParagraph(); break;
    case "setHeading": actions.setHeading(command.level); break;
    case "toggleBlockquote": actions.toggleBlockquote(); break;
    case "setCodeBlock": actions.setCodeBlock(); break;
    case "toggleBulletList": actions.toggleBulletList(); break;
    case "toggleOrderedList": actions.toggleOrderedList(); break;
    case "toggleTaskList": actions.toggleTaskList(); break;
    case "insertAlert": actions.insertAlert(command.alertKind); break;
    case "insertTable": actions.insertTable(); break;
    case "insertHorizontalRule": actions.insertHorizontalRule(); break;
    case "insertFrontmatter": actions.insertFrontmatter(); break;
    case "insertMath": actions.insertMath(); break;
    case "insertLink": actions.insertLink(); break;
    case "toggleSidebar": actions.toggleSidebar(); break;
    case "toggleToolbar": actions.toggleToolbar(); break;
    case "toggleSourceMode": actions.toggleSourceMode(); break;
    case "toggleFocusMode": actions.toggleFocusMode(); break;
    case "toggleTypewriterMode": actions.toggleTypewriterMode(); break;
    case "splitRight": actions.splitRight(); break;
    case "splitDown": actions.splitDown(); break;
    case "toggleZoomPane": actions.toggleZoomPane(); break;
    case "focusNextPane": actions.focusNextPane(); break;
    case "focusPreviousPane": actions.focusPreviousPane(); break;
    case "showPreferences": actions.showPreferences(); break;
    case "showShortcuts": actions.showShortcuts(); break;
    case "zoomIn": actions.zoomIn(); break;
    case "zoomOut": actions.zoomOut(); break;
    case "zoomReset": actions.zoomReset(); break;
    case "setTheme": actions.setTheme(command.themeId); break;
    case "openThemesFolder": actions.openThemesFolder?.(); break;
    case "reloadUserThemes": actions.reloadUserThemes?.(); break;
    case "checkForUpdates": actions.checkForUpdates?.(); break;
  }
}

export const desktop = {
  get isNative(): boolean {
    return Boolean(getBridge());
  },

  get isMac(): boolean {
    return Boolean(getBridge()?.isMac);
  },

  get isWindows(): boolean {
    return getBridge()?.platform === "win32";
  },

  get appVersion(): string {
    return getBridge()?.appVersion ?? "0.0.0";
  },

  get isPackaged(): boolean {
    return Boolean(getBridge()?.isPackaged);
  },

  getPathForFile(file: File): string | null {
    return pickedFilePaths.get(file) ?? getBridge()?.getPathForFile(file) ?? null;
  },

  /** Native clipboard transport; document semantics remain in editor.clipboard. */
  getClipboard(): ContextMenuClipboard | undefined {
    const bridge = getBridge();
    if (!bridge) return undefined;
    return {
      read: () => bridge.clipboardRead(),
      write: (content) => bridge.clipboardWrite(content),
    };
  },

  showContextMenu(items: readonly ContextMenuItem[], x?: number, y?: number): Promise<string | null> | null {
    const bridge = getBridge();
    if (!bridge) return null;
    return bridge.showContextMenu(serializeContextMenuItems(items), x, y);
  },

  /** Present the rich editor's native context menu. For pointer right-clicks in Electron,
   * stages the items and leaves DOM contextmenu un-prevented so Chromium attaches real
   * spellcheck suggestions + "Add to Dictionary" to the same native popup. */
  presentEditorContextMenu(
    items: readonly ContextMenuItem[],
    x?: number,
    y?: number,
    source: ContextMenuContext["source"] = "pointer",
  ): Promise<string | null> | ContextMenuPresentationHandle | null {
    const bridge = getBridge();
    if (!bridge) return null;
    const serialized = serializeContextMenuItems(items);
    if (source === "pointer" && typeof bridge.stageContextMenu === "function") {
      return {
        result: bridge.stageContextMenu(serialized, x, y),
        preventDefault: false,
      };
    }
    return bridge.showContextMenu(serialized, x, y);
  },

  async listDictionaryWords(): Promise<string[]> {
    const bridge = getBridge();
    if (!bridge || typeof bridge.listDictionaryWords !== "function") return [];
    return await bridge.listDictionaryWords();
  },

  async addDictionaryWord(word: string): Promise<string[]> {
    const bridge = getBridge();
    if (!bridge || typeof bridge.addDictionaryWord !== "function") return [];
    return await bridge.addDictionaryWord(word);
  },

  async removeDictionaryWord(word: string): Promise<string[]> {
    const bridge = getBridge();
    if (!bridge || typeof bridge.removeDictionaryWord !== "function") return [];
    return await bridge.removeDictionaryWord(word);
  },

  onDictionaryChanged(listener: (words: string[]) => void): () => void {
    const bridge = getBridge();
    if (!bridge || typeof bridge.onDictionaryChanged !== "function") return () => {};
    return bridge.onDictionaryChanged(listener);
  },

  /** Show a native popup menu built directly from menu specs (file tree, tabs). Resolves
   * to the chosen item id, or null when dismissed; returns null outside the desktop app. */
  popupMenu(items: readonly NativeContextMenuItem[], x?: number, y?: number): Promise<string | null> | null {
    const bridge = getBridge();
    if (!bridge) return null;
    return bridge.showContextMenu(items, x, y);
  },

  showMessageBox(options: NativeMessageBoxOptions): Promise<number> | null {
    const bridge = getBridge();
    if (!bridge) return null;
    return bridge.showMessageBox(options);
  },

  async exportHtml(suggestedName: string, content: string, documentPath?: string | null): Promise<string | null> {
    const bridge = getBridge();
    if (!bridge) {
      const link = document.createElement("a");
      const url = URL.createObjectURL(new Blob([content], { type: "text/html;charset=utf-8" }));
      link.href = url; link.download = suggestedName; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return suggestedName;
    }
    return await bridge.exportHtml(suggestedName, content, documentPath);
  },

  async exportImage(documentPath: string | null, storedUrl: string) {
    const bridge = getBridge();
    if (!bridge) return this.resolveResource(documentPath, storedUrl);
    return await bridge.exportImage(documentPath, storedUrl);
  },

  async exportPdf(suggestedName: string, documentPath?: string | null): Promise<string | null> {
    const bridge = getBridge();
    if (!bridge) { window.print(); return null; }
    return await bridge.exportPdf(suggestedName, documentPath);
  },

  async openDocument(): Promise<OpenedDocument | null> {
    const bridge = getBridge();
    if (bridge) return await bridge.openDocument();
    const file = await pickBrowserFile(".md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain");
    if (!file) return null;
    return { content: await file.text(), path: null };
  },

  async openDroppedDocument(file: File): Promise<OpenedDocument> {
    const bridge = getBridge();
    const path = bridge?.getPathForFile(file) ?? null;
    if (bridge && path) {
      return { content: await bridge.readDocument(path), path };
    }
    return { content: await file.text(), path: null };
  },

  async readDocument(path: string) {
    const bridge = getBridge();
    if (!bridge) throw new Error("Reading a file path requires the desktop app.");
    return await bridge.readDocument(path);
  },

  async saveDocument(
    path: string | null,
    suggestedName: string,
    content: string,
    assets?: { sourcePath: string; urls: readonly string[] },
  ) {
    const bridge = getBridge();
    if (!bridge) {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
      link.download = suggestedName;
      link.click();
      URL.revokeObjectURL(link.href);
      return null;
    }
    const result = await bridge.saveDocument({ path, suggestedName, content, assets });
    if (result.status === "cancelled") return null;
    if (result.status === "conflict") throw new DocumentConflictError();
    return result.path;
  },

  async readRecovery(): Promise<RecoveryRecord | null> {
    const bridge = getBridge();
    if (bridge) return await bridge.readRecovery();
    const source = localStorage.getItem("markora-app.recovery");
    if (!source) return null;
    return parseRecoveryRecord(JSON.parse(source));
  },

  async writeRecovery(snapshot: RecoveryRecord) {
    const bridge = getBridge();
    if (bridge) {
      await bridge.writeRecovery(snapshot);
    } else {
      localStorage.setItem("markora-app.recovery", JSON.stringify(snapshot));
    }
  },

  restoreDiskBaseline(path: string, content: string | null) {
    void getBridge()?.restoreDiskBaseline(path, content);
  },

  async openFolder(): Promise<OpenedFolder | null> {
    const bridge = getBridge();
    if (bridge) {
      const tree = await bridge.openFolder();
      return tree ? { tree } : null;
    }
    const files = await pickBrowserFolder();
    if (!files || !files.length) return null;
    const entries = Array.from(files).map((file) => ({
      file,
      name: file.name,
      relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
    const firstPath = entries[0]?.relativePath ?? "Folder";
    const rootName = firstPath.includes("/") ? firstPath.split("/")[0] : "Folder";
    const fileMap = new Map(entries.map((entry) => [entry.relativePath, entry.file]));
    return {
      tree: buildBrowserWorkspaceTree(entries, rootName),
      readBrowserFile: async (relativePath: string) => {
        const picked = fileMap.get(relativePath);
        if (!picked) throw new Error(`Could not read ${relativePath}.`);
        return await picked.text();
      },
    };
  },

  async listFolder(rootPath: string): Promise<WorkspaceTree | null> {
    const bridge = getBridge();
    if (!bridge) return null;
    return await bridge.listFolder(rootPath);
  },

  async createFileInFolder(directoryPath: string, rawName: string): Promise<string> {
    const bridge = getBridge();
    if (!bridge) throw new Error("Creating files on disk requires the desktop app.");
    return await bridge.createFileInFolder(directoryPath, rawName);
  },

  async createLinkedDocument(filePath: string, initialContent: string): Promise<string> {
    const bridge = getBridge();
    if (!bridge) throw new Error("Creating linked documents requires the desktop app.");
    return await bridge.createLinkedDocument(filePath, initialContent);
  },

  async createFolder(directoryPath: string, rawName: string): Promise<string> {
    const bridge = getBridge();
    if (!bridge) throw new Error("Creating folders requires the desktop app.");
    return await bridge.createFolder(directoryPath, rawName);
  },

  async renamePath(fromPath: string, newName: string): Promise<string> {
    const bridge = getBridge();
    if (!bridge) throw new Error("Renaming files requires the desktop app.");
    return await bridge.renamePath(fromPath, newName);
  },

  async movePaths(paths: readonly string[], targetDirectory: string): Promise<NativeMoveResult> {
    const bridge = getBridge();
    if (!bridge) throw new Error("Moving files requires the desktop app.");
    return await bridge.movePaths(paths, targetDirectory);
  },

  async trashPaths(paths: readonly string[]): Promise<NativeTrashResult> {
    const bridge = getBridge();
    if (!bridge) throw new Error("Deleting files requires the desktop app.");
    return await bridge.trashPaths(paths);
  },

  /** Search Markdown files under a folder. The browser build searches the files picked
   * with "Open folder" through the supplied reader. */
  async searchFolder(
    rootPath: string,
    options: FolderSearchOptions,
    browser?: Readonly<{ files: readonly SearchableFile[]; read: (path: string) => Promise<string> }>,
  ): Promise<FolderSearchResult> {
    const bridge = getBridge();
    if (bridge) return await bridge.searchFolder(rootPath, options);
    if (!browser) return { files: [], totalMatches: 0, searchedFiles: 0, truncated: false };
    return await searchFiles(browser.files, browser.read, options);
  },

  parentDirectory(filePath: string): string | null {
    const trimmed = filePath.replace(/[\\/]+$/u, "");
    const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
    if (index < 0) return null;
    if (index === 0) return "/";
    if (index === 2 && /^[A-Za-z]:/u.test(trimmed)) return `${trimmed.slice(0, 2)}\\`;
    return trimmed.slice(0, index);
  },

  watchDocument(filePath: string, onExternalChange: (kind: "modified" | "deleted") => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.watchDocument(filePath, onExternalChange);
  },

  async chooseImage(): Promise<File | null> {
    const bridge = getBridge();
    if (bridge) {
      const picked = await bridge.chooseImage();
      if (!picked) return null;
      const bytes = new Uint8Array(picked.bytes);
      const file = new File([bytes], picked.name, { type: picked.mimeType });
      pickedFilePaths.set(file, picked.path);
      return file;
    }
    return await pickBrowserFile("image/png,image/jpeg,image/gif,image/webp,image/svg+xml");
  },

  async uploadImage(
    request: UploadImageRequest,
    options?: Readonly<{ onProgress?: (progress: number) => void; signal?: AbortSignal }>,
  ): Promise<NativeImageUploadResult> {
    const bridge = getBridge();
    if (bridge) {
      if (options?.signal?.aborted) {
        throw new DOMException("Image upload cancelled.", "AbortError");
      }
      const uploadId = `img-${nextUploadId++}`;
      const sourcePath = this.getPathForFile(request.file);
      const bytes = sourcePath ? undefined : new Uint8Array(await request.file.arrayBuffer());
      if (options?.signal?.aborted) {
        throw new DOMException("Image upload cancelled.", "AbortError");
      }
      const onAbort = () => {
        bridge.cancelImageUpload(uploadId);
      };
      options?.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const outcome = await bridge.uploadImage(
          {
            uploadId,
            mode: request.mode,
            commandTemplate: request.commandTemplate,
            sourcePath,
            fileName: request.file.name || "image.png",
            mimeType: request.file.type || "image/png",
            bytes,
            documentPath: request.documentPath,
          },
          options?.onProgress,
        );
        if (!outcome.ok) {
          if (outcome.aborted) throw new DOMException(outcome.error || "Image upload cancelled.", "AbortError");
          throw new Error(outcome.error || "Image upload failed.");
        }
        return outcome.result;
      } finally {
        options?.signal?.removeEventListener("abort", onAbort);
      }
    }
    if (request.mode === "custom-cli") {
      throw new Error("Custom image uploader commands require the desktop app.");
    }
    return { url: await fileAsDataUrl(request.file) };
  },

  async testImageUploader(commandTemplate: string): Promise<NativeTestUploaderResult> {
    const bridge = getBridge();
    if (!bridge) {
      return { ok: false, error: "Custom image uploader commands require the desktop app." };
    }
    return await bridge.testImageUploader(commandTemplate);
  },

  resolveResource(documentPath: string | null, storedUrl: string) {
    const bridge = getBridge();
    if (!bridge) return storedUrl;
    return bridge.resolveResource(documentPath, storedUrl);
  },

  openExternal(url: string) {
    const bridge = getBridge();
    if (bridge) bridge.openExternal(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  },

  revealFile(path: string) {
    getBridge()?.revealFile(path);
  },

  getStartupPath() {
    return getBridge()?.getStartupPath() ?? null;
  },

  getWindowInit(): WindowInitData {
    return getBridge()?.getWindowInit() ?? { kind: "primary", startupPath: null };
  },

  notifyWindowReady() {
    getBridge()?.notifyWindowReady();
  },

  newWindow() {
    getBridge()?.newWindow();
  },

  async listOtherWindows(): Promise<readonly WindowSummary[]> {
    const bridge = getBridge();
    if (!bridge) return [];
    return await bridge.listOtherWindows();
  },

  reportDragGeometry(geometry: WindowDragGeometry) {
    getBridge()?.reportDragGeometry(geometry);
  },

  async startTabDrag(request: DragStartRequest) {
    await getBridge()?.startTabDrag(request);
  },

  updateTabDragPointer(clientX: number, clientY: number) {
    getBridge()?.updateTabDragPointer(clientX, clientY);
  },

  async endTabDrag(cancel: boolean) {
    await getBridge()?.endTabDrag(cancel);
  },

  async moveToWindow(request: MoveToWindowRequest): Promise<boolean> {
    const bridge = getBridge();
    if (!bridge) return false;
    return await bridge.moveToWindow(request);
  },

  onDragState(listener: (state: WorkspaceDragVisualState | null) => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.onDragState(listener);
  },

  onRequestGeometry(listener: () => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.onRequestGeometry(listener);
  },

  onCommitLocalDrop(listener: (event: LocalDropEvent) => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.onCommitLocalDrop(listener);
  },

  onExtractTransfer(listener: (request: ExtractTransferRequest) => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.onExtractTransfer(listener);
  },

  replyExtractTransfer(requestId: string, payload: TransferredPayload | null) {
    getBridge()?.replyExtractTransfer(requestId, payload);
  },

  onCompleteTransferSource(listener: (item: DragItemIdentity) => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.onCompleteTransferSource(listener);
  },

  onAcceptTransfer(listener: (request: AcceptTransferRequest) => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.onAcceptTransfer(listener);
  },

  replyAcceptTransfer(transferId: string, ok: boolean) {
    getBridge()?.replyAcceptTransfer(transferId, ok);
  },

  onOpenPath(listener: (path: string) => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.onOpenPath(listener);
  },

  async detectPandoc(customPath?: string): Promise<PandocDetectResult> {
    const bridge = getBridge();
    if (!bridge) {
      return { available: false, error: "Pandoc export is available in the desktop app." };
    }
    return await bridge.detectPandoc(customPath);
  },

  async exportPandoc(request: PandocExportRequest): Promise<PandocExportResult> {
    const bridge = getBridge();
    if (!bridge) {
      return { status: "error", error: "Pandoc export is available in the desktop app." };
    }
    return await bridge.exportPandoc(request);
  },

  async listUserThemes(): Promise<UserThemesSnapshot> {
    const bridge = getBridge();
    if (!bridge) return { directory: "", themes: [] };
    return await bridge.listUserThemes();
  },

  async openThemesFolder(): Promise<string | null> {
    const bridge = getBridge();
    if (!bridge) return null;
    return await bridge.openThemesFolder();
  },

  async reloadUserThemes(): Promise<UserThemesSnapshot> {
    const bridge = getBridge();
    if (!bridge) return { directory: "", themes: [] };
    return await bridge.reloadUserThemes();
  },

  onUserThemesChanged(listener: (snapshot: UserThemesSnapshot) => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.onUserThemesChanged(listener);
  },

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const bridge = getBridge();
    if (!bridge) {
      return { status: "error", currentVersion: "0.0.0", error: "Update checks are available in the desktop app." };
    }
    return await bridge.checkForUpdates();
  },

  async getFileAssociationStatus(): Promise<FileAssociationStatus> {
    const bridge = getBridge();
    if (!bridge) {
      return { supported: false, registered: false, detail: "File associations are managed by the desktop app." };
    }
    return await bridge.getFileAssociationStatus();
  },

  async registerFileAssociations(): Promise<FileAssociationStatus> {
    const bridge = getBridge();
    if (!bridge) {
      return { supported: false, registered: false, detail: "File associations are managed by the desktop app." };
    }
    return await bridge.registerFileAssociations();
  },

  async unregisterFileAssociations(): Promise<FileAssociationStatus> {
    const bridge = getBridge();
    if (!bridge) {
      return { supported: false, registered: false, detail: "File associations are managed by the desktop app." };
    }
    return await bridge.unregisterFileAssociations();
  },

  setThemeSource(source: NativeThemeSource) {
    getBridge()?.setThemeSource(source);
  },

  setTitleBarOverlay(overlay: NativeTitleBarOverlay) {
    getBridge()?.setTitleBarOverlay(overlay);
  },

  editCommand(role: NativeEditRole) {
    getBridge()?.editCommand(role);
  },

  requestClose() {
    getBridge()?.requestClose();
  },

  setWindowState(state: NativeWindowState) {
    document.title = state.title;
    getBridge()?.setWindowState(state);
  },

  installCloseHandler(handler: () => void) {
    const bridge = getBridge();
    if (!bridge) return () => undefined;
    return bridge.onCloseRequest(handler);
  },

  forceClose() {
    getBridge()?.forceClose();
  },

  installMenu(actions: DesktopMenuActions) {
    const bridge = getBridge();
    if (!bridge) return;
    latestMenuActions = actions;
    if (subscribedMenuBridge !== bridge) {
      unsubscribeMenuCommands?.();
      subscribedMenuBridge = bridge;
      unsubscribeMenuCommands = bridge.onMenuCommand(dispatchMenuCommand);
    }
    bridge.syncMenu({
      canExport: actions.canExport,
      canUndo: actions.canUndo,
      canRedo: actions.canRedo,
      canFormat: actions.canFormat,
      canInsertAlert: actions.canInsertAlert ?? actions.canFormat,
      canInsertMath: actions.canInsertMath,
      canInsertLink: actions.canInsertLink,
      showToolbar: actions.showToolbar,
      typewriterMode: actions.typewriterMode,
      theme: actions.theme,
      themes: actions.themes,
      recentFiles: actions.recentFiles ?? [],
    });
  },
};
