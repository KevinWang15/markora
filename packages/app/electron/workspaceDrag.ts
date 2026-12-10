import { screen, type BrowserWindow, type Point } from "electron";
import { resolvePaneBodyDrop, type PaneBounds, type PanePlacement } from "../src/paneLayout";
import { DragPreview } from "./dragPreview";
import type {
  DragItemIdentity,
  DragStartRequest,
  PaneBarRect,
  WindowDragGeometry,
  WorkspaceDragVisualState,
} from "./protocol";

export interface DragTargetWindow {
  readonly id: number;
  readonly browserWindow: BrowserWindow;
  geometry: WindowDragGeometry | null;
  sendDragState(state: WorkspaceDragVisualState | null): void;
  requestGeometry(): void;
}

export interface WorkspaceDragHost {
  windows(): DragTargetWindow[];
  useSyntheticCursor(): boolean;
  commitLocalDrop(window: DragTargetWindow, item: DragItemIdentity, placement: PanePlacement): void;
  commitCrossWindowDrop(
    source: DragTargetWindow,
    item: DragItemIdentity,
    target: DragTargetWindow | null,
    placement: PanePlacement,
    point: Point,
  ): Promise<void>;
}

type DropDestination =
  | Readonly<{
      kind: "place";
      target: DragTargetWindow;
      placement: PanePlacement;
      highlight: PaneBounds | null;
      tabBarDrop: boolean;
      scroll: -1 | 0 | 1;
    }>
  | Readonly<{ kind: "detach" }>
  | Readonly<{ kind: "cancel" }>;

interface ActiveDrag {
  source: DragTargetWindow;
  request: DragStartRequest;
  item: DragItemIdentity;
  destination: DropDestination;
  preview: DragPreview;
  sourceOpacity: number | null;
  syntheticPoint: Point | null;
  lastBroadcastKey: string;
}

function tabBarDropAt(
  win: DragTargetWindow,
  point: Point,
  draggedTabId: string | undefined,
): Readonly<{ paneId: string; beforeTabId: string | null; scroll: -1 | 0 | 1; bar: PaneBarRect }> | null {
  const geom = win.geometry;
  if (!geom) return null;
  const origin = win.browserWindow.getContentBounds();
  const zoom = win.browserWindow.webContents.getZoomFactor() || 1;
  const x = (point.x - origin.x) / zoom;
  const y = (point.y - origin.y) / zoom;

  for (const bar of geom.tabBars) {
    if (y < bar.top || y >= bar.bottom || x < bar.left || x >= bar.right) continue;
    const moving = draggedTabId ? bar.tabs.find((tab) => tab.id === draggedTabId) : undefined;
    let beforeTabId: string | null;
    if (moving && x >= moving.left && x < moving.right) {
      beforeTabId = draggedTabId!;
    } else {
      beforeTabId = bar.tabs.find((tab) => x < (tab.left + tab.right) / 2)?.id ?? null;
    }
    let scroll: -1 | 0 | 1 = 0;
    if (x >= bar.left && x <= bar.viewportRight) {
      if (x < bar.left + 24) scroll = -1;
      else if (x > bar.viewportRight - 24) scroll = 1;
    }
    return { paneId: bar.paneId, beforeTabId, scroll, bar };
  }
  return null;
}

function paneDropAt(
  win: DragTargetWindow,
  point: Point,
  source: DragTargetWindow,
  request: DragStartRequest,
): Readonly<{ placement: PanePlacement; highlight: PaneBounds }> | null {
  const geom = win.geometry;
  if (!geom) return null;
  const origin = win.browserWindow.getContentBounds();
  const zoom = win.browserWindow.webContents.getZoomFactor() || 1;
  const x = (point.x - origin.x) / zoom;
  const y = (point.y - origin.y) / zoom;

  for (const pane of geom.panes) {
    const samePane = win === source && pane.paneId === request.paneId;
    const hit = resolvePaneBodyDrop(pane, x, y, {
      samePane,
      sourceTabCount: pane.tabCount,
      draggingWholePane: request.kind === "pane",
    });
    if (!hit) continue;
    const placement: PanePlacement =
      hit.placement.kind === "tab"
        ? { kind: "tab", paneId: pane.paneId, beforeTabId: null }
        : { kind: "pane", paneId: pane.paneId, edge: hit.placement.edge };
    return { placement, highlight: hit.highlight };
  }
  return null;
}

/** Coordinates live tab and pane drags across all open Markora windows.
 * Uses screen-coordinate hit-testing and a click-through native DragPreview. */
