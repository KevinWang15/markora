import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem as ElectronClipboardItem,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  protocol,
  screen,
  session,
  shell,
  type MenuItemConstructorOptions,
  type Point,
  type WebContents,
} from "electron";
import { parseRecoveryRecord, type RecoveredTab, type RecoveryRecord } from "../src/documentSession";
import type { PanePlacement } from "../src/paneLayout";
import { extractOpenPath } from "../src/markdownPath";
import {
  atomicWrite,
  copyRelativeImages,
  DocumentConflictError,
  isMissingFile,
  readIfPresent,
  saveFile,
} from "../src/persistence";
import { normalizeNewMarkdownFileName, scanWorkspaceFolder } from "../src/workspace";
import { searchFiles } from "../src/folderSearch";
import { isSameOrInside, remapMovedPath, topLevelPaths, validateEntryName } from "../src/pathOperations";
import { runCustomImageUploader } from "./imageUploader";
import {
  getFileAssociationStatus,
  registerWindowsFileAssociations,
  unregisterWindowsFileAssociations,
} from "./fileAssociations";
import {
  buildApplicationMenuTemplate,
  buildContextMenuTemplate,
  FORMAT_MENU_ITEM_IDS,
} from "./menuModel";
import { detectPandoc, PANDOC_FORMAT_META, runPandocExport } from "./pandocExport";
import { checkForAppUpdate } from "./updateChecker";
import {
  ensureUserThemesDirectory,
  loadUserThemesFromDirectory,
  watchUserThemesDirectory,
} from "./userThemes";
import { WorkspaceDragController, type DragTargetWindow } from "./workspaceDrag";
import type {
  DragItemIdentity,
  DragStartRequest,
  MoveToWindowRequest,
  NativeClipboardContent,
  NativeContextMenuItem,
  NativeEditRole,
  NativeImageUploadRequest,
  NativeImageUploadResult,
  NativeMenuCommand,
  NativeMenuState,
  NativeMessageBoxOptions,
  NativeMoveResult,
  NativePathMove,
  NativeSaveDocumentResult,
  NativeTestUploaderResult,
  NativeThemeSource,
  NativeTitleBarOverlay,
  NativeTrashResult,
  NativeWindowState,
  PandocDetectResult,
  PandocExportRequest,
  PandocExportResult,
  FolderSearchOptions,
  FolderSearchResult,
  TransferredPayload,
  UpdateCheckResult,
  UserThemesSnapshot,
  FileAssociationStatus,
  WindowDragGeometry,
  WindowInitData,
  WindowSummary,
  WorkspaceDragVisualState,
} from "./protocol";

const IMAGE_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

const MIME_TO_EXTENSION: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
};

// Minimal valid 1x1 transparent PNG used for Preferences -> Images -> Test uploader.
const TEST_UPLOADER_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function encodeRelativeUrl(relativePath: string): string {
  return relativePath
    .replace(/\\/gu, "/")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function extensionForImage(fileName: string, mimeType: string, sourcePath: string | null): string {
  const fromPath = sourcePath ? path.extname(sourcePath).toLowerCase() : "";
  if (fromPath && fromPath in IMAGE_MIME_TYPES) return fromPath;
  const fromName = path.extname(fileName).toLowerCase();
  if (fromName && fromName in IMAGE_MIME_TYPES) return fromName;
  return MIME_TO_EXTENSION[mimeType.toLowerCase()] ?? ".png";
}

function timestampSlug(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

async function writeUniqueImageFile(
  directory: string,
  fileName: string,
  extension: string,
  sourcePath: string | null,
  bytes?: Uint8Array,
): Promise<string> {
  await fs.mkdir(directory, { recursive: true });
  const baseName = sourcePath ? path.basename(sourcePath, path.extname(sourcePath)) : path.basename(fileName, path.extname(fileName));
  let stem = baseName
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  if (!stem || /^image$/iu.test(stem)) {
    stem = `image-${timestampSlug()}`;
  }

  let destination = path.join(directory, `${stem}${extension}`);
  let counter = 2;
  while (true) {
    try {
      await fs.access(destination);
      destination = path.join(directory, `${stem}-${counter}${extension}`);
      counter += 1;
    } catch {
      break;
    }
  }

  if (sourcePath) {
    await fs.copyFile(sourcePath, destination);
  } else if (bytes) {
    await fs.writeFile(destination, bytes);
  } else {
    throw new Error("No image file or bytes were provided.");
  }
  return destination;
}

const activeImageUploads = new Map<string, AbortController>();

const APP_MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ...IMAGE_MIME_TYPES,
};

const APP_ORIGIN = "markora-app://app";
const APP_INDEX_URL = `${APP_ORIGIN}/index.html`;

const SAFE_EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

// Register privileged schemes before app readiness so Markora has a real secure
// origin (enabling sandboxed PlantUML srcdoc iframes, Web Workers, and localStorage)
// while serving local document images through a strict image-only protocol.
protocol.registerSchemesAsPrivileged([
  {
    scheme: "markora-app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
  {
    scheme: "markora-file",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
    },
  },
]);

function resolveCliDocumentPath(argv: readonly string[], workingDirectory: string): string | null {
  const raw = extractOpenPath(argv);
  if (!raw) return null;
  return path.isAbsolute(raw) ? raw : path.resolve(workingDirectory, raw);
}

app.setName("Markora");
if (process.platform === "win32") {
  app.setAppUserModelId("app.markora.desktop");
}

let pendingStartupPath: string | null = resolveCliDocumentPath(
  process.argv.slice(app.isPackaged ? 1 : 2),
  process.cwd(),
);

const diskBaselines = new Map<string, string | null>();
const inFlightSaves = new Set<string>();

type ActiveWatcher = {
  filePath: string;
  watcher: fsSync.FSWatcher | null;
  timer: ReturnType<typeof setTimeout> | null;
  check: () => Promise<void>;
  schedule: () => void;
  dispose: () => void;
};

class ManagedWindow implements DragTargetWindow {
  readonly id: number;
  readonly browserWindow: BrowserWindow;
  readonly initData: WindowInitData;
  readonly watchers = new Map<number, ActiveWatcher>();
  readonly openChildWindows = new Set<BrowserWindow>();
  rendererLoaded = false;
  windowReady = false;
  forceClosing = false;
  geometry: WindowDragGeometry | null = null;
  lastMenuState: NativeMenuState | null = null;
  recovery: RecoveryRecord | null = null;
  private readyResolvers: (() => void)[] = [];

  constructor(browserWindow: BrowserWindow, initData: WindowInitData) {
    this.id = browserWindow.id;
    this.browserWindow = browserWindow;
    this.initData = initData;
  }

  send(channel: string, ...args: unknown[]) {
    if (this.browserWindow.isDestroyed()) return;
    this.browserWindow.webContents.send(channel, ...args);
  }

  sendDragState(state: WorkspaceDragVisualState | null) {
    this.send("markora:dragState", state);
  }

  requestGeometry() {
    this.send("markora:requestGeometry");
  }

  markReady() {
    this.windowReady = true;
    const list = this.readyResolvers;
    this.readyResolvers = [];
    for (const resolve of list) resolve();
  }

  waitUntilReady(timeoutMs = 5000): Promise<boolean> {
    if (this.windowReady) return Promise.resolve(true);
    if (this.browserWindow.isDestroyed()) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.readyResolvers = this.readyResolvers.filter((fn) => fn !== onReady);
        resolve(false);
      }, timeoutMs);
      const onReady = () => {
        clearTimeout(timer);
        resolve(true);
      };
      this.readyResolvers.push(onReady);
    });
  }

  disposeWatchers() {
    for (const entry of this.watchers.values()) entry.dispose();
    this.watchers.clear();
  }
}

const MAX_WINDOWS = 16;
const managedWindows = new Map<number, ManagedWindow>();
let recentWindowIds: number[] = [];

const pendingExtracts = new Map<string, (payload: TransferredPayload | null) => void>();
const pendingAccepts = new Map<string, (ok: boolean) => void>();
let transferSeq = 1;

function managedForWebContents(contents: WebContents | null | undefined): ManagedWindow | null {
  if (!contents) return null;
  const bw = BrowserWindow.fromWebContents(contents);
  return bw ? managedWindows.get(bw.id) ?? null : null;
}

function getCurrentWindow(): ManagedWindow | null {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused) {
    const match = managedWindows.get(focused.id);
    if (match && !match.browserWindow.isDestroyed()) return match;
  }
  for (const id of recentWindowIds) {
    const match = managedWindows.get(id);
    if (match && !match.browserWindow.isDestroyed()) return match;
  }
  for (const match of managedWindows.values()) {
    if (!match.browserWindow.isDestroyed()) return match;
  }
  return null;
}

