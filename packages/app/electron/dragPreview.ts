import { BrowserWindow, type Point, type Rectangle } from "electron";
import type { DragThemeColors } from "./protocol";

const PILL_WIDTH = 240;
const PILL_HEIGHT = 38;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/gu, (ch) => `&#${ch.charCodeAt(0)};`);
}

function sanitizeColor(color: string | undefined, fallback: string): string {
  if (!color) return fallback;
  const trimmed = color.trim();
  return /^#[0-9a-fA-F]{3,8}$/u.test(trimmed) || /^rgba?\([0-9.,\s%]+\)$/u.test(trimmed)
    ? trimmed
    : fallback;
}

/** Native click-through floating pill for cross-window and tear-off tab/pane drags.
 * In-window split/merge drop highlights render directly in the target window DOM
 * (.app-drop-highlight) for zero-lag, crisp theme-aware rendering without overlay-window
 * compositor interference. Bounds come from layout geometry, never from measuring the popup. */
export class DragPreview {
  private readonly title: string;
  private readonly subtitle: string | undefined;
  private readonly theme: DragThemeColors;
  private pillWindow: BrowserWindow | null = null;
  private pillReady = false;
  private pillVisible = false;
  private pillBounds: Rectangle | null = null;
  private destroyed = false;

  constructor(title: string, subtitle: string | undefined, theme: DragThemeColors, initialPoint: Point) {
    this.title = title;
    this.subtitle = subtitle;
    this.theme = {
      surface: sanitizeColor(theme.surface, "#1f242c"),
      text: sanitizeColor(theme.text, "#e6edf3"),
      accent: sanitizeColor(theme.accent, "#3b82f6"),
      border: sanitizeColor(theme.border, "#444c56"),
    };
    this.ensurePillWindow(initialPoint);
  }

  private createOverlayWindow(bounds: Rectangle, backgroundColor: string): BrowserWindow {
    const win = new BrowserWindow({
      ...bounds,
      frame: false,
      // Avoid Windows invisible resize insets participating in bounds.
      thickFrame: false,
      hasShadow: false,
      roundedCorners: false,
      show: false,
      focusable: false,
      skipTaskbar: true,
      autoHideMenuBar: true,
      hiddenInMissionControl: true,
      alwaysOnTop: true,
      resizable: false,
      movable: false,
      backgroundColor,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
      },
    });
    win.setMenu(null);
    win.setIgnoreMouseEvents(true);
    return win;
  }

  private ensurePillWindow(point: Point): BrowserWindow {
    if (this.pillWindow && !this.pillWindow.isDestroyed()) return this.pillWindow;
    const bounds: Rectangle = {
      x: Math.round(point.x + 14),
      y: Math.round(point.y + 16),
      width: PILL_WIDTH,
      height: PILL_HEIGHT,
    };
    const win = this.createOverlayWindow(bounds, this.theme.surface);
    this.pillWindow = win;
    this.pillBounds = bounds;

    const titleHtml = escapeHtml(this.title);
    const badgeHtml = this.subtitle ? `<span class="badge">${escapeHtml(this.subtitle)}</span>` : "";
    const html = `<meta charset="utf-8"><style>
html,body{margin:0;padding:0;overflow:hidden;height:100%;width:100%}
body{
  display:flex;align-items:center;gap:8px;padding:0 12px;box-sizing:border-box;
  background:${this.theme.surface};color:${this.theme.text};
  border:1px solid ${this.theme.accent};border-top:2px solid ${this.theme.accent};
  font:500 12.5px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;
}
.title{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.badge{flex:0 0 auto;font-size:11px;opacity:.75;padding:2px 6px;border-radius:4px;border:1px solid ${this.theme.border}}
</style><span class="title">${titleHtml}</span>${badgeHtml}`;

    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(() => {
      if (this.destroyed || win.isDestroyed()) return;
      this.pillReady = true;
      if (this.pillVisible) {
        win.setOpacity(0.96);
        win.showInactive();
      }
    }).catch(() => undefined);

    return win;
  }

  private applyBounds(win: BrowserWindow, next: Rectangle, prev: Rectangle | null): Rectangle {
    const rounded: Rectangle = {
      x: Math.round(next.x),
      y: Math.round(next.y),
      width: Math.max(1, Math.round(next.width)),
      height: Math.max(1, Math.round(next.height)),
    };
    if (
      !prev
      || prev.x !== rounded.x
      || prev.y !== rounded.y
      || prev.width !== rounded.width
      || prev.height !== rounded.height
    ) {
      win.setBounds(rounded, false);
    }
    return rounded;
  }

  /** Show the floating pill near the cursor (detach / cross-window carry). */
  showPill(point: Point) {
    if (this.destroyed) return;
    const win = this.ensurePillWindow(point);
    if (win.isDestroyed()) return;
    this.pillBounds = this.applyBounds(
      win,
      { x: point.x + 14, y: point.y + 16, width: PILL_WIDTH, height: PILL_HEIGHT },
      this.pillBounds,
    );
    this.pillVisible = true;
    if (this.pillReady) {
      if (win.getOpacity() !== 0.96) win.setOpacity(0.96);
      if (!win.isVisible()) win.showInactive();
    }
  }

  hide() {
    this.pillVisible = false;
    if (this.pillWindow && !this.pillWindow.isDestroyed() && this.pillWindow.isVisible()) {
      this.pillWindow.hide();
    }
  }

  destroy() {
    this.destroyed = true;
    this.pillVisible = false;
    if (this.pillWindow && !this.pillWindow.isDestroyed()) this.pillWindow.destroy();
    this.pillWindow = null;
  }
}
