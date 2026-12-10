import { describe, expect, it } from "vitest";
import {
  activatePane,
  activateTabInState,
  allTabsInState,
  computePaneLayout,
  createInitialPaneState,
  findPaneForTab,
  focusAdjacentPane,
  insertTabInPane,
  listPaneIds,
  movePaneInWindow,
  moveTabInWindow,
  PANE_SPLIT_GAP,
  removeTabFromState,
  reorderTabInPane,
  resizePaneSplit,
  resolvePaneBodyDrop,
  splitPaneWithTabs,
  toggleZoomPane,
  validatePaneState,
} from "../src/paneLayout";

describe("paneLayout", () => {
  it("computes flat geometry for nested column and row splits while preserving ratios under compression", () => {
    let state = createInitialPaneState({ id: "t1", untitled: 1 }, "p1");
    state = splitPaneWithTabs(state, "p1", "right", [{ id: "t2", untitled: 2 }], "t2", "p2", "s1");
    state = splitPaneWithTabs(state, "p2", "bottom", [{ id: "t3", untitled: 3 }], "t3", "p3", "s2");
    state = resizePaneSplit(state, "s1", 0.3);
    validatePaneState(state);

    const wide = computePaneLayout(1001, 601, state.root);
    expect(wide.panes.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(wide.dividers).toHaveLength(2);
    expect(wide.panes[0].bounds).toEqual({ x: 0, y: 0, width: 300, height: 601 });
    expect(wide.panes[1].bounds).toEqual({ x: 301, y: 0, width: 700, height: 300 });
    expect(wide.panes[2].bounds).toEqual({ x: 301, y: 301, width: 700, height: 300 });
    expect(wide.dividers[0].bounds).toEqual({ x: 300, y: 0, width: PANE_SPLIT_GAP, height: 601 });

    // Narrow window compresses proportionally without mutating stored ratio (0.3)
    const narrow = computePaneLayout(301, 201, state.root);
    expect(narrow.panes[0].bounds.width).toBeGreaterThan(0);
    expect(narrow.panes[1].bounds.width).toBeGreaterThan(0);
    expect(state.root.kind === "split" && state.root.ratio).toBe(0.3);

    // Zoom expands a single pane to fill the full stage with no dividers
    const zoomed = computePaneLayout(1001, 601, state.root, "p3");
    expect(zoomed.panes).toEqual([{ id: "p3", bounds: { x: 0, y: 0, width: 1001, height: 601 } }]);
    expect(zoomed.dividers).toHaveLength(0);
  });

  it("reorders, moves, splits, and collapses panes cleanly", () => {
    let state = createInitialPaneState({ id: "t1", untitled: 1 }, "p1");
    state = insertTabInPane(state, "p1", { id: "t2", untitled: 2 }, { afterActive: true });
    state = insertTabInPane(state, "p1", { id: "t3", untitled: 3 }, { afterActive: true });
    expect(state.panes.p1.tabs.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);

    // Reorder t3 before t1
    state = reorderTabInPane(state, "p1", "t3", "t1");
    expect(state.panes.p1.tabs.map((t) => t.id)).toEqual(["t3", "t1", "t2"]);
    expect(state.panes.p1.activeTabId).toBe("t3");

    // Drag t2 to the right edge of its own pane → splits into p2
    state = moveTabInWindow(state, "p1", "t2", { kind: "pane", paneId: "p1", edge: "right" }, "p2", "s1");
    validatePaneState(state);
    expect(listPaneIds(state.root)).toEqual(["p1", "p2"]);
    expect(state.panes.p1.tabs.map((t) => t.id)).toEqual(["t3", "t1"]);
    expect(state.panes.p2.tabs.map((t) => t.id)).toEqual(["t2"]);
    expect(state.activePaneId).toBe("p2");

    // Dragging a lone tab onto its own pane edge is a no-op
    const unchanged = moveTabInWindow(state, "p2", "t2", { kind: "pane", paneId: "p2", edge: "bottom" }, "p3", "s2");
    expect(unchanged).toBe(state);

    // Move t2 back into p1 before t1 → p2 collapses automatically
    state = moveTabInWindow(state, "p2", "t2", { kind: "tab", paneId: "p1", beforeTabId: "t1" });
    validatePaneState(state);
    expect(listPaneIds(state.root)).toEqual(["p1"]);
    expect(state.panes.p1.tabs.map((t) => t.id)).toEqual(["t3", "t2", "t1"]);
    expect(state.panes.p1.activeTabId).toBe("t2");
  });

  it("moves whole panes between splits and merges whole panes into another tab bar", () => {
    let state = createInitialPaneState({ id: "t1", untitled: 1 }, "p1");
    state = splitPaneWithTabs(
      state,
      "p1",
      "right",
      [{ id: "t2", untitled: 2 }, { id: "t3", untitled: 3 }],
      "t3",
      "p2",
      "s1",
    );
    // Move whole pane p2 to the top of p1
    state = movePaneInWindow(state, "p2", { kind: "pane", paneId: "p1", edge: "top" }, "p3", "s2");
    validatePaneState(state);
    expect(state.root.kind).toBe("split");
    if (state.root.kind === "split") {
      expect(state.root.direction).toBe("rows");
      expect(listPaneIds(state.root)).toEqual(["p3", "p1"]);
    }
    expect(state.panes.p3.activeTabId).toBe("t3");

    // Merge whole pane p3 into p1's tab bar before t1
    state = movePaneInWindow(state, "p3", { kind: "tab", paneId: "p1", beforeTabId: "t1" });
    validatePaneState(state);
    expect(listPaneIds(state.root)).toEqual(["p1"]);
    expect(state.panes.p1.tabs.map((t) => t.id)).toEqual(["t2", "t3", "t1"]);
    expect(state.panes.p1.activeTabId).toBe("t3");
  });

  it("handles zoom, adjacent pane focus, fallback tab on last close, and helpers", () => {
    let state = createInitialPaneState({ id: "t1", untitled: 1 }, "p1");
    // Zooming a single unsplit pane is a no-op
    expect(toggleZoomPane(state, "p1").zoomedPaneId).toBeNull();

    state = splitPaneWithTabs(state, "p1", "right", [{ id: "t2", untitled: 2 }], "t2", "p2", "s1");
    state = toggleZoomPane(state, "p2");
    expect(state.zoomedPaneId).toBe("p2");
    // Focusing another pane clears zoom so it becomes visible
    state = focusAdjacentPane(state, 1);
    expect(state.activePaneId).toBe("p1");
    expect(state.zoomedPaneId).toBeNull();

    expect(findPaneForTab(state, "t2")?.id).toBe("p2");
    expect(allTabsInState(state).map((t) => t.id)).toEqual(["t1", "t2"]);

    // Closing last tab in p2 collapses back to p1
    state = removeTabFromState(state, "p2", "t2");
    expect(listPaneIds(state.root)).toEqual(["p1"]);
    expect(activatePane(state, "p1")).toBe(state);
    expect(activateTabInState(state, "p1", "t1")).toBe(state);

    // Closing last tab in last pane creates fallback tab
    state = removeTabFromState(state, "p1", "t1", () => ({ id: "t-fresh", untitled: 1 }));
    validatePaneState(state);
    expect(state.panes.p1.tabs.map((t) => t.id)).toEqual(["t-fresh"]);
  });

  it("resolves pane body edge splits and cross-pane center merges accurately", () => {
    const bounds = { x: 100, y: 50, width: 400, height: 300 };

    // Same pane with 1 tab -> null (no self-split)
    expect(resolvePaneBodyDrop(bounds, 480, 200, { samePane: true, sourceTabCount: 1, draggingWholePane: false })).toBeNull();

    // Same pane with 2 tabs near right edge -> split right
    const right = resolvePaneBodyDrop(bounds, 450, 200, { samePane: true, sourceTabCount: 2, draggingWholePane: false });
    expect(right?.placement).toEqual({ kind: "pane", paneId: "", edge: "right" });
    expect(right?.highlight).toEqual({ x: 300, y: 50, width: 200, height: 300 });

    // Different pane center -> merge into tab bar, full-pane highlight
    const center = resolvePaneBodyDrop(bounds, 300, 200, { samePane: false, sourceTabCount: 1, draggingWholePane: false });
    expect(center?.placement).toEqual({ kind: "tab", paneId: "", beforeTabId: null });
    expect(center?.highlight).toEqual(bounds);

    // Different pane near top edge -> split top
    const top = resolvePaneBodyDrop(bounds, 300, 70, { samePane: false, sourceTabCount: 1, draggingWholePane: false });
    expect(top?.placement).toEqual({ kind: "pane", paneId: "", edge: "top" });
    expect(top?.highlight).toEqual({ x: 100, y: 50, width: 400, height: 150 });
  });
});
