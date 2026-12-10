import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ensureUserThemesDirectory,
  loadUserThemesFromDirectory,
  parseUserThemeCss,
} from "../electron/userThemes";

const tempDirs: string[] = [];

async function makeTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "markora-user-themes-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("custom user CSS themes", () => {
  it("parses header metadata, base theme, and surface swatch", () => {
    const parsed = parseUserThemeCss(
      "rose-pine.css",
      "/tmp/rose-pine.css",
      `/*
       * @name: Rose Pine
       * @description: Muted twilight palette
       * @base: night
       */
      :root { --mdw-color-surface: #191724; --mdw-color-text: #e0def4; }`,
    );
    expect(parsed.id).toBe("user-rose-pine");
    expect(parsed.label).toBe("Rose Pine");
    expect(parsed.description).toBe("Muted twilight palette");
    expect(parsed.base).toBe("night");
    expect(parsed.swatch).toBe("#191724");
  });

  it("infers dark base from color-scheme and falls back to prettified filename", () => {
    const parsed = parseUserThemeCss(
      "nord_aurora.css",
      "/tmp/nord_aurora.css",
      `:root { color-scheme: dark; --app-bg: rgb(46, 52, 64); }`,
    );
    expect(parsed.id).toBe("user-nord-aurora");
    expect(parsed.label).toBe("Nord Aurora");
    expect(parsed.base).toBe("dark");
    expect(parsed.swatch).toBe("rgb(46, 52, 64)");
  });

  it("seeds README + example once and loads sorted .css themes while ignoring hidden/non-css files", async () => {
    const dir = await makeTempDir();
    await ensureUserThemesDirectory(dir);
    const files = await fs.readdir(dir);
    expect(files).toContain("README.txt");
    expect(files).toContain("rose-pine.css.example");

    await fs.writeFile(path.join(dir, ".hidden.css"), ":root {}", "utf8");
    await fs.writeFile(path.join(dir, "solarized.css"), "/* @name: Solarized Light */\n:root { --mdw-color-surface: #fdf6e3; }", "utf8");
    await fs.writeFile(path.join(dir, "amber-ink.css"), ":root { --mdw-color-surface: #fff7e6; }", "utf8");
    await fs.writeFile(path.join(dir, "amber_ink.css"), ":root { --mdw-color-surface: #fef3c7; }", "utf8");

    const loaded = await loadUserThemesFromDirectory(dir);
    expect(loaded.map((t) => t.fileName)).toEqual(["amber_ink.css", "amber-ink.css", "solarized.css"]);
    expect(loaded.map((t) => t.id)).toEqual(["user-amber-ink", "user-amber-ink-2", "user-solarized"]);
    expect(loaded[2].label).toBe("Solarized Light");
  });
});
