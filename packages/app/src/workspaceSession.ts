import {
  PANE_MAX_RATIO,
  PANE_MIN_RATIO,
  type EditorTab,
  type PaneGroup,
  type PaneNode,
  type SplitDirection,
  type WindowPaneState,
} from "./paneLayout";

export const WORKSPACE_SESSION_KEY = "markora-app.workspace-session";

export type StoredPaneEntry = Readonly<{
  paths: readonly string[];
  activeIndex: number;
}>;

export type StoredWorkspaceSession = Readonly<{
  version: 1;
  root: PaneNode;
  panes: Readonly<Record<string, StoredPaneEntry>>;
  activePaneId: string;
}>;

function isValidPaneId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 64;
}

function clampRatio(value: unknown): number {
  const num = typeof value === "number" && Number.isFinite(value) ? value : 0.5;
  return Math.min(PANE_MAX_RATIO, Math.max(PANE_MIN_RATIO, num));
}

function sanitizeNode(raw: unknown, depth = 0): PaneNode | null {
  if (!raw || typeof raw !== "object" || depth > 16) return null;
  const candidate = raw as Record<string, unknown>;
  if (candidate.kind === "pane" && isValidPaneId(candidate.id)) {
    return { kind: "pane", id: candidate.id };
  }
  if (
    candidate.kind === "split"
    && isValidPaneId(candidate.id)
    && (candidate.direction === "columns" || candidate.direction === "rows")
  ) {
    const first = sanitizeNode(candidate.first, depth + 1);
    const second = sanitizeNode(candidate.second, depth + 1);
    if (!first && !second) return null;
    if (!first) return second;
    if (!second) return first;
    return {
      kind: "split",
      id: candidate.id,
      direction: candidate.direction as SplitDirection,
      ratio: clampRatio(candidate.ratio),
      first,
      second,
    };
  }
  return null;
}

function pruneTree(node: PaneNode, keepPaneIds: ReadonlySet<string>): PaneNode | null {
  if (node.kind === "pane") {
    return keepPaneIds.has(node.id) ? node : null;
  }
  const first = pruneTree(node.first, keepPaneIds);
  const second = pruneTree(node.second, keepPaneIds);
  if (!first && !second) return null;
  if (!first) return second;
  if (!second) return first;
  return { ...node, first, second };
}

function firstPaneId(node: PaneNode): string {
  return node.kind === "pane" ? node.id : firstPaneId(node.first);
}

/** Capture only persisted disk-backed tabs and the current split layout for session restore. */
export function captureWorkspaceSession(
  state: WindowPaneState,
  getTabPath: (tabId: string) => string | null,
): StoredWorkspaceSession | null {
  const panes: Record<string, StoredPaneEntry> = {};
  const keepIds = new Set<string>();
  const seenPaths = new Set<string>();

  for (const [paneId, group] of Object.entries(state.panes)) {
    const paths: string[] = [];
    let activeIndex = 0;
    for (const tab of group.tabs) {
      const filePath = getTabPath(tab.id);
      if (!filePath || seenPaths.has(filePath)) continue;
      seenPaths.add(filePath);
      if (tab.id === group.activeTabId) activeIndex = paths.length;
      paths.push(filePath);
    }
    if (paths.length > 0) {
      panes[paneId] = {
        paths,
        activeIndex: Math.min(activeIndex, paths.length - 1),
      };
      keepIds.add(paneId);
    }
  }

  if (keepIds.size === 0) return null;
  const root = pruneTree(state.root, keepIds);
  if (!root) return null;

  const activePaneId = keepIds.has(state.activePaneId) ? state.activePaneId : firstPaneId(root);
  return {
    version: 1,
    root,
    panes,
    activePaneId,
  };
}

