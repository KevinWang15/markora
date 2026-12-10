import Columns2 from "@lucide/icons/icons/columns-2";
import FileText from "@lucide/icons/icons/file-text";
import GripVertical from "@lucide/icons/icons/grip-vertical";
import Maximize2 from "@lucide/icons/icons/maximize-2";
import Minimize2 from "@lucide/icons/icons/minimize-2";
import Plus from "@lucide/icons/icons/plus";
import X from "@lucide/icons/icons/x";
import { useEffect, useRef, useState } from "react";
import type { WorkspaceDragVisualState } from "./desktop";
import { Icon } from "./Icon";

export type EditorTabView = Readonly<{
  id: string;
  label: string;
  /** Disambiguating folder name when several open files share a name. */
  description?: string;
  /** Tooltip: the full path, or a hint for unsaved documents. */
  title: string;
  dirty: boolean;
  active: boolean;
}>;

/** VS Code + Outpost document tab bar for an editor pane:
 * unsaved dot turning into × on hover, middle-click close, pointer-capture reorder/split/detach,
 * smooth horizontal scrolling with overlaid scrollbar, split & zoom controls, and roving focus. */
export function EditorTabs({
  paneId,
  tabs,
  isSplit,
  isZoomed,
  isMac,
  dragVisual,
  onActivate,
  onClose,
  onNew,
  onSplitRight,
  onSplitDown,
  onToggleZoom,
  onContextMenu,
  onGeometryChange,
}: Readonly<{
  paneId: string;
  tabs: readonly EditorTabView[];
  isSplit: boolean;
  isZoomed: boolean;
  isMac: boolean;
  dragVisual: WorkspaceDragVisualState | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  onSplitRight: () => void;
  onSplitDown: () => void;
  onToggleZoom: () => void;
  onContextMenu: (id: string, x: number, y: number) => void;
  onGeometryChange?: () => void;
}>) {
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollThumb, setScrollThumb] = useState<Readonly<{ visible: boolean; width: number; left: number }>>({
    visible: false,
    width: 0,
    left: 0,
  });
  const activeId = tabs.find((tab) => tab.active)?.id;

  const updateScrollbar = () => {
    const list = listRef.current;
    if (!list) return;
    const width = list.clientWidth;
    const range = Math.max(0, list.scrollWidth - width);
    if (width <= 0 || range <= 1) {
      setScrollThumb((prev) => (prev.visible ? { visible: false, width: 0, left: 0 } : prev));
      return;
    }
    const thumbWidth = Math.min(width, Math.max(28, (width * width) / Math.max(1, list.scrollWidth)));
    const travel = width - thumbWidth;
    const left = range > 0 ? (Math.max(0, Math.min(range, list.scrollLeft)) / range) * travel : 0;
    setScrollThumb({ visible: true, width: thumbWidth, left });
  };

  useEffect(() => {
    if (!activeId) return;
    const element = listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeId)}"]`);
    element?.scrollIntoView({ block: "nearest", inline: "nearest" });
    updateScrollbar();
  }, [activeId, tabs.length]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    updateScrollbar();
    const observer = new ResizeObserver(() => {
      updateScrollbar();
      onGeometryChange?.();
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [onGeometryChange]);

  // Smooth horizontal edge-scroll while dragging a tab near the left or right edge of this strip.
  const dragScroll = dragVisual?.targetPaneId === paneId && dragVisual.tabBarDrop ? dragVisual.scroll : 0;
  useEffect(() => {
    if (!dragScroll) return;
    let frame = 0;
    const step = () => {
      const list = listRef.current;
      if (list) {
        list.scrollLeft += dragScroll * 10;
        updateScrollbar();
        onGeometryChange?.();
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [dragScroll, onGeometryChange]);

  const focusTab = (index: number) => {
    const elements = listRef.current?.querySelectorAll<HTMLElement>(".app-tab");
    elements?.[(index + tabs.length) % tabs.length]?.focus();
  };

  const isTargetBar = Boolean(dragVisual?.active && dragVisual.tabBarDrop && dragVisual.targetPaneId === paneId);
  const dropBeforeId = isTargetBar ? dragVisual?.beforeTabId ?? null : null;
  const dropAtEnd = isTargetBar && dropBeforeId === null;
  const draggingWholeThisPane = Boolean(
    dragVisual?.active && dragVisual.isSource && dragVisual.sourcePaneId === paneId && dragVisual.sourceTabId === null,
  );

  const splitShortcut = isMac ? "⌘\\" : "Ctrl+\\";
  const zoomShortcut = isMac ? "⌘⇧↵" : "Ctrl+Shift+Enter";

  return (
    <div
      className="app-tabs"
      data-drop-bar={isTargetBar || undefined}
      data-dragging-pane={draggingWholeThisPane || undefined}
      onDoubleClick={(event) => {
        if (event.target === event.currentTarget) onNew();
      }}
    >
      {isSplit && (
        <div
          aria-label="Drag pane"
          className="app-pane-drag-handle"
          title="Drag pane to rearrange or move to a new window"
        >
          <Icon icon={GripVertical} size={13} />
        </div>
      )}
      <div className="app-tabs-viewport">
        <div
          className="app-tabs-list"
          data-drop-end={dropAtEnd || undefined}
          ref={listRef}
          role="tablist"
          aria-label="Open documents"
          onScroll={() => {
            updateScrollbar();
            onGeometryChange?.();
          }}
          onWheel={(event) => {
            const list = listRef.current;
            if (!list || event.ctrlKey || event.metaKey) return;
            if (list.scrollWidth <= list.clientWidth + 1) return;
            const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
            if (!delta) return;
            event.preventDefault();
            list.scrollLeft += delta;
          }}
          onDoubleClick={(event) => {
            if (event.target === event.currentTarget) onNew();
          }}
        >
          {tabs.map((tab, index) => {
            const isDragging = Boolean(
              dragVisual?.active
                && dragVisual.isSource
                && dragVisual.sourcePaneId === paneId
                && dragVisual.sourceTabId === tab.id,
            );
            const dropState =
              isTargetBar && dropBeforeId === tab.id && !isDragging
                ? "before"
                : dropAtEnd && index === tabs.length - 1 && !isDragging
                  ? "after"
                  : undefined;

            return (
              <div
                aria-selected={tab.active}
                className="app-tab"
                data-active={tab.active || undefined}
                data-dirty={tab.dirty || undefined}
                data-dragging={isDragging || undefined}
                data-drop={dropState}
                data-tab-id={tab.id}
                key={tab.id}
                onAuxClick={(event) => {
                  if (event.button === 1) {
                    event.preventDefault();
                    onClose(tab.id);
                  }
                }}
                onClick={() => onActivate(tab.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  onContextMenu(tab.id, event.clientX, event.clientY);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowRight") { event.preventDefault(); focusTab(index + 1); }
                  else if (event.key === "ArrowLeft") { event.preventDefault(); focusTab(index - 1); }
                  else if (event.key === "Home") { event.preventDefault(); focusTab(0); }
                  else if (event.key === "End") { event.preventDefault(); focusTab(tabs.length - 1); }
                  else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onActivate(tab.id); }
                  else if (event.key === "Delete") { event.preventDefault(); onClose(tab.id); }
                }}
                role="tab"
                tabIndex={tab.active ? 0 : -1}
                title={tab.title}
              >
                <Icon icon={FileText} size={14} />
                <span className="app-tab-label">{tab.label}</span>
                {tab.description && <span className="app-tab-description">{tab.description}</span>}
                <button
                  aria-label={tab.dirty ? `Close ${tab.label} (unsaved changes)` : `Close ${tab.label}`}
                  className="app-tab-close"
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(tab.id);
                  }}
                  onMouseDown={(event) => event.stopPropagation()}
                  tabIndex={-1}
                  title={tab.dirty ? `Unsaved changes · Close (${isMac ? "⌘W" : "Ctrl+W"})` : `Close (${isMac ? "⌘W" : "Ctrl+W"})`}
                  type="button"
                >
                  <span className="app-tab-dirty-dot" aria-hidden="true" />
                  <Icon icon={X} size={14} />
                </button>
              </div>
            );
          })}
        </div>
        {scrollThumb.visible && (
          <div className="app-tabs-scrollbar" aria-hidden="true">
            <div
              className="app-tabs-scroll-thumb"
              style={{ width: `${scrollThumb.width}px`, transform: `translateX(${scrollThumb.left}px)` }}
            />
          </div>
        )}
      </div>
      <div className="app-tabs-actions">
        <button
          aria-label="New tab"
          className="app-tabs-action"
          onClick={onNew}
          title={`New document (${isMac ? "⌘N" : "Ctrl+N"})`}
          type="button"
        >
          <Icon icon={Plus} size={15} />
        </button>
        <button
          aria-label="Split right"
          className="app-tabs-action"
          onClick={onSplitRight}
          onContextMenu={(event) => {
            event.preventDefault();
            onSplitDown();
          }}
          title={`Split right (${splitShortcut}) · Right-click to split down`}
          type="button"
        >
          <Icon icon={Columns2} size={14} />
        </button>
        {isSplit && (
          <button
            aria-label={isZoomed ? "Restore split panes" : "Maximize pane"}
            aria-pressed={isZoomed || undefined}
            className="app-tabs-action"
            data-active={isZoomed || undefined}
            onClick={onToggleZoom}
            title={`${isZoomed ? "Restore split panes" : "Maximize pane"} (${zoomShortcut})`}
            type="button"
          >
            <Icon icon={isZoomed ? Minimize2 : Maximize2} size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
