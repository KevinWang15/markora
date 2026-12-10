import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "@playwright/test";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "..", "..");
export const APP_DIST_DIR = path.join(REPO_ROOT, "packages", "app", "dist");
export const OUT_WORK_DIR = path.join(HERE, "out");
export const GIF_OUT_DIR = path.join(REPO_ROOT, "docs", "app-demo");

const requireApp = createRequire(path.join(REPO_ROOT, "packages", "app", "package.json"));

export function resolveElectronBinary() {
  return String(requireApp("electron"));
}

export const DEFAULT_WIN_W = 1120;
export const DEFAULT_WIN_H = 720;
export const DEVICE_SCALE = 1.5;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export async function launchMarkora({
  profileDir,
  startupPath,
  env = {},
  width = DEFAULT_WIN_W,
  height = DEFAULT_WIN_H,
  seedStorage = {},
  waitReady = true,
}) {
  const electronBinary = resolveElectronBinary();
  const args = [
    APP_DIST_DIR,
    `--user-data-dir=${profileDir}`,
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    `--force-device-scale-factor=${DEVICE_SCALE}`,
  ];
  if (startupPath) args.push(startupPath);

  const app = await electron.launch({
    executablePath: electronBinary,
    args,
    env: {
      ...process.env,
      NODE_ENV: "production",
      MARKORA_E2E_NATIVE_QUEUE: path.join(profileDir, "e2e-queue.json"),
      ...env,
    },
    timeout: 30_000,
  });
  const proc = app.process();

  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");

  // Force crisp, deterministic window dimensions across every scene.
  const mainWinId = await app.evaluate(async ({ BrowserWindow }, { w, h }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return null;
    win.setResizable(true);
    win.setContentSize(w, h);
    win.center();
    win.show();
    win.focus();
    return win.id;
  }, { w: width, h: height });

  // Wait for initial app boot.
  await page.locator(".markora-app").waitFor({ state: "visible", timeout: 20_000 });
  await page.waitForFunction(() => {
    const el = document.querySelector(".markora-app");
    return Boolean(el && !el.hasAttribute("inert"));
  }, { timeout: 20_000 });

  // Seed localStorage cleanly (theme, workspace folder, session, preferences, etc.) and reload.
  if (Object.keys(seedStorage).length > 0) {
    await page.evaluate((entries) => {
      for (const [key, value] of Object.entries(entries)) {
        if (value === null || value === undefined) {
          localStorage.removeItem(key);
        } else if (typeof value === "string") {
          localStorage.setItem(key, value);
        } else {
          localStorage.setItem(key, JSON.stringify(value));
        }
      }
    }, seedStorage);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(".markora-app").waitFor({ state: "visible", timeout: 20_000 });
    await page.waitForFunction(() => {
      const el = document.querySelector(".markora-app");
      return Boolean(el && !el.hasAttribute("inert"));
    }, { timeout: 20_000 });
  }

  // Give fonts, KaTeX/Mermaid, and workspace tree scan a moment to settle cleanly.
  if (waitReady) {
    await page.evaluate(() => document.fonts?.ready);
    await pause(350);
  }

  const close = async () => {
    try {
      await app.evaluate(({ BrowserWindow }) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.destroy();
        }
      }).catch(() => undefined);
      await Promise.race([app.close(), pause(3000)]);
    } catch {
      // Ignore shutdown errors.
    }
    if (proc && proc.exitCode === null && !proc.killed) {
      try { proc.kill("SIGKILL"); } catch { /* ignore */ }
    }
  };

  return { app, page, mainWinId, width, height, close };
}

export class SceneRecorder {
  constructor(name, { app, page, mainWinId = null, width = DEFAULT_WIN_W, height = DEFAULT_WIN_H }) {
    this.name = name;
    this.app = app;
    this.page = page;
    this.mainWinId = mainWinId;
    this.width = width;
    this.height = height;
    this.dir = path.join(OUT_WORK_DIR, name);
    this.rawDir = path.join(this.dir, "raw");
    this.frames = [];
    this.frameCounter = 0;
    this.cursor = [width * 0.62, height * 0.52];
    this.showCursor = false;
    this.caption = "";
    this.childOverlay = null; // { page, title, x, y, width, height, headerH }
  }