function orderedWindows(): ManagedWindow[] {
  const result: ManagedWindow[] = [];
  const seen = new Set<number>();
  for (const id of recentWindowIds) {
    const win = managedWindows.get(id);
    if (win && !win.browserWindow.isDestroyed()) {
      result.push(win);
      seen.add(id);
    }
  }
  for (const win of managedWindows.values()) {
    if (!seen.has(win.id) && !win.browserWindow.isDestroyed()) result.push(win);
  }
  return result;
}

let installedMenu: Menu | null = null;
let installedMenuStructureKey = "";
let lastMenuState: NativeMenuState | null = null;

function sendMenuCommand(command: NativeMenuCommand) {
  const target = getCurrentWindow();
  if (!target) {
    if (command.kind === "newWindow" || command.kind === "newDocument") {
      createMainWindow({ kind: "blank" });
    }
    return;
  }
  if (command.kind === "newWindow") {
    createNewBlankWindow(target.browserWindow);
    return;
  }
  target.send("markora:menuCommand", command);
}

function deliverOpenPath(filePath: string) {
  const target = getCurrentWindow();
  if (!target || !target.rendererLoaded) {
    pendingStartupPath = filePath;
    if (!target && app.isReady()) {
      createMainWindow({ kind: "primary", startupPath: filePath });
    }
    return;
  }
  if (target.browserWindow.isMinimized()) target.browserWindow.restore();
  target.browserWindow.focus();
  target.send("markora:openPath", filePath);
}

function openSafeExternal(rawUrl: string) {
  try {
    const parsed = new URL(rawUrl);
    if (!SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol)) return;
    void shell.openExternal(parsed.href);
  } catch {
    // Ignore malformed URLs.
  }
}

function syncApplicationMenu(state: NativeMenuState) {
  // On Windows and Linux, Markora renders its menubar cleanly inside the integrated
  // web titlebar (avoiding Chromium Views' Windows MenuBar 1px border artifact).
  // macOS keeps its native top-of-screen application menubar.
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return;
  }
  const structureKey = [
    state.themes.map((t) => `${t.id}:${t.label}`).join("\0"),
    state.recentFiles.map((f) => `${f.name}:${f.path}`).join("\0"),
  ].join("\u0001");
  if (installedMenu && installedMenuStructureKey === structureKey && lastMenuState) {
    const prev = lastMenuState;
    const setEnabled = (id: string, enabled: boolean) => {
      const item = installedMenu!.getMenuItemById(id);
      if (item) item.enabled = enabled;
    };
    const setChecked = (id: string, checked: boolean) => {
      const item = installedMenu!.getMenuItemById(id);
      if (item) item.checked = checked;
    };
    if (state.canUndo !== prev.canUndo) setEnabled("edit.undo", state.canUndo);
    if (state.canRedo !== prev.canRedo) setEnabled("edit.redo", state.canRedo);
    if (state.canExport !== prev.canExport) {
      setEnabled("export.pdf", state.canExport);
      setEnabled("export.html", state.canExport);
      setEnabled("export.docx", state.canExport);
      setEnabled("export.epub", state.canExport);
      setEnabled("export.latex", state.canExport);
    }
    if (state.canFormat !== prev.canFormat) {
      for (const id of FORMAT_MENU_ITEM_IDS) setEnabled(id, state.canFormat);
    }
    if (state.canInsertMath !== prev.canInsertMath) setEnabled("insert.math", state.canInsertMath);
    if (state.canInsertLink !== prev.canInsertLink) setEnabled("insert.link", state.canInsertLink);
    if (state.showToolbar !== prev.showToolbar) setChecked("view.toolbar", state.showToolbar);
    if (state.typewriterMode !== prev.typewriterMode) setChecked("view.typewriter", state.typewriterMode);
    if (state.theme !== prev.theme) {
      setChecked(`theme.${prev.theme}`, false);
      setChecked(`theme.${state.theme}`, true);
    }
    lastMenuState = state;
    return;
  }

  const template = buildApplicationMenuTemplate(state, process.platform === "darwin", sendMenuCommand);
  installedMenu = Menu.buildFromTemplate(template);
  installedMenuStructureKey = structureKey;
  lastMenuState = state;
  Menu.setApplicationMenu(installedMenu);
}

/** End-to-end test hook: when MARKORA_E2E_NATIVE_QUEUE names a JSON file, native message
 * boxes and popup menus are answered from its `responses` queue (and logged to `log`)
 * instead of blocking on OS UI that automation cannot click. Unset in normal runs. */
const E2E_NATIVE_QUEUE = process.env.MARKORA_E2E_NATIVE_QUEUE || null;
async function takeE2eNativeResponse(kind: "dialog" | "menu" | "saveDialog", detail: unknown) {
  if (!E2E_NATIVE_QUEUE) return { handled: false as const };
  let state: { responses: unknown[]; log: unknown[] } = { responses: [], log: [] };
  try { state = JSON.parse(await fs.readFile(E2E_NATIVE_QUEUE, "utf8")); } catch { /* start empty */ }
  state.log = Array.isArray(state.log) ? state.log : [];
  state.responses = Array.isArray(state.responses) ? state.responses : [];
  state.log.push({ kind, detail });
  const value = state.responses.shift();
  await fs.writeFile(E2E_NATIVE_QUEUE, JSON.stringify(state));
  return { handled: true as const, value };
}

function positionWindowAtPoint(target: BrowserWindow, source: BrowserWindow | null, point?: Point) {
  const previous = source && !source.isDestroyed() ? source.getBounds() : { x: 100, y: 100, width: 1180, height: 820 };
  const anchor = point ?? { x: previous.x + 36, y: previous.y + 36 };
  const area = screen.getDisplayNearestPoint(anchor).workArea;
  const width = Math.min(previous.width, area.width);
  const height = Math.min(previous.height, area.height);
  if (target.isMaximized()) target.unmaximize();
  target.setBounds({
    width,
    height,
    x: Math.round(Math.max(area.x, Math.min(area.x + area.width - width, anchor.x - (point ? 120 : 0)))),
    y: Math.round(Math.max(area.y, Math.min(area.y + area.height - height, anchor.y - (point ? 24 : 0)))),
  });
}

function createNewBlankWindow(source: BrowserWindow | null): ManagedWindow | null {
  if (managedWindows.size >= MAX_WINDOWS) return null;
  const created = createMainWindow({ kind: "blank" });
  if (source && !source.isDestroyed()) {
    positionWindowAtPoint(created.browserWindow, source);
  }
  return created;
}

function requestExtractFromWindow(source: ManagedWindow, item: DragItemIdentity): Promise<TransferredPayload | null> {
  if (source.browserWindow.isDestroyed()) return Promise.resolve(null);
  const requestId = `extract-${transferSeq++}`;
  return new Promise<TransferredPayload | null>((resolve) => {
    const timer = setTimeout(() => {
      pendingExtracts.delete(requestId);
      resolve(null);
    }, 3000);
    pendingExtracts.set(requestId, (payload) => {
      clearTimeout(timer);
      pendingExtracts.delete(requestId);
      resolve(payload);
    });
    source.send("markora:extractTransfer", { requestId, item });
  });
}

function requestAcceptInWindow(
  target: ManagedWindow,
  payload: TransferredPayload,
  placement: PanePlacement,
): Promise<boolean> {
  if (target.browserWindow.isDestroyed()) return Promise.resolve(false);
  const transferId = `transfer-${transferSeq++}`;
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      pendingAccepts.delete(transferId);
      resolve(false);
    }, 3000);
    pendingAccepts.set(transferId, (ok) => {
      clearTimeout(timer);
      pendingAccepts.delete(transferId);
      resolve(ok);
    });
    target.send("markora:acceptTransfer", { transferId, payload, placement });
  });
}

async function openDetachedWindowWithPayload(
  source: BrowserWindow | null,
  payload: TransferredPayload,
  point?: Point,
): Promise<boolean> {
  if (managedWindows.size >= MAX_WINDOWS) return false;
  const created = createMainWindow({ kind: "transfer", payload });
  positionWindowAtPoint(created.browserWindow, source, point);
  const ready = await created.waitUntilReady(6000);
  if (!ready) {
    if (!created.browserWindow.isDestroyed()) {
      created.forceClosing = true;
      created.browserWindow.close();
    }
    return false;
  }
  if (!created.browserWindow.isDestroyed()) {
    created.browserWindow.show();
    created.browserWindow.focus();
  }
  return true;
}