export class WorkspaceDragController {
  private drag: ActiveDrag | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly host: WorkspaceDragHost) {}

  get active(): boolean {
    return this.drag !== null;
  }

  start(source: DragTargetWindow, request: DragStartRequest) {
    this.cancel();
    if (source.browserWindow.isDestroyed()) return;

    // Ask every open window for fresh tab-bar & pane geometry right as the drag begins.
    for (const win of this.host.windows()) win.requestGeometry();

    const item: DragItemIdentity =
      request.kind === "tab"
        ? { kind: "tab", paneId: request.paneId, tabId: request.tabId }
        : { kind: "pane", paneId: request.paneId };

    const point = screen.getCursorScreenPoint();
    this.drag = {
      source,
      request,
      item,
      destination: { kind: "cancel" },
      preview: new DragPreview(request.title, request.subtitle, request.theme, point),
      sourceOpacity: null,
      syntheticPoint: null,
      lastBroadcastKey: "",
    };

    const tick = () => {
      try {
        if (this.host.useSyntheticCursor() && !this.drag?.syntheticPoint) return;
        this.update(source);
      } catch {
        this.cancel();
      }
    };
    this.timer = setInterval(tick, 32);
    tick();
  }

  /** Forwarded during drag for E2E synthetic pointer testing when OS cursor isn't moved by CDP. */
  updateSyntheticPointer(source: DragTargetWindow, clientX: number, clientY: number) {
    const drag = this.drag;
    if (!drag || drag.source !== source || !this.host.useSyntheticCursor()) return;
    if (source.browserWindow.isDestroyed()) return;
    const origin = source.browserWindow.getContentBounds();
    const zoom = source.browserWindow.webContents.getZoomFactor() || 1;
    drag.syntheticPoint = {
      x: Math.round(origin.x + clientX * zoom),
      y: Math.round(origin.y + clientY * zoom),
    };
    this.update(source);
  }

  private currentPoint(drag: ActiveDrag): Point {
    if (this.host.useSyntheticCursor() && drag.syntheticPoint) return drag.syntheticPoint;
    return screen.getCursorScreenPoint();
  }

  private restoreSourceOpacity(drag: ActiveDrag) {
    if (drag.sourceOpacity !== null && !drag.source.browserWindow.isDestroyed()) {
      drag.source.browserWindow.setOpacity(drag.sourceOpacity);
    }
    drag.sourceOpacity = null;
  }

  private isSoleContentOfSource(drag: ActiveDrag): boolean {
    const total = drag.source.geometry?.totalTabCount ?? drag.request.tabCount;
    return drag.request.tabCount >= total && total > 0;
  }

  private resolveDestination(drag: ActiveDrag, point: Point): DropDestination {
    let candidate: DragTargetWindow | null = null;
    for (const win of this.host.windows()) {
      const bw = win.browserWindow;
      if (bw.isDestroyed() || !bw.isVisible() || bw.isMinimized()) continue;
      if (win === drag.source && drag.sourceOpacity !== null) continue;
      const b = bw.getBounds();
      if (point.x >= b.x && point.x < b.x + b.width && point.y >= b.y && point.y < b.y + b.height) {
        candidate = win;
        break;
      }
    }

    if (!candidate) return { kind: "detach" };

    // 1. Tab bar hit takes priority over pane body.
    const draggedTabId = drag.item.kind === "tab" ? drag.item.tabId : undefined;
    const barHit = tabBarDropAt(candidate, point, draggedTabId);
    if (barHit) {
      // Dragging a whole pane onto its own tab bar is a no-op.
      if (candidate === drag.source && drag.item.kind === "pane" && barHit.paneId === drag.item.paneId) {
        return { kind: "cancel" };
      }
      // Keep anti-jitter stability when pointer sits directly over the dragged tab.
      let beforeTabId = barHit.beforeTabId;
      if (
        candidate === drag.source
        && drag.item.kind === "tab"
        && barHit.paneId === drag.item.paneId
        && beforeTabId === drag.item.tabId
      ) {
        beforeTabId = drag.item.tabId;
      }
      return {
        kind: "place",
        target: candidate,
        placement: { kind: "tab", paneId: barHit.paneId, beforeTabId },
        highlight: null,
        tabBarDrop: true,
        scroll: barHit.scroll,
      };
    }

    // 2. Pane body edge split or center merge.
    const paneHit = paneDropAt(candidate, point, drag.source, drag.request);
    if (paneHit) {
      return {
        kind: "place",
        target: candidate,
        placement: paneHit.placement,
        highlight: paneHit.highlight,
        tabBarDrop: false,
        scroll: 0,
      };
    }

    // Inside a Markora window's chrome (sidebar/titlebar/toolbar): cancel rather than detach.
    return { kind: "cancel" };
  }

  private broadcastState(drag: ActiveDrag) {
    const dest = drag.destination;
    const key =
      dest.kind === "place"
        ? `place:${dest.target.id}:${dest.tabBarDrop}:${JSON.stringify(dest.placement)}:${dest.scroll}`
        : dest.kind;
    if (key === drag.lastBroadcastKey) return;
    drag.lastBroadcastKey = key;

    for (const win of this.host.windows()) {
      if (win.browserWindow.isDestroyed()) continue;
      const isTarget = dest.kind === "place" && dest.target === win;
      win.sendDragState({
        active: true,
        isSource: win === drag.source,
        sourcePaneId: drag.item.paneId,
        sourceTabId: drag.item.kind === "tab" ? drag.item.tabId : null,
        targetPaneId: isTarget ? dest.placement.paneId : null,
        beforeTabId: isTarget && dest.tabBarDrop && dest.placement.kind === "tab" ? dest.placement.beforeTabId : null,
        tabBarDrop: isTarget && dest.tabBarDrop,
        scroll: isTarget ? dest.scroll : 0,
        highlight: isTarget ? dest.highlight : null,
      });
    }
  }

  private clearBroadcast() {
    for (const win of this.host.windows()) {
      if (!win.browserWindow.isDestroyed()) win.sendDragState(null);
    }
  }

  update(source: DragTargetWindow) {
    const drag = this.drag;
    if (!drag || drag.source !== source) return;
    const point = this.currentPoint(drag);
    const destination = this.resolveDestination(drag, point);
    drag.destination = destination;

    // Fade a lone-content source window while hovering over a different target window
    // so the target window's tab bar and split edges stay unobscured (Outpost technique).
    const hoveringOther = destination.kind === "place" && destination.target !== source;
    if (hoveringOther && this.isSoleContentOfSource(drag)) {
      if (drag.sourceOpacity === null && !source.browserWindow.isDestroyed()) {
        drag.sourceOpacity = source.browserWindow.getOpacity();
        source.browserWindow.setOpacity(0);
      }
      if (!destination.target.browserWindow.isDestroyed()) {
        destination.target.browserWindow.moveTop();
      }
    } else if (drag.sourceOpacity !== null) {
      this.restoreSourceOpacity(drag);
    }

    if (destination.kind === "detach" || (destination.kind === "place" && destination.target !== source)) {
      drag.preview.showPill(point);
    } else {
      drag.preview.hide();
    }

    this.broadcastState(drag);
  }

  async end(source: DragTargetWindow, cancel: boolean) {
    const drag = this.drag;
    if (!drag || drag.source !== source) return;
    if (cancel) {
      this.cancel();
      return;
    }

    this.update(source);
    if (this.drag !== drag) return;

    const destination = drag.destination;
    const point = this.currentPoint(drag);
    this.stopTimer();
    this.drag = null;
    drag.preview.destroy();
    this.clearBroadcast();

    try {
      if (destination.kind === "cancel") {
        this.restoreSourceOpacity(drag);
        return;
      }

      if (destination.kind === "place") {
        if (destination.target === source) {
          this.restoreSourceOpacity(drag);
          // Skip no-op drop on same tab itself.
          if (
            drag.item.kind === "tab"
            && destination.placement.kind === "tab"
            && destination.placement.paneId === drag.item.paneId
            && destination.placement.beforeTabId === drag.item.tabId
          ) {
            return;
          }
          this.host.commitLocalDrop(source, drag.item, destination.placement);
          return;
        }
        await this.host.commitCrossWindowDrop(source, drag.item, destination.target, destination.placement, point);
        this.restoreSourceOpacity(drag);
        return;
      }

      // Detach into a new window (or reposition if sole content of source window).
      this.restoreSourceOpacity(drag);
      await this.host.commitCrossWindowDrop(source, drag.item, null, { kind: "tab", paneId: "pane-1", beforeTabId: null }, point);
    } catch {
      this.restoreSourceOpacity(drag);
    }
  }

  cancelForWindow(win: DragTargetWindow): boolean {
    const drag = this.drag;
    if (!drag) return false;
    if (drag.source === win || (drag.destination.kind === "place" && drag.destination.target === win)) {
      return this.cancel();
    }
    return false;
  }

  cancel(): boolean {
    const drag = this.drag;
    if (!drag) return false;
    this.stopTimer();
    this.drag = null;
    drag.preview.destroy();
    this.restoreSourceOpacity(drag);
    this.clearBroadcast();
    return true;
  }

  private stopTimer() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
