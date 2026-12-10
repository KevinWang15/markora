/** Pure binary split-pane layout tree and geometry engine for Markora windows.
 * Inspired by Outpost's flat-geometry layout: ratios are preferences that survive
 * narrow window compression, and flat pane bounds prevent editor unmounts on split. */

export type SplitDirection = "columns" | "rows";
export type DropEdge = "left" | "right" | "top" | "bottom";

export type PaneNode =
  | Readonly<{ kind: "pane"; id: string }>
  | Readonly<{
      kind: "split";
      id: string;
      direction: SplitDirection;
      ratio: number;
      first: PaneNode;
      second: PaneNode;
    }>;

export type EditorTab = Readonly<{
  id: string;
  untitled: number;
}>;

export type PaneGroup = Readonly<{
  id: string;
  tabs: readonly EditorTab[];
  activeTabId: string;
}>;

export type PanePlacement =
  | Readonly<{ kind: "tab"; paneId: string; beforeTabId: string | null }>
  | Readonly<{ kind: "pane"; paneId: string; edge: DropEdge }>;

export type WindowPaneState = Readonly<{
  root: PaneNode;
  panes: Readonly<Record<string, PaneGroup>>;
  activePaneId: string;
  zoomedPaneId: string | null;
}>;

export type PaneBounds = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;

export type PaneGeometry = Readonly<{
  id: string;
  bounds: PaneBounds;
}>;

export type DividerGeometry = Readonly<{
  id: string;
  direction: SplitDirection;
  ratio: number;
  bounds: PaneBounds;
  container: PaneBounds;
}>;

/** Visual 1px seam between panes; PaneDivider expands its invisible hit target around it. */
export const PANE_SPLIT_GAP = 1;
export const PANE_MIN_WIDTH = 220;
export const PANE_MIN_HEIGHT = 140;
export const PANE_MIN_RATIO = 0.08;
export const PANE_MAX_RATIO = 0.92;

let nextSequence = 1;
export function allocatePaneId(): string {
  return `pane-${++nextSequence}`;
}
export function allocateSplitId(): string {
  return `split-${++nextSequence}`;
}

export function listPaneIds(node: PaneNode): string[] {
  return node.kind === "pane" ? [node.id] : [...listPaneIds(node.first), ...listPaneIds(node.second)];
}

export function isSplitLayout(node: PaneNode): boolean {
  return node.kind === "split";
}

export function removePaneNode(node: PaneNode, paneId: string): PaneNode | null {
  if (node.kind === "pane") return node.id === paneId ? null : node;
  const first = removePaneNode(node.first, paneId);
  const second = removePaneNode(node.second, paneId);
  if (first && second) return { ...node, first, second };
  return first ?? second;
}

