import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { DividerGeometry } from "./paneLayout";

/** Resizable 6px grab target over a 1px hairline between split panes (Outpost pattern).
 * Supports smooth rAF-throttled pointer dragging, double-click 50/50 reset, and keyboard arrows. */
export function PaneDivider({
  divider,
  getStageRect,
  onResize,
}: Readonly<{
  divider: DividerGeometry;
  getStageRect: () => DOMRect | null;
  onResize: (splitId: string, ratio: number) => void;
}>) {
  const [dragging, setDragging] = useState(false);
  const dividerRef = useRef(divider);
  dividerRef.current = divider;

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    setDragging(true);

    let frame = 0;
    let pendingRatio: number | null = null;

    const flush = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (pendingRatio !== null) {
        onResize(dividerRef.current.id, pendingRatio);
        pendingRatio = null;
      }
    };

    const onMove = (move: PointerEvent) => {
      const rect = getStageRect();
      const current = dividerRef.current;
      if (!rect) return;
      const box = current.container;
      const columns = current.direction === "columns";
      const gap = columns ? current.bounds.width : current.bounds.height;
      pendingRatio = columns
        ? (move.clientX - rect.left - box.x - gap / 2) / Math.max(1, box.width - gap)
        : (move.clientY - rect.top - box.y - gap / 2) / Math.max(1, box.height - gap);
      if (!frame) frame = requestAnimationFrame(flush);
    };

    const onEnd = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      handle.removeEventListener("lostpointercapture", onEnd);
      setDragging(false);
      flush();
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
    handle.addEventListener("lostpointercapture", onEnd);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = dividerRef.current;
    const delta =
      event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -0.05
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? 0.05
          : 0;
    if (delta !== 0 || event.key === "Home") {
      event.preventDefault();
      onResize(current.id, event.key === "Home" ? 0.5 : current.ratio + delta);
    }
  };

  const columns = divider.direction === "columns";
  // Expand the invisible mouse grab target 3px onto each side of the 1px seam (7px total).
  const hitPad = 3;
  return (
    <div
      aria-label="Resize editor panes"
      aria-orientation={columns ? "vertical" : "horizontal"}
      aria-valuemax={92}
      aria-valuemin={8}
      aria-valuenow={Math.round(divider.ratio * 100)}
      className="app-pane-divider"
      data-direction={divider.direction}
      data-divider-id={divider.id}
      data-dragging={dragging || undefined}
      onDoubleClick={() => onResize(divider.id, 0.5)}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      role="separator"
      style={
        columns
          ? {
              left: `${divider.bounds.x - hitPad}px`,
              top: `${divider.bounds.y}px`,
              width: `${divider.bounds.width + hitPad * 2}px`,
              height: `${divider.bounds.height}px`,
            }
          : {
              left: `${divider.bounds.x}px`,
              top: `${divider.bounds.y - hitPad}px`,
              width: `${divider.bounds.width}px`,
              height: `${divider.bounds.height + hitPad * 2}px`,
            }
      }
      tabIndex={0}
      title="Drag to resize · double-click to reset"
    />
  );
}
