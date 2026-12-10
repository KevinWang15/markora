import { resolvePaneBodyDrop, type PaneBounds, type PanePlacement } from "./paneLayout";
import {
  desktop,
  type DragItemIdentity,
  type DragThemeColors,
  type PaneBarRect,
  type PaneBodyRect,
  type WindowDragGeometry,
  type WorkspaceDragVisualState,
} from "./desktop";

export function measureWindowDragGeometry(stage: HTMLElement | null): WindowDragGeometry {
  if (!stage) return { panes: [], tabBars: [], totalTabCount: 0 };
  const panes: PaneBodyRect[] = [];
  const tabBars: PaneBarRect[] = [];
  let totalTabCount = 0;

  const paneNodes = stage.querySelectorAll<HTMLElement>(".app-pane[data-pane-id]");
  for (const paneNode of paneNodes) {
    if (paneNode.dataset.hidden === "true") continue;
    const paneId = paneNode.dataset.paneId;
    if (!paneId) continue;

    const tabsContainer = paneNode.querySelector<HTMLElement>(".app-tabs");
    const tabsList = paneNode.querySelector<HTMLElement>(".app-tabs-list");
    const tabNodes = tabsList
      ? Array.from(tabsList.querySelectorAll<HTMLElement>(".app-tab[data-tab-id]"))
      : [];
    const tabCount = tabNodes.length;
    totalTabCount += tabCount;

    if (tabsContainer && tabsList) {
      const barRect = tabsContainer.getBoundingClientRect();
      const listRect = tabsList.getBoundingClientRect();
      const actionsEl = tabsContainer.querySelector<HTMLElement>(".app-tabs-actions");
      const rightEdge = actionsEl ? actionsEl.getBoundingClientRect().left : barRect.right;
      tabBars.push({
        paneId,
        left: listRect.left,
        right: Math.max(listRect.right, rightEdge),
        top: barRect.top,
        bottom: barRect.bottom,
        viewportRight: listRect.right,
        tabCount,
        tabs: tabNodes.map((node) => {
          const rect = node.getBoundingClientRect();
          return { id: node.dataset.tabId!, left: rect.left, right: rect.right };
        }),
      });
    }

    const bodyNode = paneNode.querySelector<HTMLElement>(".app-pane-body") ?? paneNode;
    const bodyRect = bodyNode.getBoundingClientRect();
    if (bodyRect.width > 0 && bodyRect.height > 0) {
      panes.push({
        paneId,
        x: bodyRect.left,
        y: bodyRect.top,
        width: bodyRect.width,
        height: bodyRect.height,
        tabCount,
      });
    }
  }

  return { panes, tabBars, totalTabCount };
}

function readDragThemeColors(root: HTMLElement): DragThemeColors {
  const style = getComputedStyle(root);
  return {
    surface: style.getPropertyValue("--app-surface").trim() || "#ffffff",
    text: style.getPropertyValue("--app-text").trim() || "#1f2328",
    accent: style.getPropertyValue("--app-accent").trim() || "#2563eb",
    border: style.getPropertyValue("--app-border-strong").trim() || "#d0d7de",
  };
}

function resolveBrowserDrop(
  geometry: WindowDragGeometry,
  item: DragItemIdentity,
  clientX: number,
  clientY: number,
): Readonly<{ placement: PanePlacement; highlight: PaneBounds | null; tabBarDrop: boolean; scroll: -1 | 0 | 1 }> | null {
  const draggedTabId = item.kind === "tab" ? item.tabId : undefined;
  for (const bar of geometry.tabBars) {
    if (clientY < bar.top || clientY >= bar.bottom || clientX < bar.left || clientX >= bar.right) continue;
    if (item.kind === "pane" && bar.paneId === item.paneId) return null;
    const moving = draggedTabId ? bar.tabs.find((tab) => tab.id === draggedTabId) : undefined;
    const beforeTabId =
      moving && clientX >= moving.left && clientX < moving.right
        ? draggedTabId!
        : (bar.tabs.find((tab) => clientX < (tab.left + tab.right) / 2)?.id ?? null);
    let scroll: -1 | 0 | 1 = 0;
    if (clientX >= bar.left && clientX <= bar.viewportRight) {
      if (clientX < bar.left + 24) scroll = -1;
      else if (clientX > bar.viewportRight - 24) scroll = 1;
    }
    return {
      placement: { kind: "tab", paneId: bar.paneId, beforeTabId },
      highlight: null,
      tabBarDrop: true,
      scroll,
    };
  }

  for (const pane of geometry.panes) {
    const samePane = pane.paneId === item.paneId;
    const hit = resolvePaneBodyDrop(pane, clientX, clientY, {
      samePane,
      sourceTabCount: pane.tabCount,
      draggingWholePane: item.kind === "pane",
    });
    if (!hit) continue;
    const placement: PanePlacement =
      hit.placement.kind === "tab"
        ? { kind: "tab", paneId: pane.paneId, beforeTabId: null }
        : { kind: "pane", paneId: pane.paneId, edge: hit.placement.edge };
    return {
      placement,
      highlight: hit.highlight,
      tabBarDrop: false,
      scroll: 0,
    };
  }

  return null;
}

/** Pointer-capture tab and pane dragging (Outpost-style).
 * Keeps release and cancellation inside the source window even when dragging across
 * other windows or onto the desktop; works natively in Electron and locally in browser mode. */