const workspaceDrag = new WorkspaceDragController({
  windows: () => orderedWindows(),
  useSyntheticCursor: () => Boolean(E2E_NATIVE_QUEUE),
  commitLocalDrop: (window, item, placement) => {
    (window as ManagedWindow).send("markora:commitLocalDrop", { item, placement });
  },
  commitCrossWindowDrop: async (source, item, target, placement, point) => {
    const src = source as ManagedWindow;
    if (!target) {
      // Moving the sole contents of a non-fullscreen window repositions it in place (Outpost pattern).
      const total = src.geometry?.totalTabCount ?? 0;
      const itemCount =
        item.kind === "tab"
          ? 1
          : (src.geometry?.panes.find((p) => p.paneId === item.paneId)?.tabCount ?? 0);
      if (total > 0 && itemCount >= total && !src.browserWindow.isDestroyed() && !src.browserWindow.isFullScreen()) {
        positionWindowAtPoint(src.browserWindow, src.browserWindow, point);
        src.browserWindow.show();
        src.browserWindow.focus();
        return;
      }
      const payload = await requestExtractFromWindow(src, item);
      if (!payload || !payload.tabs.length) return;
      const opened = await openDetachedWindowWithPayload(src.browserWindow, payload, point);
      if (opened) src.send("markora:completeTransferSource", item);
      return;
    }

    const dst = target as ManagedWindow;
    const payload = await requestExtractFromWindow(src, item);
    if (!payload || !payload.tabs.length) return;
    const accepted = await requestAcceptInWindow(dst, payload, placement);
    if (!accepted) return;
    src.send("markora:completeTransferSource", item);
    if (!dst.browserWindow.isDestroyed()) {
      if (dst.browserWindow.isMinimized()) dst.browserWindow.restore();
      dst.browserWindow.show();
      dst.browserWindow.focus();
    }
  },
});

async function writeCombinedRecovery(fallbackSnapshot?: RecoveryRecord) {
  const dirtyDocs: RecoveredTab[] = [];
  let primary: RecoveryRecord | null = null;

  for (const win of orderedWindows()) {
    const rec = win.recovery;
    if (!rec) continue;
    if (rec.markdown !== rec.savedMarkdown) {
      if (!primary) primary = rec;
      else dirtyDocs.push({ path: rec.path, markdown: rec.markdown, savedMarkdown: rec.savedMarkdown });
    }
    for (const tab of rec.tabs ?? []) {
      if (tab.markdown !== tab.savedMarkdown) dirtyDocs.push(tab);
    }
  }

  const dataPath = app.getPath("userData");
  await fs.mkdir(dataPath, { recursive: true });
  const destination = path.join(dataPath, "recovery.json");

  if (primary) {
    await atomicWrite(fs, path, destination, JSON.stringify({ ...primary, tabs: dirtyDocs }));
    return;
  }
  if (dirtyDocs.length > 0) {
    const [first, ...rest] = dirtyDocs;
    await atomicWrite(
      fs,
      path,
      destination,
      JSON.stringify({ id: 0, revision: 0, ...first, tabs: rest }),
    );
    return;
  }
  if (fallbackSnapshot) {
    await atomicWrite(
      fs,
      path,
      destination,
      JSON.stringify({ ...fallbackSnapshot, savedMarkdown: fallbackSnapshot.markdown, tabs: [] }),
    );
  }
}

async function pathExists(target: string) {
  try {
    await fs.lstat(target);
    return true;
  } catch (cause) {
    if (isMissingFile(cause)) return false;
    throw cause;
  }
}

/** Keep conflict baselines attached to files that moved, and retire watchers on the old
 * location so a rename is never reported to the renderer as an external deletion. */
function relocateTrackedPaths(from: string, to: string) {
  for (const [key, value] of [...diskBaselines]) {
    const mapped = remapMovedPath(key, from, to);
    if (mapped !== null) {
      diskBaselines.delete(key);
      diskBaselines.set(mapped, value);
    }
  }
  for (const managed of managedWindows.values()) {
    for (const [watchId, entry] of [...managed.watchers]) {
      if (isSameOrInside(from, entry.filePath)) {
        entry.dispose();
        managed.watchers.delete(watchId);
      }
    }
  }
}

async function moveEntry(source: string, destination: string) {
  try {
    await fs.rename(source, destination);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "EXDEV") throw cause;
    // Different volume: copy then remove the original.
    await fs.cp(source, destination, { recursive: true, errorOnExist: true, force: false });
    await fs.rm(source, { recursive: true, force: true });
  }
}

function describeFsError(cause: unknown, name: string) {
  const code = (cause as NodeJS.ErrnoException)?.code;
  if (code === "EEXIST" || code === "ENOTEMPTY") return `“${name}” already exists.`;
  if (code === "EACCES" || code === "EPERM") return `Permission denied for “${name}”.`;
  if (code === "EBUSY") return `“${name}” is in use by another program.`;
  if (code === "ENOENT") return `“${name}” no longer exists.`;
  return cause instanceof Error ? cause.message : `Could not change “${name}”.`;
}

function startDocumentWatcher(managed: ManagedWindow, watchId: number, filePath: string) {
  managed.watchers.get(watchId)?.dispose();
  const directory = path.dirname(filePath);
  const targetName = path.basename(filePath);
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let watcher: fsSync.FSWatcher | null = null;

  const check = async () => {
    if (disposed || inFlightSaves.has(filePath)) return;
    const baseline = diskBaselines.get(filePath);
    if (baseline === undefined) return;
    try {
      const current = await readIfPresent(fs, filePath);
      if (disposed || inFlightSaves.has(filePath)) return;
      if (current === null) {
        if (baseline !== null) managed.send("markora:externalChange", { watchId, kind: "deleted" });
      } else if (current !== baseline) {
        managed.send("markora:externalChange", { watchId, kind: "modified" });
      }
    } catch {
      // Ignore transient read errors while another process replaces the file.
    }
  };

  const schedule = () => {
    if (disposed) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void check();
    }, 250);
  };

  try {
    watcher = fsSync.watch(directory, (_eventType, changedName) => {
      if (!changedName || changedName === targetName) schedule();
    });
  } catch {
    // Fall back to window focus checks if OS file watching is unavailable.
  }

  managed.watchers.set(watchId, {
    filePath,
    watcher,
    timer,
    check,
    schedule,
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      try { watcher?.close(); } catch { /* ignore */ }
    },
  });
}

type StagedContextMenu = {
  token: number;
  items: readonly NativeContextMenuItem[];
  x?: number;
  y?: number;
  timer: ReturnType<typeof setTimeout>;
  sender: Electron.WebContents;
};

const stagedContextMenus = new Map<number, StagedContextMenu>();

function clearStagedContextMenu(webContentsId: number, resolveNull: boolean) {
  const existing = stagedContextMenus.get(webContentsId);
  if (!existing) return null;
  stagedContextMenus.delete(webContentsId);
  clearTimeout(existing.timer);
  if (resolveNull && !existing.sender.isDestroyed()) {
    existing.sender.send("markora:stagedContextMenuResult", { token: existing.token, selectedId: null });
  }
  return existing;
}

function escapeMenuLabel(text: string): string {
  return text.replace(/&/gu, "&&");
}

async function listSortedDictionaryWords(): Promise<string[]> {
  try {
    const words = await session.defaultSession.listWordsInSpellCheckerDictionary();
    return [...new Set(words)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  } catch {
    return [];
  }
}

async function broadcastDictionaryWords(): Promise<string[]> {
  const words = await listSortedDictionaryWords();
  for (const managed of managedWindows.values()) {
    managed.send("markora:dictionaryChanged", words);
  }
  return words;
}

function buildSpellcheckMenuItems(
  win: BrowserWindow,
  params: Electron.ContextMenuParams,
  onHandled?: () => void,
): MenuItemConstructorOptions[] {
  if (!params.misspelledWord) return [];
  const word = params.misspelledWord;
  const items: MenuItemConstructorOptions[] = [];
  if (params.dictionarySuggestions.length > 0) {
    for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
      items.push({
        label: escapeMenuLabel(suggestion),
        click: () => {
          win.webContents.replaceMisspelling(suggestion);
          onHandled?.();
        },
      });
    }
  } else {
    items.push({ label: "No spelling suggestions", enabled: false });
  }
  items.push(
    { type: "separator" },
    {
      label: `Add “${escapeMenuLabel(word)}” to Dictionary`,
      click: () => {
        win.webContents.session.addWordToSpellCheckerDictionary(word);
        void broadcastDictionaryWords();
        onHandled?.();
      },
    },
    { type: "separator" },
  );
  return items;
}

function buildEditableContextMenu(win: BrowserWindow, params: Electron.ContextMenuParams): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = buildSpellcheckMenuItems(win, params);
  if (params.isEditable) {
    items.push(
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { type: "separator" },
      { role: "selectAll", enabled: params.editFlags.canSelectAll },
    );
  } else if (params.selectionText) {
    items.push({ role: "copy" });
  }
  return items;
}

