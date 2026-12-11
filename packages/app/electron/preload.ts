import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
  AcceptTransferRequest,
  DragItemIdentity,
  DragStartRequest,
  ExtractTransferRequest,
  LocalDropEvent,
  MarkoraDesktopBridge,
  MoveToWindowRequest,
  NativeClipboardContent,
  NativeContextMenuItem,
  NativeEditRole,
  NativeMenuCommand,
  NativeMenuState,
  NativeMessageBoxOptions,
  NativeThemeSource,
  NativeTitleBarOverlay,
  NativeWindowState,
  PandocExportRequest,
  TransferredPayload,
  UserThemesSnapshot,
  WindowDragGeometry,
  WindowInitData,
  WorkspaceDragVisualState,
} from "./protocol";

function filePathToUrl(filePath: string): string {
  if (filePath.startsWith("\\\\")) {
    const rest = filePath.slice(2).replace(/\\/gu, "/");
    const slash = rest.indexOf("/");
    const host = slash >= 0 ? rest.slice(0, slash) : rest;
    const pathname = slash >= 0 ? rest.slice(slash) : "/";
    const encoded = pathname.split("/").map(segment => encodeURIComponent(segment)).join("/");
    return `file://${host}${encoded}`;
  }
  const normalized = filePath.replace(/\\/gu, "/");
  const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
  const encoded = prefixed
    .split("/")
    .map((segment, index) => (index === 1 && /^[A-Za-z]:$/u.test(segment) ? segment : encodeURIComponent(segment)))
    .join("/");
  return `file://${encoded}`;
}

function toMarkoraFileUrl(fileUrl: string): string {
  if (fileUrl.startsWith("file:///")) return `markora-file://local/${fileUrl.slice("file:///".length)}`;
  if (fileUrl.startsWith("file://")) return `markora-file://${fileUrl.slice("file://".length)}`;
  return fileUrl;
}