  async init() {
    await rm(this.dir, { recursive: true, force: true });
    await mkdir(this.rawDir, { recursive: true });
  }

  say(caption) {
    this.caption = caption;
  }

  hideCursor() {
    this.showCursor = false;
  }

  async setChildOverlay(childPage, { title = "", width = 620, height = 560, headerH = 30 } = {}) {
    if (!childPage) {
      this.childOverlay = null;
      return;
    }
    await childPage.waitForLoadState("domcontentloaded").catch(() => undefined);
    // Size only the child BrowserWindow (never mainWinId) so it centers cleanly over the full main window.
    await this.app.evaluate(({ BrowserWindow }, { w, h, mainId }) => {
      const child = BrowserWindow.getAllWindows().find((win) => win.id !== mainId);
      if (child) {
        child.setResizable(true);
        child.setContentSize(w, h);
      }
    }, { w: width, h: height, mainId: this.mainWinId });
    await pause(220);
    const vp = childPage.viewportSize() ?? { width, height };
    const x = Math.round((this.width - vp.width) / 2);
    const y = Math.max(14, Math.round((this.height - (vp.height + (title ? headerH : 0))) / 2));
    this.childOverlay = {
      page: childPage,
      title,
      x,
      y,
      width: vp.width,
      height: vp.height,
      headerH: title ? headerH : 0,
    };
  }

  clearChildOverlay() {
    this.childOverlay = null;
  }

  /** Converts a locator or {x, y} on either main page or child overlay into main-canvas + page-local coordinates. */
  async resolvePoint(target, targetPage = null) {
    const activePage = targetPage ?? this.page;
    const isChild = this.childOverlay && activePage === this.childOverlay.page;
    let lx, ly;
    if (typeof target === "object" && target !== null && typeof target.x === "number" && typeof target.y === "number") {
      lx = target.x;
      ly = target.y;
    } else {
      const box = await target.boundingBox();
      if (!box) throw new Error(`Locator has no boundingBox in scene "${this.name}"`);
      lx = box.x + box.width / 2;
      ly = box.y + box.height / 2;
    }
    const canvasPos = isChild
      ? [this.childOverlay.x + lx, this.childOverlay.y + this.childOverlay.headerH + ly]
      : [lx, ly];
    return { local: [lx, ly], canvas: canvasPos, page: activePage };
  }

  async frame(ms = 120, { clickRipple = 0 } = {}) {
    this.frameCounter += 1;
    const idx = String(this.frameCounter).padStart(4, "0");
    const mainPath = path.join(this.rawDir, `${idx}.png`);
    await this.page.screenshot({ path: mainPath, animations: "allow" });

    let overlay = null;
    if (this.childOverlay && !this.childOverlay.page.isClosed()) {
      const childPath = path.join(this.rawDir, `${idx}_child.png`);
      try {
        await this.childOverlay.page.screenshot({ path: childPath, animations: "allow" });
        overlay = {
          path: childPath,
          x: this.childOverlay.x,
          y: this.childOverlay.y,
          title: this.childOverlay.title,
          radius: 10,
        };
      } catch {
        // Child window closed mid-frame.
        this.childOverlay = null;
      }
    }

    this.frames.push({
      path: mainPath,
      ms,
      cursor: [this.cursor[0], this.cursor[1]],
      showCursor: this.showCursor,
      clickRipple,
      caption: this.caption,
      overlay,
    });
  }

  async hold(ms = 600) {
    await this.frame(ms);
  }