function registerProtocols() {
  const appDistRoot = path.resolve(__dirname, "..");

  protocol.handle("markora-app", async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== "app") return new Response("Not Found", { status: 404 });
      const rawPathname = decodeURIComponent(url.pathname).replace(/^\/+/u, "") || "index.html";
      const resolved = path.resolve(appDistRoot, rawPathname);
      if (resolved !== appDistRoot && !resolved.startsWith(appDistRoot + path.sep)) {
        return new Response("Forbidden", { status: 403 });
      }
      const bytes = await fs.readFile(resolved);
      const mime = APP_MIME_TYPES[path.extname(resolved).toLowerCase()] ?? "application/octet-stream";
      return new Response(bytes, { status: 200, headers: { "Content-Type": mime } });
    } catch (cause) {
      if (isMissingFile(cause)) return new Response("Not Found", { status: 404 });
      return new Response("Internal Error", { status: 500 });
    }
  });

  protocol.handle("markora-file", async (request) => {
    try {
      const url = new URL(request.url);
      const fileUrl = url.hostname === "local"
        ? `file://${url.pathname}`
        : `file://${url.hostname}${url.pathname}`;
      const filePath = fileURLToPath(fileUrl);
      const mime = IMAGE_MIME_TYPES[path.extname(filePath).toLowerCase()];
      if (!mime) return new Response("Forbidden", { status: 403 });
      const bytes = await fs.readFile(filePath);
      return new Response(bytes, { status: 200, headers: { "Content-Type": mime } });
    } catch (cause) {
      if (isMissingFile(cause)) return new Response("Not Found", { status: 404 });
      return new Response("Forbidden", { status: 403 });
    }
  });
}

function createMainWindow(initData: WindowInitData = { kind: "primary", startupPath: pendingStartupPath }): ManagedWindow {
  const iconPath = path.join(__dirname, "..", "icon.png");
  const icon = fsSync.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;
  if (initData.kind === "primary") pendingStartupPath = null;

  const isMac = process.platform === "darwin";
  const isWin = process.platform === "win32";
  const initialDark = nativeTheme.shouldUseDarkColors;
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 760,
    minHeight: 560,
    title: "Markora",
    show: false,
    backgroundColor: initialDark ? "#161a20" : "#ffffff",
    ...(isMac
      ? {
          titleBarStyle: "hiddenInset" as const,
          trafficLightPosition: { x: 14, y: 14 },
        }
      : isWin
        ? {
            titleBarStyle: "hidden" as const,
            titleBarOverlay: {
              color: initialDark ? "#161a20" : "#ffffff",
              symbolColor: initialDark ? "#e6edf3" : "#1f2328",
              height: 44,
            },
            autoHideMenuBar: true,
          }
        : {
            autoHideMenuBar: true,
          }),
    ...(icon && !icon.isEmpty() ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  if (!isMac) {
    win.setMenuBarVisibility(false);
    Menu.setApplicationMenu(null);
  }

  const managed = new ManagedWindow(win, initData);
  managedWindows.set(managed.id, managed);
  recentWindowIds = [managed.id, ...recentWindowIds.filter((id) => id !== managed.id)];

  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });

  win.on("focus", () => {
    recentWindowIds = [managed.id, ...recentWindowIds.filter((id) => id !== managed.id)];
    for (const entry of managed.watchers.values()) entry.schedule();
    if (managed.lastMenuState) syncApplicationMenu(managed.lastMenuState);
  });

  win.on("blur", () => {
    workspaceDrag.cancelForWindow(managed);
  });

  win.on("hide", () => {
    workspaceDrag.cancelForWindow(managed);
  });

  win.on("minimize", () => {
    workspaceDrag.cancelForWindow(managed);
  });

  win.on("close", (event) => {
    workspaceDrag.cancelForWindow(managed);
    if (managed.forceClosing || !managed.rendererLoaded) return;
    event.preventDefault();
    managed.send("markora:closeRequest");
  });

  win.on("closed", () => {
    workspaceDrag.cancelForWindow(managed);
    managed.disposeWatchers();
    for (const child of [...managed.openChildWindows]) {
      if (!child.isDestroyed()) child.close();
    }
    managed.openChildWindows.clear();
    managedWindows.delete(managed.id);
    recentWindowIds = recentWindowIds.filter((id) => id !== managed.id);
    if (managed.recovery && managedWindows.size > 0) {
      managed.recovery = null;
      void writeCombinedRecovery().catch(() => undefined);
    }
  });

  win.webContents.on("did-finish-load", () => {
    managed.rendererLoaded = true;
    void win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  });

  // Cancel any active workspace drag on Escape before it reaches editor/DOM.
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape" && !input.control && !input.alt && !input.meta) {
      if (workspaceDrag.cancel()) event.preventDefault();
    }
  });

  // Clean up watchers if the renderer reloads (e.g. during recovery testing).
  win.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      workspaceDrag.cancelForWindow(managed);
      managed.disposeWatchers();
    }
  });

  const CHILD_WINDOW_SPECS: Readonly<Record<string, {
    title: string;
    width: number;
    height: number;
    minWidth: number;
    minHeight: number;
    resizable: boolean;
  }>> = {
    "markora-window:preferences": {
      title: "Preferences — Markora",
      width: 660,
      height: 670,
      minWidth: 520,
      minHeight: 460,
      resizable: true,
    },
    "markora-window:shortcuts": {
      title: "Keyboard Shortcuts — Markora",
      width: 780,
      height: 590,
      minWidth: 520,
      minHeight: 420,
      resizable: true,
    },
    "markora-window:source": {
      title: "Edit Source — Markora",
      width: 660,
      height: 460,
      minWidth: 440,
      minHeight: 320,
      resizable: true,
    },
  };

  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const spec = (url === "" || url === "about:blank") ? CHILD_WINDOW_SPECS[frameName] : undefined;
    if (spec) {
      const darkNow = nativeTheme.shouldUseDarkColors;
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          parent: win,
          modal: false,
          width: spec.width,
          height: spec.height,
          minWidth: spec.minWidth,
          minHeight: spec.minHeight,
          resizable: spec.resizable,
          minimizable: false,
          maximizable: spec.resizable && frameName === "markora-window:source",
          autoHideMenuBar: true,
          title: spec.title,
          backgroundColor: darkNow ? "#161a20" : "#ffffff",
          ...(icon && !icon.isEmpty() ? { icon } : {}),
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    openSafeExternal(url);
    return { action: "deny" };
  });

  win.webContents.on("did-create-window", (childWin) => {
    managed.openChildWindows.add(childWin);
    childWin.setMenu(null);
    childWin.on("closed", () => {
      managed.openChildWindows.delete(childWin);
    });
    childWin.webContents.setWindowOpenHandler(({ url }) => {
      openSafeExternal(url);
      return { action: "deny" };
    });
    childWin.webContents.on("will-navigate", (event, url) => {
      if (url !== "about:blank") {
        event.preventDefault();
        openSafeExternal(url);
      }
    });
    childWin.webContents.on("context-menu", (_event, params) => {
      const template = buildEditableContextMenu(childWin, params);
      if (!template.length) return;
      Menu.buildFromTemplate(template).popup({ window: childWin });
    });
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (url !== APP_INDEX_URL) {
      event.preventDefault();
      openSafeExternal(url);
    }
  });

  // Native right-click menu: when the rich ProseMirror editor staged a context menu during
  // DOM contextmenu, merge Chromium's live spellcheck suggestions + "Add to Dictionary"
  // directly above Markora's editor items; otherwise show the standard editable menu
  // (Source mode CodeMirror, Find bar, dialog inputs).
  win.webContents.on("destroyed", () => {
    clearStagedContextMenu(win.webContents.id, false);
  });
  win.webContents.on("context-menu", (_event, params) => {
    const staged = clearStagedContextMenu(win.webContents.id, false);
    if (staged) {
      let settled = false;
      const finish = (selectedId: string | null) => {
        if (settled) return;
        settled = true;
        if (!staged.sender.isDestroyed()) {
          staged.sender.send("markora:stagedContextMenuResult", { token: staged.token, selectedId });
        }
      };
      const spellItems = buildSpellcheckMenuItems(win, params, () => finish(null));
      const editorItems = buildContextMenuTemplate(staged.items, (id) => finish(id));
      const template = [...spellItems, ...editorItems];
      if (!template.length) {
        finish(null);
        return;
      }
      if (process.env.MARKORA_E2E_RESPONSE_FILE) {
        void takeE2eNativeResponse("menu", staged.items).then((scripted) => {
          if (scripted.handled) {
            finish(typeof scripted.value === "string" ? scripted.value : null);
            return;
          }
          if (win.isDestroyed()) {
            finish(null);
            return;
          }
          Menu.buildFromTemplate(template).popup({
            window: win,
            x: Math.round(params.x),
            y: Math.round(params.y),
            callback: () => { setImmediate(() => finish(null)); },
          });
        });
        return;
      }
      Menu.buildFromTemplate(template).popup({
        window: win,
        x: Math.round(params.x),
        y: Math.round(params.y),
        callback: () => {
          // Delay slightly so Electron dispatches the item click callback before close settles null.
          setImmediate(() => finish(null));
        },
      });
      return;
    }

    const template = buildEditableContextMenu(win, params);
    if (!template.length) return;
    Menu.buildFromTemplate(template).popup({ window: win });
  });

  void win.loadURL(APP_INDEX_URL);
  return managed;
}