function resolveResource(documentPath: string | null, storedUrl: string): string {
  if (/^file:/iu.test(storedUrl)) return toMarkoraFileUrl(storedUrl);
  if (/^[A-Za-z]:[\\/]/u.test(storedUrl) || storedUrl.startsWith("\\\\")) {
    return toMarkoraFileUrl(filePathToUrl(storedUrl));
  }
  if (storedUrl.startsWith("/") && !storedUrl.startsWith("//")) {
    return `markora-file://local${storedUrl}`;
  }
  if (!documentPath || /^(?:[a-z][a-z\d+.-]*:|#)/iu.test(storedUrl)) return storedUrl;
  try {
    return toMarkoraFileUrl(new URL(storedUrl.replace(/\\/gu, "/"), filePathToUrl(documentPath)).href);
  } catch {
    return storedUrl;
  }
}

let nextWatchId = 1;
let nextContextMenuToken = 1;

const appInfo = ipcRenderer.sendSync("markora:getAppInfo") as Readonly<{ version: string; isPackaged: boolean }>;

const bridge: MarkoraDesktopBridge = Object.freeze({
  platform: process.platform,
  isMac: process.platform === "darwin",
  appVersion: appInfo?.version ?? "0.0.0",
  isPackaged: Boolean(appInfo?.isPackaged),

  getStartupPath: () => ipcRenderer.sendSync("markora:getStartupPath") as string | null,

  getWindowInit: () => ipcRenderer.sendSync("markora:getWindowInit") as WindowInitData,

  notifyWindowReady: () => {
    ipcRenderer.send("markora:windowReady");
  },

  newWindow: () => {
    ipcRenderer.send("markora:newWindow");
  },

  listOtherWindows: () =>
    ipcRenderer.invoke("markora:listOtherWindows"),

  reportDragGeometry: (geometry: WindowDragGeometry) => {
    ipcRenderer.send("markora:reportDragGeometry", geometry);
  },

  startTabDrag: (request: DragStartRequest) =>
    ipcRenderer.invoke("markora:startTabDrag", request),

  updateTabDragPointer: (clientX: number, clientY: number) => {
    ipcRenderer.send("markora:updateTabDragPointer", { clientX, clientY });
  },

  endTabDrag: (cancel: boolean) =>
    ipcRenderer.invoke("markora:endTabDrag", { cancel }),

  moveToWindow: (request: MoveToWindowRequest) =>
    ipcRenderer.invoke("markora:moveToWindow", request),

  onDragState: (listener: (state: WorkspaceDragVisualState | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: WorkspaceDragVisualState | null) => listener(state);
    ipcRenderer.on("markora:dragState", handler);
    return () => { ipcRenderer.removeListener("markora:dragState", handler); };
  },

  onRequestGeometry: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on("markora:requestGeometry", handler);
    return () => { ipcRenderer.removeListener("markora:requestGeometry", handler); };
  },

  onCommitLocalDrop: (listener: (event: LocalDropEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: LocalDropEvent) => listener(payload);
    ipcRenderer.on("markora:commitLocalDrop", handler);
    return () => { ipcRenderer.removeListener("markora:commitLocalDrop", handler); };
  },

  onExtractTransfer: (listener: (request: ExtractTransferRequest) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, request: ExtractTransferRequest) => listener(request);
    ipcRenderer.on("markora:extractTransfer", handler);
    return () => { ipcRenderer.removeListener("markora:extractTransfer", handler); };
  },

  replyExtractTransfer: (requestId: string, payload: TransferredPayload | null) => {
    ipcRenderer.send("markora:replyExtractTransfer", { requestId, payload });
  },

  onCompleteTransferSource: (listener: (item: DragItemIdentity) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, item: DragItemIdentity) => listener(item);
    ipcRenderer.on("markora:completeTransferSource", handler);
    return () => { ipcRenderer.removeListener("markora:completeTransferSource", handler); };
  },

  onAcceptTransfer: (listener: (request: AcceptTransferRequest) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, request: AcceptTransferRequest) => listener(request);
    ipcRenderer.on("markora:acceptTransfer", handler);
    return () => { ipcRenderer.removeListener("markora:acceptTransfer", handler); };
  },

  replyAcceptTransfer: (transferId: string, ok: boolean) => {
    ipcRenderer.send("markora:replyAcceptTransfer", { transferId, ok });
  },

  getPathForFile: (file: File) => {
    try {
      const filePath = webUtils.getPathForFile(file);
      return filePath || null;
    } catch {
      return null;
    }
  },

  resolveResource,

  showMessageBox: (options: NativeMessageBoxOptions) =>
    ipcRenderer.invoke("markora:showMessageBox", options),

  showContextMenu: (items: readonly NativeContextMenuItem[], x?: number, y?: number) =>
    ipcRenderer.invoke("markora:showContextMenu", { items, x, y }),

  stageContextMenu: (items: readonly NativeContextMenuItem[], x?: number, y?: number) => {
    const token = nextContextMenuToken++;
    return new Promise<string | null>((resolve) => {
      const onResult = (
        _event: Electron.IpcRendererEvent,
        payload: { token: number; selectedId: string | null },
      ) => {
        if (payload.token !== token) return;
        ipcRenderer.removeListener("markora:stagedContextMenuResult", onResult);
        resolve(payload.selectedId);
      };
      ipcRenderer.on("markora:stagedContextMenuResult", onResult);
      // Synchronous IPC guarantees main holds the staged rich-editor menu before
      // Blink fires Electron's native webContents "context-menu" with spellcheck params.
      ipcRenderer.sendSync("markora:stageContextMenu", { token, items, x, y });
    });
  },

  listDictionaryWords: () =>
    ipcRenderer.invoke("markora:listDictionaryWords"),

  addDictionaryWord: (word: string) =>
    ipcRenderer.invoke("markora:addDictionaryWord", word),

  removeDictionaryWord: (word: string) =>
    ipcRenderer.invoke("markora:removeDictionaryWord", word),

  onDictionaryChanged: (listener: (words: string[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, words: string[]) => listener(words);
    ipcRenderer.on("markora:dictionaryChanged", handler);
    return () => { ipcRenderer.removeListener("markora:dictionaryChanged", handler); };
  },

  clipboardRead: () =>
    ipcRenderer.invoke("markora:clipboardRead"),

  clipboardWrite: (content: NativeClipboardContent) =>
    ipcRenderer.invoke("markora:clipboardWrite", content),

  openDocument: () =>
    ipcRenderer.invoke("markora:openDocument"),

  readDocument: (filePath: string) =>
    ipcRenderer.invoke("markora:readDocument", filePath),

  saveDocument: (request) =>
    ipcRenderer.invoke("markora:saveDocument", request),

  restoreDiskBaseline: (filePath: string, content: string | null) =>
    ipcRenderer.invoke("markora:restoreDiskBaseline", { filePath, content }),

  exportHtml: (suggestedName: string, content: string, documentPath?: string | null) =>
    ipcRenderer.invoke("markora:exportHtml", { suggestedName, content, documentPath }),

  exportPdf: (suggestedName: string, documentPath?: string | null) =>
    ipcRenderer.invoke("markora:exportPdf", { suggestedName, documentPath }),

  exportImage: (documentPath: string | null, storedUrl: string) =>
    ipcRenderer.invoke("markora:exportImage", { documentPath, storedUrl }),

  detectPandoc: (customPath?: string) =>
    ipcRenderer.invoke("markora:detectPandoc", { customPath }),

  exportPandoc: (request: PandocExportRequest) =>
    ipcRenderer.invoke("markora:exportPandoc", request),

  listUserThemes: () =>
    ipcRenderer.invoke("markora:listUserThemes"),

  openThemesFolder: () =>
    ipcRenderer.invoke("markora:openThemesFolder"),

  reloadUserThemes: () =>
    ipcRenderer.invoke("markora:reloadUserThemes"),

  onUserThemesChanged: (listener: (snapshot: UserThemesSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: UserThemesSnapshot) => listener(snapshot);
    ipcRenderer.on("markora:userThemesChanged", handler);
    return () => { ipcRenderer.removeListener("markora:userThemesChanged", handler); };
  },

  checkForUpdates: () =>
    ipcRenderer.invoke("markora:checkForUpdates"),

  getFileAssociationStatus: () =>
    ipcRenderer.invoke("markora:getFileAssociationStatus"),

  registerFileAssociations: () =>
    ipcRenderer.invoke("markora:registerFileAssociations"),

  unregisterFileAssociations: () =>
    ipcRenderer.invoke("markora:unregisterFileAssociations"),

  readRecovery: () =>
    ipcRenderer.invoke("markora:readRecovery"),

  writeRecovery: (snapshot) =>
    ipcRenderer.invoke("markora:writeRecovery", snapshot),

  openFolder: () =>
    ipcRenderer.invoke("markora:openFolder"),

  listFolder: (rootPath: string) =>
    ipcRenderer.invoke("markora:listFolder", rootPath),

  createFileInFolder: (directoryPath: string, rawName: string) =>
    ipcRenderer.invoke("markora:createFileInFolder", { directoryPath, rawName }),

  createLinkedDocument: (filePath: string, initialContent: string) =>
    ipcRenderer.invoke("markora:createLinkedDocument", { filePath, initialContent }),

  createFolder: (directoryPath: string, rawName: string) =>
    ipcRenderer.invoke("markora:createFolder", { directoryPath, rawName }),

  renamePath: (fromPath: string, newName: string) =>
    ipcRenderer.invoke("markora:renamePath", { fromPath, newName }),

  movePaths: (paths, targetDirectory) =>
    ipcRenderer.invoke("markora:movePaths", { paths: [...paths], targetDirectory }),

  trashPaths: (paths) =>
    ipcRenderer.invoke("markora:trashPaths", { paths: [...paths] }),

  searchFolder: (rootPath, options) =>
    ipcRenderer.invoke("markora:searchFolder", { rootPath, options }),

  watchDocument: (filePath: string, listener: (kind: "modified" | "deleted") => void) => {
    const watchId = nextWatchId++;
    const handler = (_event: Electron.IpcRendererEvent, payload: { watchId: number; kind: "modified" | "deleted" }) => {
      if (payload.watchId === watchId) listener(payload.kind);
    };
    ipcRenderer.on("markora:externalChange", handler);
    ipcRenderer.send("markora:watchStart", { watchId, filePath });
    return () => {
      ipcRenderer.removeListener("markora:externalChange", handler);
      ipcRenderer.send("markora:watchStop", { watchId });
    };
  },

  chooseImage: () =>
    ipcRenderer.invoke("markora:chooseImage"),

  uploadImage: async (request, onProgress) => {
    const progressHandler = (_event: Electron.IpcRendererEvent, payload: { uploadId: string; progress: number }) => {
      if (payload.uploadId === request.uploadId) onProgress?.(payload.progress);
    };
    if (onProgress) {
      ipcRenderer.on("markora:imageUploadProgress", progressHandler);
    }
    try {
      return await ipcRenderer.invoke("markora:uploadImage", request);
    } finally {
      if (onProgress) ipcRenderer.removeListener("markora:imageUploadProgress", progressHandler);
    }
  },

  cancelImageUpload: (uploadId: string) => {
    ipcRenderer.send("markora:cancelImageUpload", { uploadId });
  },

  testImageUploader: (commandTemplate: string) =>
    ipcRenderer.invoke("markora:testImageUploader", commandTemplate),

  openExternal: (url: string) => {
    ipcRenderer.send("markora:openExternal", url);
  },

  revealFile: (filePath: string) => {
    ipcRenderer.send("markora:revealFile", filePath);
  },

  setThemeSource: (source: NativeThemeSource) => {
    ipcRenderer.send("markora:setThemeSource", source);
  },

  setTitleBarOverlay: (overlay: NativeTitleBarOverlay) => {
    ipcRenderer.send("markora:setTitleBarOverlay", overlay);
  },

  setWindowState: (state: NativeWindowState) => {
    ipcRenderer.send("markora:setWindowState", state);
  },

  editCommand: (role: NativeEditRole) => {
    ipcRenderer.send("markora:editCommand", role);
  },

  requestClose: () => {
    ipcRenderer.send("markora:requestClose");
  },

  syncMenu: (state: NativeMenuState) => {
    ipcRenderer.send("markora:syncMenu", state);
  },

  onMenuCommand: (listener: (command: NativeMenuCommand) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, command: NativeMenuCommand) => listener(command);
    ipcRenderer.on("markora:menuCommand", handler);
    return () => { ipcRenderer.removeListener("markora:menuCommand", handler); };
  },

  onOpenPath: (listener: (filePath: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, filePath: string) => listener(filePath);
    ipcRenderer.on("markora:openPath", handler);
    return () => { ipcRenderer.removeListener("markora:openPath", handler); };
  },

  onCloseRequest: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on("markora:closeRequest", handler);
    return () => { ipcRenderer.removeListener("markora:closeRequest", handler); };
  },

  forceClose: () => {
    ipcRenderer.send("markora:forceClose");
  },
});

contextBridge.exposeInMainWorld("markoraDesktop", bridge);