/** Read and validate a stored workspace session from storage. */
export function readStoredWorkspaceSession(
  storage: Pick<Storage, "getItem"> = localStorage,
): StoredWorkspaceSession | null {
  try {
    const raw = storage.getItem(WORKSPACE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return null;
    const root = sanitizeNode(parsed.root);
    if (!root || !parsed.panes || typeof parsed.panes !== "object") return null;

    const rawPanes = parsed.panes as Record<string, unknown>;
    const panes: Record<string, StoredPaneEntry> = {};
    const keepIds = new Set<string>();
    const seenPaths = new Set<string>();

    for (const [paneId, value] of Object.entries(rawPanes)) {
      if (!isValidPaneId(paneId) || !value || typeof value !== "object") continue;
      const entry = value as Record<string, unknown>;
      if (!Array.isArray(entry.paths)) continue;
      const paths: string[] = [];
      for (const candidate of entry.paths) {
        if (typeof candidate === "string" && candidate.trim() && !seenPaths.has(candidate)) {
          seenPaths.add(candidate);
          paths.push(candidate);
        }
      }
      if (!paths.length) continue;
      const rawIdx = typeof entry.activeIndex === "number" && Number.isInteger(entry.activeIndex) ? entry.activeIndex : 0;
      panes[paneId] = {
        paths,
        activeIndex: Math.max(0, Math.min(paths.length - 1, rawIdx)),
      };
      keepIds.add(paneId);
    }

    const pruned = pruneTree(root, keepIds);
    if (!pruned) return null;
    const activePaneId =
      typeof parsed.activePaneId === "string" && keepIds.has(parsed.activePaneId)
        ? parsed.activePaneId
        : firstPaneId(pruned);
    return {
      version: 1,
      root: pruned,
      panes,
      activePaneId,
    };
  } catch {
    return null;
  }
}

export function storeWorkspaceSession(
  session: StoredWorkspaceSession | null,
  storage: Pick<Storage, "setItem" | "removeItem"> = localStorage,
) {
  try {
    if (!session) storage.removeItem(WORKSPACE_SESSION_KEY);
    else storage.setItem(WORKSPACE_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

/** Collect every unique file path referenced by a stored workspace session. */
export function listSessionPaths(session: StoredWorkspaceSession): readonly string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const group of Object.values(session.panes)) {
    for (const filePath of group.paths) {
      if (!seen.has(filePath)) {
        seen.add(filePath);
        result.push(filePath);
      }
    }
  }
  return result;
}

/** Rebuild a valid WindowPaneState from a stored session and loaded disk contents.
 * Any files that no longer exist are skipped cleanly and emptied panes collapse. */
export function rebuildPaneStateFromSession(
  session: StoredWorkspaceSession,
  loadedContents: ReadonlyMap<string, string>,
  nextTabId: () => string,
): Readonly<{ state: WindowPaneState; tabFiles: ReadonlyMap<string, Readonly<{ path: string; content: string }>> }> | null {
  const panes: Record<string, PaneGroup> = {};
  const keepIds = new Set<string>();
  const tabFiles = new Map<string, Readonly<{ path: string; content: string }>>();

  for (const [paneId, entry] of Object.entries(session.panes)) {
    const tabs: EditorTab[] = [];
    let activeTabId = "";

    for (let i = 0; i < entry.paths.length; i += 1) {
      const filePath = entry.paths[i];
      const content = loadedContents.get(filePath);
      if (content === undefined) continue;
      const id = nextTabId();
      tabs.push({ id, untitled: 0 });
      tabFiles.set(id, { path: filePath, content });
      if (i === entry.activeIndex || !activeTabId) {
        activeTabId = id;
      }
    }

    if (tabs.length > 0) {
      panes[paneId] = { id: paneId, tabs, activeTabId };
      keepIds.add(paneId);
    }
  }

  if (keepIds.size === 0) return null;
  const root = pruneTree(session.root, keepIds);
  if (!root) return null;

  const activePaneId = keepIds.has(session.activePaneId) ? session.activePaneId : firstPaneId(root);
  return {
    state: {
      root,
      panes,
      activePaneId,
      zoomedPaneId: null,
    },
    tabFiles,
  };
}