export function replacePaneNode(node: PaneNode, paneId: string, replacement: PaneNode): PaneNode {
  if (node.kind === "pane") return node.id === paneId ? replacement : node;
  const first = replacePaneNode(node.first, paneId, replacement);
  const second = replacePaneNode(node.second, paneId, replacement);
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

export function updateSplitRatio(node: PaneNode, splitId: string, ratio: number): PaneNode {
  if (!Number.isFinite(ratio)) return node;
  const clamped = Math.max(PANE_MIN_RATIO, Math.min(PANE_MAX_RATIO, ratio));
  if (node.kind === "pane") return node;
  if (node.id === splitId) return { ...node, ratio: clamped };
  const first = updateSplitRatio(node.first, splitId, clamped);
  const second = updateSplitRatio(node.second, splitId, clamped);
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

function minimumSize(node: PaneNode): Readonly<{ width: number; height: number }> {
  if (node.kind === "pane") return { width: PANE_MIN_WIDTH, height: PANE_MIN_HEIGHT };
  const a = minimumSize(node.first);
  const b = minimumSize(node.second);
  return node.direction === "columns"
    ? { width: a.width + b.width + PANE_SPLIT_GAP, height: Math.max(a.height, b.height) }
    : { width: Math.max(a.width, b.width), height: a.height + b.height + PANE_SPLIT_GAP };
}

/** Single geometry calculation shared by React pane layout, dividers, and drop hit-testing.
 * Ratios are preferences; small windows compress proportionally without corrupting them. */
export function computePaneLayout(
  width: number,
  height: number,
  root: PaneNode,
  zoomedPaneId: string | null = null,
): Readonly<{ panes: readonly PaneGeometry[]; dividers: readonly DividerGeometry[] }> {
  const panes: PaneGeometry[] = [];
  const dividers: DividerGeometry[] = [];
  const safeWidth = Math.max(0, width);
  const safeHeight = Math.max(0, height);

  const effectiveRoot: PaneNode =
    zoomedPaneId !== null && listPaneIds(root).includes(zoomedPaneId)
      ? { kind: "pane", id: zoomedPaneId }
      : root;

  function visit(node: PaneNode, bounds: PaneBounds) {
    if (node.kind === "pane") {
      panes.push({ id: node.id, bounds });
      return;
    }
    const columns = node.direction === "columns";
    const axis = columns ? "width" : "height";
    const offset = columns ? "x" : "y";
    const gap = Math.min(PANE_SPLIT_GAP, bounds[axis]);
    const extent = Math.max(0, bounds[axis] - gap);
    const minFirst = minimumSize(node.first)[axis];
    const minSecond = minimumSize(node.second)[axis];
    const first = Math.round(
      extent < minFirst + minSecond
        ? (extent * minFirst) / Math.max(1, minFirst + minSecond)
        : Math.max(minFirst, Math.min(extent - minSecond, extent * node.ratio)),
    );
    dividers.push({
      id: node.id,
      direction: node.direction,
      ratio: extent > 0 ? first / extent : 0.5,
      container: bounds,
      bounds: { ...bounds, [offset]: bounds[offset] + first, [axis]: gap },
    });
    visit(node.first, { ...bounds, [axis]: first });
    visit(node.second, { ...bounds, [offset]: bounds[offset] + first + gap, [axis]: Math.max(0, extent - first) });
  }

  visit(effectiveRoot, { x: 0, y: 0, width: safeWidth, height: safeHeight });
  return { panes, dividers };
}

export function createInitialPaneState(initialTab: EditorTab = { id: "tab-1", untitled: 1 }, paneId = "pane-1"): WindowPaneState {
  return {
    root: { kind: "pane", id: paneId },
    panes: {
      [paneId]: {
        id: paneId,
        tabs: [initialTab],
        activeTabId: initialTab.id,
      },
    },
    activePaneId: paneId,
    zoomedPaneId: null,
  };
}

export function findPaneForTab(state: WindowPaneState, tabId: string): PaneGroup | null {
  for (const id of listPaneIds(state.root)) {
    const group = state.panes[id];
    if (group?.tabs.some((tab) => tab.id === tabId)) return group;
  }
  return null;
}

export function allTabsInState(state: WindowPaneState): EditorTab[] {
  const result: EditorTab[] = [];
  for (const id of listPaneIds(state.root)) {
    const group = state.panes[id];
    if (group) result.push(...group.tabs);
  }
  return result;
}

export function countTabsInState(state: WindowPaneState): number {
  let count = 0;
  for (const id of listPaneIds(state.root)) {
    count += state.panes[id]?.tabs.length ?? 0;
  }
  return count;
}

export function activatePane(state: WindowPaneState, paneId: string): WindowPaneState {
  if (!state.panes[paneId]) return state;
  const zoomedPaneId = state.zoomedPaneId && state.zoomedPaneId !== paneId ? null : state.zoomedPaneId;
  if (state.activePaneId === paneId && state.zoomedPaneId === zoomedPaneId) return state;
  return { ...state, activePaneId: paneId, zoomedPaneId };
}

export function activateTabInState(state: WindowPaneState, paneId: string, tabId: string): WindowPaneState {
  const group = state.panes[paneId];
  if (!group || !group.tabs.some((tab) => tab.id === tabId)) return state;
  const zoomedPaneId = state.zoomedPaneId && state.zoomedPaneId !== paneId ? null : state.zoomedPaneId;
  if (state.activePaneId === paneId && group.activeTabId === tabId && state.zoomedPaneId === zoomedPaneId) {
    return state;
  }
  return {
    ...state,
    activePaneId: paneId,
    zoomedPaneId,
    panes: {
      ...state.panes,
      [paneId]: { ...group, activeTabId: tabId },
    },
  };
}

export function insertTabInPane(
  state: WindowPaneState,
  paneId: string,
  tab: EditorTab,
  options: Readonly<{ beforeTabId?: string | null; afterActive?: boolean; activate?: boolean }> = {},
): WindowPaneState {
  const group = state.panes[paneId];
  if (!group) return state;
  const nextTabs = [...group.tabs];
  let insertAt = nextTabs.length;
  if (options.beforeTabId !== undefined) {
    if (options.beforeTabId !== null) {
      const idx = nextTabs.findIndex((entry) => entry.id === options.beforeTabId);
      if (idx >= 0) insertAt = idx;
    }
  } else if (options.afterActive) {
    const idx = nextTabs.findIndex((entry) => entry.id === group.activeTabId);
    insertAt = idx < 0 ? nextTabs.length : idx + 1;
  }
  nextTabs.splice(insertAt, 0, tab);
  const activate = options.activate !== false;
  return {
    ...state,
    activePaneId: activate ? paneId : state.activePaneId,
    zoomedPaneId: activate && state.zoomedPaneId && state.zoomedPaneId !== paneId ? null : state.zoomedPaneId,
    panes: {
      ...state.panes,
      [paneId]: {
        ...group,
        tabs: nextTabs,
        activeTabId: activate ? tab.id : group.activeTabId,
      },
    },
  };
}

export function removeTabFromState(
  state: WindowPaneState,
  paneId: string,
  tabId: string,
  createFallbackTab?: () => EditorTab,
): WindowPaneState {
  const group = state.panes[paneId];
  if (!group) return state;
  const index = group.tabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return state;
  const remaining = group.tabs.filter((tab) => tab.id !== tabId);
  if (remaining.length > 0) {
    const nextActiveTabId =
      group.activeTabId === tabId
        ? (group.tabs[index + 1] ?? group.tabs[index - 1]).id
        : group.activeTabId;
    return {
      ...state,
      panes: {
        ...state.panes,
        [paneId]: { ...group, tabs: remaining, activeTabId: nextActiveTabId },
      },
    };
  }

  // Last tab in this pane: collapse the pane if others exist.
  const nextRoot = removePaneNode(state.root, paneId);
  if (nextRoot) {
    const remainingIds = listPaneIds(nextRoot);
    const oldOrder = listPaneIds(state.root);
    const oldPaneIndex = oldOrder.indexOf(paneId);
    const nextPanes = { ...state.panes };
    delete nextPanes[paneId];
    const nextActivePaneId =
      state.activePaneId === paneId
        ? remainingIds[Math.min(oldPaneIndex, remainingIds.length - 1)] ?? remainingIds[0]
        : state.activePaneId;
    const nextZoom =
      nextRoot.kind === "split" && state.zoomedPaneId && state.zoomedPaneId !== paneId
        ? state.zoomedPaneId
        : null;
    return {
      root: nextRoot,
      panes: nextPanes,
      activePaneId: nextActivePaneId,
      zoomedPaneId: nextZoom,
    };
  }

  // Last tab in the last pane of the window.
  if (!createFallbackTab) return state;
  const fresh = createFallbackTab();
  return {
    ...state,
    zoomedPaneId: null,
    panes: {
      [paneId]: { id: paneId, tabs: [fresh], activeTabId: fresh.id },
    },
  };
}

export function splitPaneWithTabs(
  state: WindowPaneState,
  targetPaneId: string,
  edge: DropEdge,
  tabs: readonly EditorTab[],
  activeTabId: string,
  newPaneId = allocatePaneId(),
  splitId = allocateSplitId(),
): WindowPaneState {
  if (!state.panes[targetPaneId] || !tabs.length) return state;
  const before = edge === "left" || edge === "top";
  const direction: SplitDirection = edge === "left" || edge === "right" ? "columns" : "rows";
  const targetLeaf: PaneNode = { kind: "pane", id: targetPaneId };
  const newLeaf: PaneNode = { kind: "pane", id: newPaneId };
  const nextRoot = replacePaneNode(state.root, targetPaneId, {
    kind: "split",
    id: splitId,
    direction,
    ratio: 0.5,
    first: before ? newLeaf : targetLeaf,
    second: before ? targetLeaf : newLeaf,
  });
  const resolvedActive = tabs.some((tab) => tab.id === activeTabId) ? activeTabId : tabs[0].id;
  return {
    root: nextRoot,
    panes: {
      ...state.panes,
      [newPaneId]: { id: newPaneId, tabs: [...tabs], activeTabId: resolvedActive },
    },
    activePaneId: newPaneId,
    zoomedPaneId: null,
  };
}

export function reorderTabInPane(
  state: WindowPaneState,
  paneId: string,
  tabId: string,
  beforeTabId: string | null,
): WindowPaneState {
  const group = state.panes[paneId];
  if (!group || tabId === beforeTabId) return state;
  const from = group.tabs.findIndex((tab) => tab.id === tabId);
  if (from < 0) return state;
  if (beforeTabId !== null && !group.tabs.some((tab) => tab.id === beforeTabId)) return state;
  const list = [...group.tabs];
  const [moved] = list.splice(from, 1);
  const to = beforeTabId === null ? list.length : list.findIndex((tab) => tab.id === beforeTabId);
  list.splice(to < 0 ? list.length : to, 0, moved);
  return {
    ...state,
    activePaneId: paneId,
    panes: {
      ...state.panes,
      [paneId]: { ...group, tabs: list, activeTabId: tabId },
    },
  };
}

/** Move a single tab to any tab bar slot or split edge within the same window. */
export function moveTabInWindow(
  state: WindowPaneState,
  sourcePaneId: string,
  tabId: string,
  placement: PanePlacement,
  newPaneId?: string,
  splitId?: string,
): WindowPaneState {
  const sourceGroup = state.panes[sourcePaneId];
  if (!sourceGroup) return state;
  const tab = sourceGroup.tabs.find((entry) => entry.id === tabId);
  if (!tab) return state;

  if (placement.kind === "tab") {
    if (placement.paneId === sourcePaneId) {
      return reorderTabInPane(state, sourcePaneId, tabId, placement.beforeTabId);
    }
    if (!state.panes[placement.paneId]) return state;
    const without = removeTabFromState(state, sourcePaneId, tabId);
    return insertTabInPane(without, placement.paneId, tab, {
      beforeTabId: placement.beforeTabId,
      activate: true,
    });
  }

  // Splitting a pane with a tab.
  if (!state.panes[placement.paneId]) return state;
  if (placement.paneId === sourcePaneId && sourceGroup.tabs.length <= 1) {
    // Cannot split a lone tab against its own pane.
    return state;
  }
  const without = removeTabFromState(state, sourcePaneId, tabId);
  return splitPaneWithTabs(without, placement.paneId, placement.edge, [tab], tab.id, newPaneId, splitId);
}

/** Move an entire pane (all its tabs) onto another pane's tab bar or split edge. */
export function movePaneInWindow(
  state: WindowPaneState,
  sourcePaneId: string,
  placement: PanePlacement,
  newPaneId?: string,
  splitId?: string,
): WindowPaneState {
  const sourceGroup = state.panes[sourcePaneId];
  if (!sourceGroup || !sourceGroup.tabs.length) return state;
  if (placement.paneId === sourcePaneId || !state.panes[placement.paneId]) return state;

  const nextRoot = removePaneNode(state.root, sourcePaneId);
  if (!nextRoot) return state;
  const nextPanes = { ...state.panes };
  delete nextPanes[sourcePaneId];
  const stripped: WindowPaneState = {
    root: nextRoot,
    panes: nextPanes,
    activePaneId: placement.paneId,
    zoomedPaneId: null,
  };

  if (placement.kind === "tab") {
    const target = stripped.panes[placement.paneId];
    if (!target) return state;
    const nextTabs = [...target.tabs];
    const insertAt =
      placement.beforeTabId === null
        ? nextTabs.length
        : Math.max(0, nextTabs.findIndex((entry) => entry.id === placement.beforeTabId));
    nextTabs.splice(insertAt, 0, ...sourceGroup.tabs);
    return {
      ...stripped,
      activePaneId: placement.paneId,
      panes: {
        ...stripped.panes,
        [placement.paneId]: {
          ...target,
          tabs: nextTabs,
          activeTabId: sourceGroup.activeTabId,
        },
      },
    };
  }

  return splitPaneWithTabs(
    stripped,
    placement.paneId,
    placement.edge,
    sourceGroup.tabs,
    sourceGroup.activeTabId,
    newPaneId,
    splitId,
  );
}

export function toggleZoomPane(state: WindowPaneState, paneId: string): WindowPaneState {
  if (state.root.kind !== "split" || !state.panes[paneId]) return state;
  return {
    ...state,
    activePaneId: paneId,
    zoomedPaneId: state.zoomedPaneId === paneId ? null : paneId,
  };
}

export function focusAdjacentPane(state: WindowPaneState, delta: 1 | -1): WindowPaneState {
  const ids = listPaneIds(state.root);
  if (ids.length < 2) return state;
  const index = ids.indexOf(state.activePaneId);
  const nextId = ids[(index + delta + ids.length) % ids.length];
  return activatePane(state, nextId);
}

export function resizePaneSplit(state: WindowPaneState, splitId: string, ratio: number): WindowPaneState {
  const nextRoot = updateSplitRatio(state.root, splitId, ratio);
  return nextRoot === state.root ? state : { ...state, root: nextRoot };
}

/** Resolve which drop edge (or center merge) a point hits inside a pane body rect. */
export function resolvePaneBodyDrop(
  bounds: PaneBounds,
  x: number,
  y: number,
  options: Readonly<{ samePane: boolean; sourceTabCount: number; draggingWholePane: boolean }>,
): Readonly<{ placement: PanePlacement; highlight: PaneBounds }> | null {
  if (x < bounds.x || x >= bounds.x + bounds.width || y < bounds.y || y >= bounds.y + bounds.height) {
    return null;
  }
  if (bounds.width <= 0 || bounds.height <= 0) return null;

  if (options.samePane) {
    if (options.draggingWholePane || options.sourceTabCount <= 1) return null;
  }

  const distances: Record<DropEdge, number> = {
    left: (x - bounds.x) / bounds.width,
    right: (bounds.x + bounds.width - x) / bounds.width,
    top: (y - bounds.y) / bounds.height,
    bottom: (bounds.y + bounds.height - y) / bounds.height,
  };
  const edge = (Object.keys(distances) as DropEdge[]).sort((a, b) => distances[a] - distances[b])[0];

  // When dragging into a DIFFERENT pane, the inner center merges into its tabs;
  // edges split that pane into two halves (VS Code + Outpost UX).
  if (!options.samePane && distances[edge] > 0.28) {
    return {
      placement: { kind: "tab", paneId: "", beforeTabId: null },
      highlight: bounds,
    };
  }

  const horizontal = edge === "left" || edge === "right";
  if (horizontal) {
    const half = Math.floor(bounds.width / 2);
    return {
      placement: { kind: "pane", paneId: "", edge },
      highlight: {
        x: edge === "right" ? bounds.x + bounds.width - half : bounds.x,
        y: bounds.y,
        width: half,
        height: bounds.height,
      },
    };
  }
  const half = Math.floor(bounds.height / 2);
  return {
    placement: { kind: "pane", paneId: "", edge },
    highlight: {
      x: bounds.x,
      y: edge === "bottom" ? bounds.y + bounds.height - half : bounds.y,
      width: bounds.width,
      height: half,
    },
  };
}

/** Validate layout invariants at state boundaries. */
export function validatePaneState(state: WindowPaneState): void {
  const leafIds = listPaneIds(state.root);
  const seenPanes = new Set<string>();
  const seenTabs = new Set<string>();
  const seenSplits = new Set<string>();

  const walk = (node: PaneNode) => {
    if (node.kind === "pane") {
      if (seenPanes.has(node.id)) throw new Error(`Duplicate pane ID: ${node.id}`);
      seenPanes.add(node.id);
    } else {
      if (seenSplits.has(node.id)) throw new Error(`Duplicate split ID: ${node.id}`);
      seenSplits.add(node.id);
      if (!Number.isFinite(node.ratio) || node.ratio < 0.05 || node.ratio > 0.95) {
        throw new Error(`Invalid split ratio: ${node.ratio}`);
      }
      walk(node.first);
      walk(node.second);
    }
  };
  walk(state.root);

  for (const id of leafIds) {
    const group = state.panes[id];
    if (!group || !group.tabs.length) throw new Error(`Pane ${id} must contain at least one tab.`);
    let foundActive = false;
    for (const tab of group.tabs) {
      if (seenTabs.has(tab.id)) throw new Error(`Duplicate tab ID: ${tab.id}`);
      seenTabs.add(tab.id);
      if (tab.id === group.activeTabId) foundActive = true;
    }
    if (!foundActive) throw new Error(`Pane ${id} activeTabId ${group.activeTabId} is missing.`);
  }
  if (!seenPanes.has(state.activePaneId)) {
    throw new Error(`Active pane ${state.activePaneId} is not in the layout tree.`);
  }
  if (state.zoomedPaneId !== null && (!seenPanes.has(state.zoomedPaneId) || state.root.kind !== "split")) {
    throw new Error(`Invalid zoomed pane ${state.zoomedPaneId}.`);
  }
}
