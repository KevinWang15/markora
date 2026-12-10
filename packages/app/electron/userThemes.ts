import { watch, type FSWatcher } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { BuiltInThemeId } from "markora/themes";
import type { UserThemeDefinition } from "./protocol";

const MAX_THEME_BYTES = 512 * 1024;
const VALID_BASE_THEMES = new Set<BuiltInThemeId>([
  "auto",
  "light",
  "dark",
  "contrast",
  "github",
  "newsprint",
  "sepia",
  "night",
]);

const BASE_FALLBACK_SWATCH: Readonly<Record<BuiltInThemeId, string>> = Object.freeze({
  auto: "#f8fafc",
  light: "#ffffff",
  dark: "#181c22",
  contrast: "#ffffff",
  github: "#ffffff",
  newsprint: "#f3f2ee",
  sepia: "#fbf5e9",
  night: "#232830",
});

const SAFE_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|rgba?\([^;{}()]+\)|hsla?\([^;{}()]+\))$/u;

export const USER_THEMES_README = `Markora Custom CSS Themes
=========================

Drop any .css file into this folder to add a custom theme to Markora.
Markora watches this folder and reloads themes live as you edit them.

Optional metadata header at the top of your .css file:

  /*
   * @name: Rose Pine
   * @description: Warm dark canvas for evening writing
   * @base: dark
   */

Supported @base values:
  light, dark, auto, github, newsprint, sepia, night, contrast

Useful CSS custom properties you can override on :root or .markora-app:
  Editor tokens:
    --mdw-color-surface        Editor canvas background
    --mdw-color-surface-subtle Code blocks & subtle fills
    --mdw-color-surface-muted  Table headers & badges
    --mdw-color-text           Main text color
    --mdw-color-text-muted     Secondary text & syntax punctuation
    --mdw-color-border         Hairlines, rules & table borders
    --mdw-color-accent         Links, selections & active outlines
    --mdw-color-quote          Blockquote text
    --mdw-font-body            Body font stack
    --mdw-heading-font-family  Heading font stack
    --mdw-font-mono            Monospace font stack

  Desktop chrome tokens:
    --app-bg, --app-surface, --app-surface-soft, --app-border,
    --app-text, --app-text-muted, --app-accent

To try the included starter theme, rename rose-pine.css.example to rose-pine.css.
`;

export const STARTER_THEME_EXAMPLE = `/*
 * @name: Rose Pine
 * @description: Soft muted dark palette for late-night writing
 * @base: night
 */

:root {
  color-scheme: dark;
  --mdw-color-surface: #191724;
  --mdw-color-surface-subtle: #1f1d2e;
  --mdw-color-surface-muted: #26233a;
  --mdw-color-text: #e0def4;
  --mdw-color-text-muted: #908caa;
  --mdw-color-border: #393552;
  --mdw-color-accent: #ebbcba;
  --mdw-color-quote: #c4a7e7;
}

.markora-app {
  --app-bg: #191724;
  --app-surface: #1f1d2e;
  --app-surface-soft: #26233a;
  --app-border: #393552;
  --app-border-strong: #524f67;
  --app-text: #e0def4;
  --app-text-muted: #908caa;
  --app-accent: #ebbcba;
  --app-accent-soft: rgba(235, 188, 186, 0.16);
}
`;

function slugifyStem(stem: string): string {
  const slug = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return slug || "theme";
}

function prettifyStem(stem: string): string {
  const words = stem
    .replace(/[-_]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!words) return "Custom Theme";
  return words.replace(/\b[a-z]/gu, (ch) => ch.toUpperCase());
}