function registerIpcHandlers() {
  let userThemesWatcherDispose: (() => void) | null = null;
  const getUserThemesDir = () => path.join(app.getPath("userData"), "themes");

  const readUserThemesSnapshot = async (): Promise<UserThemesSnapshot> => {
    const directory = getUserThemesDir();
    const themes = await loadUserThemesFromDirectory(directory);
    return { directory, themes };
  };

  const broadcastUserThemes = async () => {
    const snapshot = await readUserThemesSnapshot();
    for (const win of managedWindows.values()) {
      win.send("markora:userThemesChanged", snapshot);
    }
    return snapshot;
  };

  const ensureThemesWatcher = () => {
    const dir = getUserThemesDir();
    if (userThemesWatcherDispose || !fsSync.existsSync(dir)) return;
    userThemesWatcherDispose = watchUserThemesDirectory(dir, () => {
      void broadcastUserThemes();
    });
  };

  app.on("before-quit", () => {
    userThemesWatcherDispose?.();
    userThemesWatcherDispose = null;
  });

  ipcMain.on("markora:getAppInfo", (event) => {
    event.returnValue = { version: app.getVersion(), isPackaged: app.isPackaged };
  });

  ipcMain.on("markora:getStartupPath", (event) => {
    const managed = managedForWebContents(event.sender);
    event.returnValue = managed?.initData.kind === "primary" ? managed.initData.startupPath : null;
  });

  ipcMain.on("markora:getWindowInit", (event) => {
    const managed = managedForWebContents(event.sender);
    event.returnValue = managed?.initData ?? { kind: "primary", startupPath: null };
  });

  ipcMain.on("markora:windowReady", (event) => {
    managedForWebContents(event.sender)?.markReady();
  });

  ipcMain.on("markora:newWindow", (event) => {
    const managed = managedForWebContents(event.sender);
    createNewBlankWindow(managed?.browserWindow ?? null);
  });

  ipcMain.handle("markora:listOtherWindows", (event): readonly WindowSummary[] => {
    const sender = managedForWebContents(event.sender);
    return orderedWindows()
      .filter((win) => win !== sender && !win.browserWindow.isDestroyed())
      .map((win) => ({
        id: win.id,
        title: win.browserWindow.getTitle() || "Markora",
      }));
  });

  ipcMain.on("markora:reportDragGeometry", (event, geometry: WindowDragGeometry) => {
    const managed = managedForWebContents(event.sender);
    if (managed) managed.geometry = geometry;
  });

  ipcMain.handle("markora:startTabDrag", (event, request: DragStartRequest) => {
    const managed = managedForWebContents(event.sender);
    if (managed) workspaceDrag.start(managed, request);
  });

  ipcMain.on("markora:updateTabDragPointer", (event, payload: { clientX: number; clientY: number }) => {
    const managed = managedForWebContents(event.sender);
    if (managed) workspaceDrag.updateSyntheticPointer(managed, payload.clientX, payload.clientY);
  });

  ipcMain.handle("markora:endTabDrag", async (event, payload: { cancel: boolean }) => {
    const managed = managedForWebContents(event.sender);
    if (managed) await workspaceDrag.end(managed, Boolean(payload?.cancel));
  });

  ipcMain.on("markora:replyExtractTransfer", (_event, payload: { requestId: string; payload: TransferredPayload | null }) => {
    pendingExtracts.get(payload.requestId)?.(payload.payload);
  });

  ipcMain.on("markora:replyAcceptTransfer", (_event, payload: { transferId: string; ok: boolean }) => {
    pendingAccepts.get(payload.transferId)?.(Boolean(payload.ok));
  });

  ipcMain.handle("markora:moveToWindow", async (event, request: MoveToWindowRequest): Promise<boolean> => {
    const sender = managedForWebContents(event.sender);
    if (!sender || !request.payload.tabs.length) return false;
    workspaceDrag.cancel();
    if (request.targetWindowId === null) {
      return await openDetachedWindowWithPayload(sender.browserWindow, request.payload);
    }
    const target = managedWindows.get(request.targetWindowId);
    if (!target || target === sender || target.browserWindow.isDestroyed()) return false;
    const placement: PanePlacement = request.placement ?? { kind: "tab", paneId: "__active__", beforeTabId: null };
    const accepted = await requestAcceptInWindow(target, request.payload, placement);
    if (accepted && !target.browserWindow.isDestroyed()) {
      if (target.browserWindow.isMinimized()) target.browserWindow.restore();
      target.browserWindow.show();
      target.browserWindow.focus();
    }
    return accepted;
  });

  ipcMain.handle("markora:showMessageBox", async (event, options: NativeMessageBoxOptions) => {
    const scripted = await takeE2eNativeResponse("dialog", options);
    if (scripted.handled) return typeof scripted.value === "number" ? scripted.value : (options.cancelId ?? options.buttons.length - 1);
    const win = managedForWebContents(event.sender)?.browserWindow ?? getCurrentWindow()?.browserWindow;
    const boxOptions: Electron.MessageBoxOptions = {
      type: options.type ?? "question",
      title: options.title,
      message: options.message,
      detail: options.detail,
      buttons: [...options.buttons],
      defaultId: options.defaultId ?? 0,
      cancelId: options.cancelId ?? options.buttons.length - 1,
      noLink: true,
    };
    const result = win
      ? await dialog.showMessageBox(win, boxOptions)
      : await dialog.showMessageBox(boxOptions);
    return result.response;
  });

  ipcMain.on(
    "markora:stageContextMenu",
    (event, payload: { token: number; items: readonly NativeContextMenuItem[]; x?: number; y?: number }) => {
      const sender = event.sender;
      const webContentsId = sender.id;
      clearStagedContextMenu(webContentsId, true);
      const timer = setTimeout(() => {
        clearStagedContextMenu(webContentsId, true);
      }, 1500);
      stagedContextMenus.set(webContentsId, {
        token: payload.token,
        items: payload.items,
        x: payload.x,
        y: payload.y,
        timer,
        sender,
      });
      event.returnValue = true;
    },
  );

  ipcMain.handle(
    "markora:showContextMenu",
    async (event, payload: { items: readonly NativeContextMenuItem[]; x?: number; y?: number }) => {
      const scripted = await takeE2eNativeResponse("menu", payload.items);
      if (scripted.handled) return typeof scripted.value === "string" ? scripted.value : null;
      const win = managedForWebContents(event.sender)?.browserWindow ?? getCurrentWindow()?.browserWindow ?? null;
      if (!win || win.isDestroyed() || !payload.items.length) return null;
      return await new Promise<string | null>((resolve) => {
        let settled = false;
        const finish = (id: string | null) => {
          if (settled) return;
          settled = true;
          resolve(id);
        };
        const template = buildContextMenuTemplate(payload.items, (id) => finish(id));
        const menu = Menu.buildFromTemplate(template);
        menu.popup({
          window: win,
          ...(typeof payload.x === "number" ? { x: Math.round(payload.x) } : {}),
          ...(typeof payload.y === "number" ? { y: Math.round(payload.y) } : {}),
          callback: () => {
            // Delay slightly so Electron dispatches the item click callback before close settles null.
            setImmediate(() => finish(null));
          },
        });
      });
    },
  );

  ipcMain.handle("markora:listDictionaryWords", async () => {
    return await listSortedDictionaryWords();
  });

  ipcMain.handle("markora:addDictionaryWord", async (_event, rawWord: string) => {
    const word = typeof rawWord === "string" ? rawWord.trim() : "";
    if (word && !/\s/u.test(word)) {
      session.defaultSession.addWordToSpellCheckerDictionary(word);
    }
    return await broadcastDictionaryWords();
  });

  ipcMain.handle("markora:removeDictionaryWord", async (_event, rawWord: string) => {
    const word = typeof rawWord === "string" ? rawWord.trim() : "";
    if (word) {
      session.defaultSession.removeWordFromSpellCheckerDictionary(word);
    }
    return await broadcastDictionaryWords();
  });

  ipcMain.handle("markora:clipboardRead", async (): Promise<NativeClipboardContent> => {
    const items = await clipboard.read();
    let text: string | undefined;
    let html: string | undefined;
    for (const item of items) {
      if (text === undefined && item.types.includes("text/plain")) {
        text = await (await item.getType("text/plain")).text();
      }
      if (html === undefined && item.types.includes("text/html")) {
        html = await (await item.getType("text/html")).text();
      }
    }
    if (text === undefined && html === undefined) {
      throw new Error("The clipboard does not contain supported text.");
    }
    return { text: text ?? "", html };
  });

  ipcMain.handle("markora:clipboardWrite", async (_event, content: NativeClipboardContent) => {
    const data: Record<string, string> = { "text/plain": content.text };
    if (content.html) data["text/html"] = content.html;
    await clipboard.write([new ElectronClipboardItem(data)]);
  });

  ipcMain.handle("markora:openDocument", async (event) => {
    const win = managedForWebContents(event.sender)?.browserWindow ?? getCurrentWindow()?.browserWindow;
    const options: Electron.OpenDialogOptions = {
      title: "Open Markdown Document",
      properties: ["openFile"],
      filters: [
        { name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd", "txt"] },
        { name: "All Files", extensions: ["*"] },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length) return null;
    const filePath = result.filePaths[0];
    const content = await fs.readFile(filePath, "utf8");
    diskBaselines.set(filePath, content);
    app.addRecentDocument(filePath);
    return { path: filePath, content };
  });

  ipcMain.handle("markora:readDocument", async (_event, filePath: string) => {
    const content = await fs.readFile(filePath, "utf8");
    diskBaselines.set(filePath, content);
    app.addRecentDocument(filePath);
    return content;
  });

  ipcMain.handle(
    "markora:saveDocument",
    async (
      event,
      request: {
        path: string | null;
        suggestedName: string;
        content: string;
        assets?: { sourcePath: string; urls: readonly string[] };
      },
    ): Promise<NativeSaveDocumentResult> => {
      let destination = request.path;
      if (!destination) {
        const win = managedForWebContents(event.sender)?.browserWindow ?? getCurrentWindow()?.browserWindow;
        const defaultPath = request.assets?.sourcePath
          ? path.join(path.dirname(request.assets.sourcePath), request.suggestedName)
          : request.suggestedName;
        const options: Electron.SaveDialogOptions = {
          title: "Save Markdown Document",
          defaultPath,
          filters: [
            { name: "Markdown", extensions: ["md", "markdown"] },
            { name: "All Files", extensions: ["*"] },
          ],
        };
        const result = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options);
        if (result.canceled || !result.filePath) return { status: "cancelled" };
        destination = result.filePath;
      }

      const expected = diskBaselines.has(destination)
        ? diskBaselines.get(destination)!
        : await readIfPresent(fs, destination);
      if (request.assets) {
        await copyRelativeImages(fs, path, request.assets.sourcePath, destination, request.assets.urls);
      }
      inFlightSaves.add(destination);
      try {
        await saveFile(fs, path, destination, request.content, expected);
        diskBaselines.set(destination, request.content);
        app.addRecentDocument(destination);
        return { status: "saved", path: destination };
      } catch (cause) {
        if (cause instanceof DocumentConflictError) {
          return { status: "conflict", message: cause.message };
        }
        throw cause;
      } finally {
        inFlightSaves.delete(destination);
      }
    },
  );

  ipcMain.handle("markora:restoreDiskBaseline", async (_event, payload: { filePath: string; content: string | null }) => {
    diskBaselines.set(payload.filePath, payload.content);
  });

  ipcMain.handle(
    "markora:exportHtml",
    async (event, payload: { suggestedName: string; content: string; documentPath?: string | null }): Promise<string | null> => {
      const defaultPath = payload.documentPath
        ? path.join(path.dirname(payload.documentPath), payload.suggestedName)
        : payload.suggestedName;
      let destination: string | null = null;
      const e2e = await takeE2eNativeResponse("saveDialog", { format: "html", defaultPath });
      if (e2e.handled) {
        destination = typeof e2e.value === "string" && e2e.value ? e2e.value : null;
      } else {
        const win = managedForWebContents(event.sender)?.browserWindow ?? getCurrentWindow()?.browserWindow;
        const options: Electron.SaveDialogOptions = {
          title: "Export HTML",
          defaultPath,
          filters: [{ name: "HTML Document", extensions: ["html", "htm"] }],
        };
        const result = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options);
        if (!result.canceled && result.filePath) {
          destination = result.filePath;
        }
      }
      if (!destination) return null;
      await saveFile(fs, path, destination, payload.content, await readIfPresent(fs, destination));
      return destination;
    },
  );

  ipcMain.handle(
    "markora:exportPdf",
    async (event, payload: { suggestedName: string; documentPath?: string | null }): Promise<string | null> => {
      const win = managedForWebContents(event.sender)?.browserWindow ?? getCurrentWindow()?.browserWindow ?? null;
      if (!win || win.isDestroyed()) throw new Error("PDF export requires an active window.");
      const defaultPath = payload.documentPath
        ? path.join(path.dirname(payload.documentPath), payload.suggestedName)
        : payload.suggestedName;
      let destination: string | null = null;
      const e2e = await takeE2eNativeResponse("saveDialog", { format: "pdf", defaultPath });
      if (e2e.handled) {
        destination = typeof e2e.value === "string" && e2e.value ? e2e.value : null;
      } else {
        const options: Electron.SaveDialogOptions = {
          title: "Export PDF",
          defaultPath,
          filters: [{ name: "PDF Document", extensions: ["pdf"] }],
        };
        const result = await dialog.showSaveDialog(win, options);
        if (!result.canceled && result.filePath) {
          destination = result.filePath;
        }
      }
      if (!destination) return null;
      const read = () => fs.readFile(destination).catch((cause) => {
        if (isMissingFile(cause)) return null;
        throw cause;
      });
      const expected = await read();
      const bytes = await win.webContents.printToPDF({
        printBackground: true,
        displayHeaderFooter: false,
        preferCSSPageSize: true,
        margins: { top: 0.79, bottom: 0.79, left: 0.79, right: 0.79 },
        generateTaggedPDF: true,
      });
      await atomicWrite(fs, path, destination, bytes, async () => {
        const current = await read();
        if (current === null ? expected !== null : expected === null || !current.equals(expected)) {
          throw new Error("The PDF destination changed during export. Choose another destination.");
        }
      });
      return destination;
    },
  );

  ipcMain.handle(
    "markora:exportImage",
    async (_event, payload: { documentPath: string | null; storedUrl: string }) => {
      let resolved = payload.storedUrl;
      if (/^[A-Za-z]:[\\/]/u.test(resolved) || resolved.startsWith("\\\\") || (resolved.startsWith("/") && !resolved.startsWith("//"))) {
        resolved = pathToFileURL(resolved).href;
      } else if (payload.documentPath && !/^(?:[a-z][a-z\d+.-]*:|#)/iu.test(resolved)) {
        resolved = new URL(resolved.replace(/\\/gu, "/"), pathToFileURL(payload.documentPath)).href;
      }
      if (!resolved.startsWith("file:")) return resolved;
      const filePath = fileURLToPath(resolved);
      const mime = IMAGE_MIME_TYPES[path.extname(filePath).toLowerCase()];
      if (!mime) throw new Error("Only PNG, JPEG, GIF, WebP and SVG images can be embedded in an export.");
      if ((await fs.stat(filePath)).size > 20 * 1024 * 1024) {
        throw new Error("An image exceeds the 20 MB export limit.");
      }
      return `data:${mime};base64,${(await fs.readFile(filePath)).toString("base64")}`;
    },
  );

  ipcMain.handle(
    "markora:detectPandoc",
    async (_event, payload?: { customPath?: string }): Promise<PandocDetectResult> => {
      return detectPandoc(payload?.customPath);
    },
  );

  ipcMain.handle(
    "markora:exportPandoc",
    async (event, request: PandocExportRequest): Promise<PandocExportResult> => {
      const detected = await detectPandoc(request.pandocPath);
      if (!detected.available) {
        return { status: "error", error: detected.error, missingPandoc: true };
      }

      const meta = PANDOC_FORMAT_META[request.format];
      const defaultPath = request.documentPath
        ? path.join(path.dirname(request.documentPath), request.suggestedName)
        : request.suggestedName;

      let destination: string | null = null;
      const e2e = await takeE2eNativeResponse("saveDialog", { format: request.format, defaultPath });
      if (e2e.handled) {
        destination = typeof e2e.value === "string" && e2e.value ? e2e.value : null;
      } else {
        const win = managedForWebContents(event.sender)?.browserWindow ?? getCurrentWindow()?.browserWindow;
        const options: Electron.SaveDialogOptions = {
          title: `Export ${meta.label}`,
          defaultPath,
          filters: [{ name: meta.filterName, extensions: [meta.extension] }],
        };
        const result = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options);
        if (!result.canceled && result.filePath) {
          destination = result.filePath;
        }
      }

      if (!destination) return { status: "cancelled" };
      if (!destination.toLowerCase().endsWith(`.${meta.extension}`)) {
        destination = `${destination}.${meta.extension}`;
      }

      try {
        await runPandocExport({
          format: request.format,
          markdown: request.markdown,
          outputPath: destination,
          title: request.title,
          documentPath: request.documentPath,
          customPath: request.pandocPath,
          extraArgs: request.extraArgs,
        });
        return { status: "exported", path: destination };
      } catch (cause) {
        return {
          status: "error",
          error: cause instanceof Error ? cause.message : String(cause),
        };
      }
    },
  );

  ipcMain.handle("markora:listUserThemes", async (): Promise<UserThemesSnapshot> => {
    ensureThemesWatcher();
    return readUserThemesSnapshot();
  });

  ipcMain.handle("markora:reloadUserThemes", async (): Promise<UserThemesSnapshot> => {
    ensureThemesWatcher();
    return broadcastUserThemes();
  });

  ipcMain.handle("markora:openThemesFolder", async (): Promise<string> => {
    const dir = await ensureUserThemesDirectory(getUserThemesDir());
    ensureThemesWatcher();
    if (!E2E_NATIVE_QUEUE) {
      await shell.openPath(dir);
    }
    return dir;
  });

  ipcMain.handle("markora:checkForUpdates", async (): Promise<UpdateCheckResult> => {
    const apiUrl = process.env.MARKORA_E2E_UPDATE_URL || undefined;
    if (E2E_NATIVE_QUEUE && !apiUrl) {
      return { status: "up-to-date", currentVersion: app.getVersion(), latestVersion: app.getVersion() };
    }
    return checkForAppUpdate({
      currentVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      apiUrl,
      fetchImpl: (input, init) => net.fetch(input, init),
    });
  });

  ipcMain.handle("markora:getFileAssociationStatus", async (): Promise<FileAssociationStatus> => {
    return getFileAssociationStatus();
  });

  ipcMain.handle("markora:registerFileAssociations", async (): Promise<FileAssociationStatus> => {
    return registerWindowsFileAssociations(process.execPath);
  });

  ipcMain.handle("markora:unregisterFileAssociations", async (): Promise<FileAssociationStatus> => {
    return unregisterWindowsFileAssociations();
  });

  ipcMain.handle("markora:readRecovery", async (): Promise<RecoveryRecord | null> => {
    const recoveryPath = path.join(app.getPath("userData"), "recovery.json");
    const source = await readIfPresent(fs, recoveryPath);
    if (!source) return null;
    return parseRecoveryRecord(JSON.parse(source));
  });

  ipcMain.handle("markora:writeRecovery", async (event, snapshot: RecoveryRecord) => {
    const managed = managedForWebContents(event.sender);
    if (managed) {
      const dirty = snapshot.markdown !== snapshot.savedMarkdown
        || Boolean(snapshot.tabs?.some((tab) => tab.markdown !== tab.savedMarkdown));
      managed.recovery = dirty ? snapshot : null;
      await writeCombinedRecovery(snapshot);
      return;
    }
    const dataPath = app.getPath("userData");
    await fs.mkdir(dataPath, { recursive: true });
    const destination = path.join(dataPath, "recovery.json");
    await atomicWrite(fs, path, destination, JSON.stringify(snapshot));
  });

  ipcMain.handle("markora:openFolder", async (event) => {
    const win = managedForWebContents(event.sender)?.browserWindow ?? getCurrentWindow()?.browserWindow;
    const options: Electron.OpenDialogOptions = {
      title: "Open Folder",
      properties: ["openDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length) return null;
    return await scanWorkspaceFolder(fs, path, result.filePaths[0]);
  });

  ipcMain.handle("markora:listFolder", async (_event, rootPath: string) => {
    try {
      const stat = await fs.stat(rootPath);
      if (!stat.isDirectory()) return null;
      return await scanWorkspaceFolder(fs, path, rootPath);
    } catch {
      return null;
    }
  });

  ipcMain.handle("markora:createFileInFolder", async (_event, payload: { directoryPath: string; rawName: string }) => {
    const fileName = normalizeNewMarkdownFileName(payload.rawName);
    if (!fileName) throw new Error("Enter a file name without slashes or leading dots.");
    const destination = path.join(payload.directoryPath, fileName);
    const handle = await fs.open(destination, "wx");
    try {
      await handle.writeFile("", "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    diskBaselines.set(destination, "");
    return destination;
  });

  ipcMain.handle(
    "markora:createLinkedDocument",
    async (_event, payload: { filePath: string; initialContent: string }) => {
      const target = path.resolve(payload.filePath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const handle = await fs.open(target, "wx");
      try {
        await handle.writeFile(payload.initialContent, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      diskBaselines.set(target, payload.initialContent);
      app.addRecentDocument(target);
      return target;
    },
  );

  ipcMain.handle("markora:createFolder", async (_event, payload: { directoryPath: string; rawName: string }) => {
    const name = validateEntryName(payload.rawName);
    if (!name) throw new Error("Enter a folder name without slashes or reserved characters.");
    const destination = path.join(payload.directoryPath, name);
    try {
      await fs.mkdir(destination);
    } catch (cause) {
      throw new Error(describeFsError(cause, name));
    }
    return destination;
  });

  ipcMain.handle("markora:renamePath", async (_event, payload: { fromPath: string; newName: string }) => {
    const name = validateEntryName(payload.newName);
    if (!name) throw new Error(`“${payload.newName.trim()}” is not a valid name.`);
    const destination = path.join(path.dirname(payload.fromPath), name);
    if (destination === payload.fromPath) return destination;
    const caseOnlyRename = destination.toLowerCase() === payload.fromPath.toLowerCase();
    if (!caseOnlyRename && await pathExists(destination)) {
      throw new Error(`A file or folder named “${name}” already exists here.`);
    }
    try {
      await fs.rename(payload.fromPath, destination);
    } catch (cause) {
      throw new Error(describeFsError(cause, path.basename(payload.fromPath)));
    }
    relocateTrackedPaths(payload.fromPath, destination);
    return destination;
  });

  ipcMain.handle(
    "markora:movePaths",
    async (_event, payload: { paths: string[]; targetDirectory: string }): Promise<NativeMoveResult> => {
      const moves: NativePathMove[] = [];
      const errors: string[] = [];
      const target = payload.targetDirectory;
      for (const source of topLevelPaths(payload.paths)) {
        const name = path.basename(source);
        if (path.dirname(source) === target) continue;
        if (isSameOrInside(source, target)) {
          errors.push(`Cannot move “${name}” into itself.`);
          continue;
        }
        const destination = path.join(target, name);
        try {
          if (await pathExists(destination)) {
            errors.push(`“${name}” already exists in the destination folder.`);
            continue;
          }
          await moveEntry(source, destination);
          relocateTrackedPaths(source, destination);
          moves.push({ from: source, to: destination });
        } catch (cause) {
          errors.push(describeFsError(cause, name));
        }
      }
      return { moves, errors };
    },
  );

  ipcMain.handle("markora:trashPaths", async (_event, payload: { paths: string[] }): Promise<NativeTrashResult> => {
    const trashed: string[] = [];
    const deletedPermanently: string[] = [];
    const errors: string[] = [];
    for (const target of topLevelPaths(payload.paths)) {
      try {
        await shell.trashItem(target);
        trashed.push(target);
      } catch {
        // No usable trash (e.g. headless Linux, network drives): delete permanently instead.
        try {
          await fs.rm(target, { recursive: true, force: true });
          deletedPermanently.push(target);
        } catch (cause) {
          errors.push(describeFsError(cause, path.basename(target)));
        }
      }
    }
    return { trashed, deletedPermanently, errors };
  });

  ipcMain.handle(
    "markora:searchFolder",
    async (_event, payload: { rootPath: string; options: FolderSearchOptions }): Promise<FolderSearchResult> => {
      const tree = await scanWorkspaceFolder(fs, path, payload.rootPath);
      return await searchFiles(tree.files, async (filePath) => {
        const stat = await fs.stat(filePath);
        if (stat.size > 4 * 1024 * 1024) return null;
        return await fs.readFile(filePath, "utf8");
      }, payload.options);
    },
  );

  ipcMain.on("markora:watchStart", (event, payload: { watchId: number; filePath: string }) => {
    const managed = managedForWebContents(event.sender);
    if (managed) startDocumentWatcher(managed, payload.watchId, payload.filePath);
  });

  ipcMain.on("markora:watchStop", (event, payload: { watchId: number }) => {
    const managed = managedForWebContents(event.sender);
    if (!managed) return;
    managed.watchers.get(payload.watchId)?.dispose();
    managed.watchers.delete(payload.watchId);
  });

  ipcMain.handle("markora:chooseImage", async (event) => {
    const win = managedForWebContents(event.sender)?.browserWindow ?? getCurrentWindow()?.browserWindow;
    const options: Electron.OpenDialogOptions = {
      title: "Insert Image",
      properties: ["openFile"],
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length) return null;
    const filePath = result.filePaths[0];
    const extension = path.extname(filePath).toLowerCase();
    const mimeType = IMAGE_MIME_TYPES[extension] ?? "image/png";
    const bytes = new Uint8Array(await fs.readFile(filePath));
    return { path: filePath, name: path.basename(filePath), mimeType, bytes };
  });

  ipcMain.on("markora:cancelImageUpload", (_event, payload: { uploadId: string }) => {
    activeImageUploads.get(payload.uploadId)?.abort();
  });

  ipcMain.handle(
    "markora:uploadImage",
    async (
      event,
      request: NativeImageUploadRequest,
    ): Promise<{ ok: true; result: NativeImageUploadResult } | { ok: false; aborted?: boolean; error: string }> => {
      const senderWindow = managedForWebContents(event.sender);
      try {
        const extension = extensionForImage(request.fileName, request.mimeType, request.sourcePath);

        if (request.mode === "custom-cli") {
          const commandTemplate = (request.commandTemplate ?? "").trim();
          if (!commandTemplate) {
            return { ok: false, error: "Set a custom image uploader command in Preferences → Images." };
          }
          let tempFilePath: string | null = null;
          let filePath = request.sourcePath;
          if (!filePath) {
            if (!request.bytes) return { ok: false, error: "No image data available to upload." };
            tempFilePath = path.join(os.tmpdir(), `markora-upload-${crypto.randomUUID()}${extension}`);
            await fs.writeFile(tempFilePath, request.bytes);
            filePath = tempFilePath;
          }

          const abortController = new AbortController();
          activeImageUploads.set(request.uploadId, abortController);
          try {
            const uploaded = await runCustomImageUploader({
              commandTemplate,
              filePath,
              fileName: request.fileName,
              documentPath: request.documentPath,
              signal: abortController.signal,
              onProgress: (progress) => {
                senderWindow?.send("markora:imageUploadProgress", { uploadId: request.uploadId, progress });
              },
            });
            const normalizedUrl = /^[A-Za-z]:[\\/]/u.test(uploaded.url) || uploaded.url.startsWith("\\\\")
              ? pathToFileURL(uploaded.url).href
              : uploaded.url;
            return { ok: true, result: { ...uploaded, url: normalizedUrl } };
          } finally {
            activeImageUploads.delete(request.uploadId);
            if (tempFilePath) {
              await fs.rm(tempFilePath, { force: true }).catch(() => undefined);
            }
          }
        }

        if (request.mode === "path" && request.sourcePath) {
          if (request.documentPath) {
            const docDir = path.dirname(request.documentPath);
            const rel = path.relative(docDir, request.sourcePath);
            if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
              return { ok: true, result: { url: encodeRelativeUrl(rel) } };
            }
          }
          return { ok: true, result: { url: pathToFileURL(request.sourcePath).href } };
        }

        if (request.mode === "copy-assets" && !request.documentPath && request.sourcePath) {
          return { ok: true, result: { url: pathToFileURL(request.sourcePath).href } };
        }

        // Store clipboard screenshots (no sourcePath) or copied assets on disk — never base64.
        if (request.documentPath) {
          const documentStem = path.basename(request.documentPath, path.extname(request.documentPath));
          const assetDirectory = path.join(path.dirname(request.documentPath), `${documentStem}.assets`);
          const destination = await writeUniqueImageFile(assetDirectory, request.fileName, extension, request.sourcePath, request.bytes);
          const rel = path.relative(path.dirname(request.documentPath), destination);
          return { ok: true, result: { url: encodeRelativeUrl(rel) } };
        }

        const fallbackDir = path.join(app.getPath("userData"), "images");
        const destination = await writeUniqueImageFile(fallbackDir, request.fileName, extension, request.sourcePath, request.bytes);
        return { ok: true, result: { url: pathToFileURL(destination).href } };
      } catch (cause) {
        const isAbort = (cause instanceof DOMException || cause instanceof Error) && cause.name === "AbortError";
        const message = cause instanceof Error ? cause.message : String(cause);
        return { ok: false, ...(isAbort ? { aborted: true } : {}), error: message };
      }
    },
  );

  ipcMain.handle("markora:testImageUploader", async (_event, commandTemplate: string): Promise<NativeTestUploaderResult> => {
    const tempFilePath = path.join(os.tmpdir(), `markora-test-${crypto.randomUUID()}.png`);
    await fs.writeFile(tempFilePath, TEST_UPLOADER_PNG);
    let progressSteps = 0;
    try {
      const result = await runCustomImageUploader({
        commandTemplate,
        filePath: tempFilePath,
        fileName: "markora-test.png",
        documentPath: null,
        timeoutMs: 30_000,
        onProgress: () => { progressSteps += 1; },
      });
      return { ok: true, url: result.url, progressSteps };
    } catch (cause) {
      return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
    } finally {
      await fs.rm(tempFilePath, { force: true }).catch(() => undefined);
    }
  });

  ipcMain.on("markora:openExternal", (_event, url: string) => {
    openSafeExternal(url);
  });

  ipcMain.on("markora:revealFile", (_event, filePath: string) => {
    shell.showItemInFolder(filePath);
  });

  ipcMain.on("markora:setThemeSource", (_event, source: NativeThemeSource) => {
    nativeTheme.themeSource = source;
  });

  ipcMain.on("markora:setTitleBarOverlay", (event, overlay: NativeTitleBarOverlay) => {
    const win = managedForWebContents(event.sender)?.browserWindow;
    if (!win || win.isDestroyed() || process.platform === "darwin") return;
    try {
      win.setTitleBarOverlay({
        color: overlay.color,
        symbolColor: overlay.symbolColor,
        ...(typeof overlay.height === "number" ? { height: overlay.height } : {}),
      });
    } catch {
      // Ignore on environments that do not support dynamic titleBarOverlay updates.
    }
  });

  ipcMain.on("markora:editCommand", (event, role: NativeEditRole) => {
    const win = managedForWebContents(event.sender)?.browserWindow;
    if (!win || win.isDestroyed()) return;
    switch (role) {
      case "cut": win.webContents.cut(); break;
      case "copy": win.webContents.copy(); break;
      case "paste": win.webContents.paste(); break;
      case "selectAll": win.webContents.selectAll(); break;
    }
  });

  ipcMain.on("markora:requestClose", (event) => {
    const win = managedForWebContents(event.sender)?.browserWindow;
    if (!win || win.isDestroyed()) return;
    win.close();
  });

  ipcMain.on("markora:setWindowState", (event, state: NativeWindowState) => {
    const win = managedForWebContents(event.sender)?.browserWindow;
    if (!win || win.isDestroyed()) return;
    win.setTitle(state.title);
    if (process.platform === "darwin") {
      win.setDocumentEdited(state.dirty);
      win.setRepresentedFilename(state.filePath ?? "");
    }
  });

  ipcMain.on("markora:syncMenu", (event, state: NativeMenuState) => {
    const managed = managedForWebContents(event.sender);
    if (managed) managed.lastMenuState = state;
    if (!managed || managed === getCurrentWindow()) {
      syncApplicationMenu(state);
    }
  });

  ipcMain.on("markora:forceClose", (event) => {
    const managed = managedForWebContents(event.sender);
    if (!managed || managed.browserWindow.isDestroyed()) return;
    managed.forceClosing = true;
    managed.browserWindow.close();
  });
}

// Handle macOS Finder open-file before and after app readiness.
app.on("open-file", (event, filePath) => {
  event.preventDefault();
  deliverOpenPath(filePath);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine, workingDirectory) => {
    const filePath = resolveCliDocumentPath(commandLine.slice(app.isPackaged ? 1 : 2), workingDirectory);
    if (filePath) {
      deliverOpenPath(filePath);
      return;
    }
    const target = getCurrentWindow();
    if (target && !target.browserWindow.isDestroyed()) {
      if (target.browserWindow.isMinimized()) target.browserWindow.restore();
      target.browserWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerProtocols();
    registerIpcHandlers();
    createMainWindow();

    app.on("activate", () => {
      if (managedWindows.size === 0) createMainWindow({ kind: "blank" });
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