  async goto(target, { ms = 340, steps = 7, page = null, hover = true } = {}) {
    this.showCursor = true;
    const resolved = await this.resolvePoint(target, page);
    const [sx, sy] = this.cursor;
    const [ex, ey] = resolved.canvas;
    const [elx, ely] = resolved.local;
    const isChild = this.childOverlay && resolved.page === this.childOverlay.page;
    const slx = isChild ? sx - this.childOverlay.x : sx;
    const sly = isChild ? sy - this.childOverlay.y - this.childOverlay.headerH : sy;
    const stepMs = Math.max(35, Math.round(ms / steps));

    for (let i = 1; i <= steps; i += 1) {
      const t = easeInOutCubic(i / steps);
      this.cursor = [sx + (ex - sx) * t, sy + (ey - sy) * t];
      if (hover) {
        const mx = slx + (elx - slx) * t;
        const my = sly + (ely - sly) * t;
        await resolved.page.mouse.move(mx, my);
      }
      await this.frame(stepMs);
    }
    return resolved;
  }

  async click(target, { ms = 360, moveMs = 320, page = null, button = "left" } = {}) {
    const resolved = await this.goto(target, { ms: moveMs, page });
    await this.frame(75, { clickRipple: 0.25 });
    await resolved.page.mouse.click(resolved.local[0], resolved.local[1], { button });
    await pause(80);
    await this.frame(90, { clickRipple: 0.65 });
    await this.frame(Math.max(80, ms - 165));
  }

  async dblclick(target, { ms = 380, moveMs = 300, page = null } = {}) {
    const resolved = await this.goto(target, { ms: moveMs, page });
    await this.frame(70, { clickRipple: 0.3 });
    await resolved.page.mouse.dblclick(resolved.local[0], resolved.local[1]);
    await pause(90);
    await this.frame(90, { clickRipple: 0.7 });
    await this.frame(Math.max(80, ms - 160));
  }

  async drag(fromTarget, toTarget, { steps = 12, stepMs = 48, moveMs = 300, holdBefore = 110, holdAfter = 280, page = null } = {}) {
    const start = await this.goto(fromTarget, { ms: moveMs, page });
    const end = await this.resolvePoint(toTarget, page);
    await start.page.mouse.down();
    await this.frame(holdBefore, { clickRipple: 0.3 });
    for (let i = 1; i <= steps; i += 1) {
      const t = easeInOutCubic(i / steps);
      const lx = start.local[0] + (end.local[0] - start.local[0]) * t;
      const ly = start.local[1] + (end.local[1] - start.local[1]) * t;
      const cx = start.canvas[0] + (end.canvas[0] - start.canvas[0]) * t;
      const cy = start.canvas[1] + (end.canvas[1] - start.canvas[1]) * t;
      this.cursor = [cx, cy];
      await start.page.mouse.move(lx, ly);
      await pause(18);
      await this.frame(stepMs);
    }
    await start.page.mouse.up();
    await pause(120);
    await this.frame(holdAfter);
  }

  async type(text, { perChar = 62, captureEvery = 1, page = null } = {}) {
    const p = page ?? this.page;
    let count = 0;
    for (const ch of text) {
      await p.keyboard.type(ch);
      count += 1;
      if (count % captureEvery === 0 || count === text.length) {
        await this.frame(perChar * captureEvery);
      }
    }
  }

  async key(shortcut, { ms = 360, pauseAfter = 90, page = null } = {}) {
    const p = page ?? this.page;
    await p.keyboard.press(shortcut);
    if (pauseAfter > 0) await pause(pauseAfter);
    await this.frame(ms);
  }

  async scrollElement(selector, targetTops, { stepMs = 90 } = {}) {
    for (const top of targetTops) {
      await this.page.evaluate(({ sel, y }) => {
        const el = document.querySelector(sel);
        if (el) el.scrollTop = y;
      }, { sel: selector, y: top });
      await pause(65);
      await this.frame(stepMs);
    }
  }

  async save({ width = 900, maxColors = 255 } = {}) {
    const manifestPath = path.join(this.dir, "manifest.json");
    const output = path.join(GIF_OUT_DIR, `${this.name}.gif`);
    const manifest = {
      name: this.name,
      output,
      width,
      maxColors,
      cssWidth: this.width,
      padX: 26,
      padTop: 20,
      padBottom: 52,
      windowRadius: 11,
      frames: this.frames,
    };
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    execFileSync("python3", [path.join(HERE, "encode.py"), manifestPath], { stdio: "inherit" });
    return output;
  }
}