function extractCommentHeader(css: string): string {
  const trimmed = css.replace(/^\uFEFF/u, "").trimStart();
  const match = trimmed.match(/^\/\*([\s\S]*?)\*\//u);
  return match ? match[1] : "";
}

function readHeaderTag(header: string, tag: string): string | null {
  const re = new RegExp(`^\\s*\\*?\\s*@${tag}\\s*:?\\s+(.+?)\\s*$`, "imu");
  const match = header.match(re);
  return match ? match[1].trim() : null;
}

function detectSwatch(css: string, base: BuiltInThemeId): string {
  for (const prop of ["--mdw-color-surface", "--app-bg", "--app-surface"]) {
    const re = new RegExp(`${prop}\\s*:\\s*([^;{}!]+)`, "iu");
    const match = css.match(re);
    const candidate = match?.[1]?.trim();
    if (candidate && SAFE_COLOR_RE.test(candidate)) {
      return candidate;
    }
  }
  return BASE_FALLBACK_SWATCH[base];
}

function inferBaseTheme(header: string, css: string): BuiltInThemeId {
  const explicit = readHeaderTag(header, "base")?.toLowerCase();
  if (explicit && VALID_BASE_THEMES.has(explicit as BuiltInThemeId)) {
    return explicit as BuiltInThemeId;
  }
  if (/color-scheme\s*:\s*dark\b/iu.test(css)) return "dark";
  return "light";
}

/** Parse a user CSS file into a Markora UserThemeDefinition. */
export function parseUserThemeCss(
  fileName: string,
  filePath: string,
  rawCss: string,
): UserThemeDefinition {
  const css = rawCss.replace(/^\uFEFF/u, "");
  const stem = path.basename(fileName, path.extname(fileName));
  const header = extractCommentHeader(css);
  const label = readHeaderTag(header, "name") || prettifyStem(stem);
  const description = readHeaderTag(header, "description") || `Custom CSS theme (${fileName})`;
  const base = inferBaseTheme(header, css);
  const swatch = detectSwatch(css, base);

  return Object.freeze({
    id: `user-${slugifyStem(stem)}`,
    label,
    description,
    base,
    swatch,
    fileName,
    filePath,
    css,
  });
}

/** Ensure `<userData>/themes` exists and seed helpful README + example file once. */
export async function ensureUserThemesDirectory(themesDir: string): Promise<string> {
  await fs.mkdir(themesDir, { recursive: true });
  const readmePath = path.join(themesDir, "README.txt");
  try {
    await fs.access(readmePath);
  } catch {
    await fs.writeFile(readmePath, USER_THEMES_README, "utf8").catch(() => undefined);
    const examplePath = path.join(themesDir, "rose-pine.css.example");
    await fs.writeFile(examplePath, STARTER_THEME_EXAMPLE, { encoding: "utf8", flag: "wx" }).catch(() => undefined);
  }
  return themesDir;
}

/** Load all valid `.css` themes from `themesDir` (non-recursive, sorted, deduplicated IDs). */
export async function loadUserThemesFromDirectory(themesDir: string): Promise<readonly UserThemeDefinition[]> {
  let entries;
  try {
    entries = await fs.readdir(themesDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const cssFiles = entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && /\.css$/iu.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

  const themes: UserThemeDefinition[] = [];
  const usedIds = new Set<string>();

  for (const fileName of cssFiles) {
    const filePath = path.join(themesDir, fileName);
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile() || stat.size > MAX_THEME_BYTES) continue;
      const css = await fs.readFile(filePath, "utf8");
      let parsed = parseUserThemeCss(fileName, filePath, css);
      if (usedIds.has(parsed.id)) {
        let suffix = 2;
        while (usedIds.has(`${parsed.id}-${suffix}`)) suffix += 1;
        parsed = Object.freeze({ ...parsed, id: `${parsed.id}-${suffix}` });
      }
      usedIds.add(parsed.id);
      themes.push(parsed);
    } catch {
      // Skip unreadable files rather than failing all custom themes.
    }
  }

  return themes;
}

/** Watch `themesDir` for `.css` additions/edits/removals with debounce. */
export function watchUserThemesDirectory(
  themesDir: string,
  onChange: () => void,
  debounceMs = 180,
): () => void {
  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
  };

  try {
    watcher = watch(themesDir, { persistent: false }, (_eventType, fileName) => {
      if (!fileName || /\.css$/iu.test(String(fileName))) {
        schedule();
      }
    });
    watcher.on("error", () => {
      // Directory deleted or unsupported watcher backend — ignore gracefully.
    });
  } catch {
    watcher = null;
  }

  return () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    watcher?.close();
    watcher = null;
  };
}