export function installWorkspaceDragging(options: Readonly<{
  root: HTMLElement;
  getStage: () => HTMLElement | null;
  describeItem: (item: DragItemIdentity) => Readonly<{ title: string; subtitle?: string; tabCount: number }> | null;
  onPress: (item: DragItemIdentity) => void;
  onLocalDrop: (item: DragItemIdentity, placement: PanePlacement) => void;
  onBrowserPreview: (state: WorkspaceDragVisualState | null) => void;
  canStart: () => boolean;
}>): () => void {
  const { root } = options;

  let gesture: {
    pointerId: number;
    item: DragItemIdentity;
    startX: number;
    startY: number;
    started: boolean;
    capture: HTMLElement;
    browserPlacement: PanePlacement | null;
  } | null = null;
  let suppressClick = false;

  const setDraggingClass = (active: boolean) => {
    document.documentElement.classList.toggle("app-workspace-dragging", active);
  };

  const finish = (cancel: boolean) => {
    const current = gesture;
    gesture = null;
    if (!current) return;
    setDraggingClass(false);
    if (current.capture.hasPointerCapture(current.pointerId)) {
      try { current.capture.releasePointerCapture(current.pointerId); } catch { /* ignore */ }
    }
    if (!current.started) return;
    suppressClick = true;
    if (desktop.isNative) {
      void desktop.endTabDrag(cancel);
    } else {
      options.onBrowserPreview(null);
      const placement = current.browserPlacement;
      if (!cancel && placement) {
        if (
          current.item.kind === "tab"
          && placement.kind === "tab"
          && placement.paneId === current.item.paneId
          && placement.beforeTabId === current.item.tabId
        ) {
          return;
        }
        options.onLocalDrop(current.item, placement);
      }
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
    suppressClick = false;
    if (!options.canStart()) return;
    // Never hijack clicks on close buttons, new-tab, split, or zoom buttons.
    if (event.target.closest(".app-tab-close, .app-tabs-actions button")) return;

    const tabEl = event.target.closest<HTMLElement>(".app-tab[data-tab-id]");
    const handleEl = tabEl ? null : event.target.closest<HTMLElement>(".app-pane-drag-handle");
    const targetEl = tabEl ?? handleEl;
    const paneEl = targetEl?.closest<HTMLElement>(".app-pane[data-pane-id]");
    if (!targetEl || !paneEl || !paneEl.dataset.paneId) return;

    const item: DragItemIdentity = tabEl?.dataset.tabId
      ? { kind: "tab", paneId: paneEl.dataset.paneId, tabId: tabEl.dataset.tabId }
      : { kind: "pane", paneId: paneEl.dataset.paneId };

    // Prevent text selection and native HTML5 drag while keeping pointer capture intact.
    event.preventDefault();
    gesture = {
      pointerId: event.pointerId,
      item,
      startX: event.clientX,
      startY: event.clientY,
      started: false,
      capture: targetEl,
      browserPlacement: null,
    };
    try { targetEl.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    options.onPress(item);
  };

  const onPointerMove = (event: PointerEvent) => {
    const current = gesture;
    if (!current || current.pointerId !== event.pointerId) return;

    if (!current.started) {
      if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 8) return;
      const meta = options.describeItem(current.item);
      if (!meta) {
        finish(true);
        return;
      }
      current.started = true;
      // Transfer capture to the stable root so removing/reordering the tab node never drops capture.
      current.capture = root;
      try { root.setPointerCapture(event.pointerId); } catch { /* ignore */ }
      setDraggingClass(true);

      const geometry = measureWindowDragGeometry(options.getStage());
      if (desktop.isNative) {
        desktop.reportDragGeometry(geometry);
        void desktop.startTabDrag({
          ...current.item,
          title: meta.title,
          subtitle: meta.subtitle,
          tabCount: meta.tabCount,
          theme: readDragThemeColors(root),
        });
        desktop.updateTabDragPointer(event.clientX, event.clientY);
        return;
      }
    }

    if (desktop.isNative) {
      desktop.updateTabDragPointer(event.clientX, event.clientY);
      return;
    }

    // Browser-mode local hit-testing.
    const geometry = measureWindowDragGeometry(options.getStage());
    const hit = resolveBrowserDrop(geometry, current.item, event.clientX, event.clientY);
    current.browserPlacement = hit?.placement ?? null;
    options.onBrowserPreview({
      active: true,
      isSource: true,
      sourcePaneId: current.item.paneId,
      sourceTabId: current.item.kind === "tab" ? current.item.tabId : null,
      targetPaneId: hit ? hit.placement.paneId : null,
      beforeTabId: hit && hit.tabBarDrop && hit.placement.kind === "tab" ? hit.placement.beforeTabId : null,
      tabBarDrop: Boolean(hit?.tabBarDrop),
      scroll: hit?.scroll ?? 0,
      highlight: hit?.highlight ?? null,
    });
  };

  const onPointerUp = (event: PointerEvent) => {
    if (gesture?.pointerId === event.pointerId) finish(false);
  };
  const onPointerCancel = () => finish(true);
  const onLostCapture = (event: Event) => {
    if (event.target === gesture?.capture) finish(true);
  };
  const onBlur = () => finish(true);
  const onKeyDown = (event: KeyboardEvent) => {
    if (gesture && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(true);
    }
  };
  const onClick = (event: MouseEvent) => {
    if (suppressClick && event.detail !== 0) {
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    }
  };

  root.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerCancel);
  root.addEventListener("lostpointercapture", onLostCapture);
  window.addEventListener("blur", onBlur);
  window.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("click", onClick, true);

  return () => {
    finish(true);
    root.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    root.removeEventListener("lostpointercapture", onLostCapture);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("keydown", onKeyDown, true);
    root.removeEventListener("click", onClick, true);
  };
}
