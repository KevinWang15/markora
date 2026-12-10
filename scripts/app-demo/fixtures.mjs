import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";

export const DEMO_ROOT = "/tmp/markora-demo";
export const WORKSPACE_DIR = path.join(DEMO_ROOT, "studio-notes");
export const BIN_DIR = path.join(DEMO_ROOT, "bin");
export const ASSETS_DIR = path.join(WORKSPACE_DIR, "assets");
export const CARD_PNG_PATH = path.join(ASSETS_DIR, "architecture-card.png");
export const UPLOADER_SCRIPT_PATH = path.join(BIN_DIR, "cdn-upload");

const ROSE_PINE_CSS = `/*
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
  --mdw-color-border: #403d52;
  --mdw-color-accent: #ebbcba;
  --mdw-color-accent-soft: rgba(235, 188, 186, 0.16);
  --mdw-color-quote: #c4a7e7;
  --app-bg: #14121d;
  --app-surface: #191724;
  --app-surface-soft: #1f1d2e;
  --app-surface-hover: #26233a;
  --app-border: #312e43;
  --app-text: #e0def4;
  --app-text-muted: #908caa;
  --app-accent: #ebbcba;
  --app-accent-soft: rgba(235, 188, 186, 0.16);
}
`;

const FILES = {
  "README.md": `# Studio Notes

A local-first writing workspace for architecture drafts, release notes, and long-form essays.

## Active Drafts

- **Architecture** — rendering pipeline, math equations, and Mermaid diagrams
- **Q2 Roadmap** — milestones, owners, and release checklist
- **Design Log** — editor latency targets and virtualization notes
- **Writing Calmly** — focus mode and typography essay

> [!TIP]
> Press \`Ctrl+P\` to jump to any file, \`Ctrl+Shift+H\` to search across folders, or drag any tab to split your view.
`,

  "field-notes.md": "",

  "architecture.md": `---
title: Rendering Architecture
version: 0.5.0
---

# Rendering Architecture

Markora pairs a **ProseMirror** document model with viewport-lazy **CodeMirror** fences and local renderers[^1].

## Performance Model

Per-frame budget with block virtualization stays below one 60 Hz frame:

$$
T_{\\text{frame}} = T_{\\text{tx}} + T_{\\text{layout}}(N_{\\text{visible}}) \\le 16.6\\,\\text{ms}
$$

Inline formulas like $O(\\log H)$ scroll-spy lookups render locally via KaTeX with zero network calls.

## Document Flow

\`\`\`mermaid
flowchart LR
  MD[Markdown File] --> PM[ProseMirror State]
  PM --> V[Block Virtualizer]
  V --> DOM[Live Viewport]
  V --> CM[Lazy CodeMirror]
\`\`\`

## Editor Initialization

\`\`\`ts
import { createEditor } from "markora";

const editor = createEditor({
  element: host,
  markdown,
  virtualization: true,
});
\`\`\`

[^1]: All math (KaTeX) and diagram (Mermaid) engines run locally inside the desktop app.
`,

  "docs/roadmap.md": `# Q2 Release Roadmap

| Milestone | Scope | Target | Status |
| --- | --- | --- | --- |
| Multi-pane workspace | Drag-to-split & tear-off windows | v0.3 | Shipped |
| Custom CSS themes | Live-reloaded user stylesheets & Pandoc | v0.4 | Shipped |
| Block virtualization | 60 FPS editing on 2–5 MiB documents | v0.5 | Shipped |
| Plugin hooks | User-defined slash & export actions | v0.6 | Planned |

## Checklist

- [x] Sub-16 ms typing latency on 2 MiB documents
- [x] Virtualized outline with binary-search scroll spy
- [x] Non-base64 image paste & JSONL CLI uploader
- [ ] Custom Pandoc template presets
`,

  "docs/design-log.md": `# Design Log

## Why Local-First Virtualization

Large technical handbooks can easily exceed 30,000 lines. Keeping only the active viewport plus an overscan band mounted keeps DOM nodes under 6,000 and cuts typing latency by more than 8×.

### Key Invariants

- **Zero layout thrash**: measure block heights in a single read pass before dispatching viewport updates.
- **Instant jump**: outline clicks, find matches, and \`Ctrl+End\` materialize their destination synchronously.
- **Exact print**: \`beforeprint\` expands every block cleanly before Chromium renders PDF output.

## Architecture Notes

Keeping virtualization opt-in inside \`markora\` core preserves full backwards compatibility for embedded web hosts while giving the desktop architecture effortless long-document speed.
`,

  "notes/essay.md": `# Writing Without Friction

Good writing tools stay quiet until you reach for them. When your hands are on the keyboard, Markdown punctuation should dissolve into clean typography without stealing focus or breaking your rhythm.

In **Focus mode**, every paragraph except the one you are shaping steps gently into the background. The sidebar, menus, and toolbar recede so the page feels like a single sheet of paper on your desk.

> Simplicity is not the absence of capability — it is keeping powerful tools one shortcut away instead of permanently in your peripheral vision.

Whether you prefer crisp daylight paper, warm **Sepia** tones for long reading, deep **Night** contrast, or your own custom CSS stylesheet dropped into Markora's themes folder, your notes stay plain \`.md\` files on disk.
`,

  "notes/release-notes.md": `# Release Notes — v0.5.0

Markora 0.5 introduces opt-in block virtualization, 60 FPS scrolling on multi-megabyte handbooks, and custom CLI image uploads with live JSONL progress.

## Visual Overview

Latest 2 MiB typing latency benchmark:
`,
};

function generateLongHandbook() {
  const parts = [
    "# Systems Engineering Handbook\n",
    "A long-form reference manual used to demonstrate Markora's block virtualization, binary-search outline tracking, and 60 FPS editing at scale.\n",
  ];
  const topics = [
    "Overview & Principles",
    "Storage Engine Internals",
    "Write-Ahead Logging",
    "Crash Recovery Guarantees",
    "Memory Pools & Arenas",
    "Incremental Indexing",
    "Viewport Virtualization",
    "Scroll-Spy Algorithms",
    "Layout Containment",
    "Keyboard Latency Budgets",
    "Typography & Line Wrapping",
    "Rich Clipboard Semantics",
    "Table Matrix Editing",
    "Math & Diagram Pipelines",
    "Custom CSS Theme Tokens",
    "Atomic File Persistence",
    "External Edit Detection",
    "Multi-Pane Geometry",
    "Cross-Window Tab Transfer",
    "Search & Replace Indexing",
    "Folder-Wide Literal Search",
    "Custom CLI Asset Uploads",
    "HTML & PDF Export Pipeline",
    "Pandoc Document Conversion",
    "Benchmark Methodology",
    "Profiling Long Documents",
    "Memory Retention Audits",
    "Accessibility & Focus Flows",
    "Packaging & Notarization",
    "Appendix & Glossary",
  ];

  for (let i = 0; i < topics.length; i += 1) {
    const num = String(i + 1).padStart(2, "0");
    parts.push(`## ${num}. ${topics[i]}\n`);
    for (let s = 1; s <= 3; s += 1) {
      parts.push(`### ${num}.${s} Design Details\n`);
      for (let p = 1; p <= 8; p += 1) {
        parts.push(
          `Paragraph ${p} in section ${num}.${s} (${topics[i]}): Markora keeps only the visible viewport and an overscan band mounted in the DOM, replacing off-screen top-level blocks with lightweight height-preserving placeholders so typing and scrolling remain locked at 60 FPS even across tens of thousands of lines.\n`,
        );
      }
      if (s === 2) {
        parts.push(
          "> [!NOTE]\n> Virtualized blocks materialize synchronously when jumping via the outline, search results, or keyboard navigation.\n",
        );
      }
      if (s === 3 && i % 2 === 0) {
        parts.push(
          "```ts\nexport function binarySearchHeading(offsets: number[], y: number): number {\n  let lo = 0, hi = offsets.length - 1;\n  while (lo <= hi) {\n    const mid = (lo + hi) >> 1;\n    if (offsets[mid] <= y) lo = mid + 1; else hi = mid - 1;\n  }\n  return Math.max(0, hi);\n}\n```\n",
        );
      }
    }
  }
  return parts.join("\n");
}

function generateDiagramCardPng(outPath) {
  const py = `
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

w, h = 760, 290
img = Image.new("RGB", (w, h), (248, 250, 252))
d = ImageDraw.Draw(img)

# Soft subtle header band
d.rounded_rectangle((12, 12, w - 12, h - 12), radius=18, fill=(255, 255, 255), outline=(226, 232, 240), width=2)
f_title = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 22)
f_sub = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 14)
f_lbl = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 15)
f_num = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 17)

d.text((38, 32), "Markora v0.5 — 2 MiB Document Typing Latency (P95)", font=f_title, fill=(15, 23, 42))
d.text((38, 64), "Lower is better  ·  30,350 lines, 5,001 blocks  ·  8.4x faster with block virtualization", font=f_sub, fill=(100, 116, 139))

bars = [
    ("Before (Unvirtualized)", 130.8, (203, 213, 225), (71, 85, 105)),
    ("After (v0.5 Virtualized)", 15.6, (226, 94, 52), (194, 65, 12)),
]
max_val = 145.0
bar_x = 248
bar_max_w = 405
for idx, (label, val, fill, text_col) in enumerate(bars):
    y = 118 + idx * 72
    d.text((38, y + 12), label, font=f_lbl, fill=(30, 41, 59))
    bw = max(24, int(bar_max_w * (val / max_val)))
    d.rounded_rectangle((bar_x, y + 4, bar_x + bw, y + 42), radius=10, fill=fill)
    d.text((bar_x + bw + 14, y + 12), f"{val:.1f} ms", font=f_num, fill=text_col)

# 60 FPS guide line
fps_x = bar_x + int(bar_max_w * (16.6 / max_val))
for yy in range(106, 256, 8):
    d.line((fps_x, yy, fps_x, min(256, yy + 4)), fill=(16, 185, 129), width=2)
d.text((fps_x - 24, 258), "16.6 ms (60 FPS)", font=f_sub, fill=(5, 150, 105))

Path(${JSON.stringify(outPath)}).parent.mkdir(parents=True, exist_ok=True)
img.save(${JSON.stringify(outPath)})
`;
  execFileSync("python3", ["-c", py], { stdio: "inherit" });
}

export async function prepareFixtures(cdnBaseUrl = "http://127.0.0.1:18923") {
  await rm(WORKSPACE_DIR, { recursive: true, force: true });
  await mkdir(WORKSPACE_DIR, { recursive: true });
  await mkdir(BIN_DIR, { recursive: true });
  await mkdir(ASSETS_DIR, { recursive: true });

  for (const [rel, content] of Object.entries(FILES)) {
    const dest = path.join(WORKSPACE_DIR, rel);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, content, "utf8");
  }
  await writeFile(path.join(WORKSPACE_DIR, "handbook-long.md"), generateLongHandbook(), "utf8");
  generateDiagramCardPng(CARD_PNG_PATH);

  // Executable mock JSONL uploader for the Custom CLI image upload demo scene.
  const uploader = `#!/usr/bin/env node
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const fileFlag = args.indexOf("--file");
const filePath = fileFlag >= 0 ? args[fileFlag + 1] : args[args.length - 1];
const cdnDir = ${JSON.stringify(path.join(DEMO_ROOT, "cdn"))};
const baseUrl = process.env.MARKORA_DEMO_CDN || ${JSON.stringify(cdnBaseUrl)};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const emit = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

async function main() {
  const isTest = filePath && path.basename(filePath).startsWith("markora-test");
  const steps = isTest ? [0.5] : [0.24, 0.58, 0.88];
  const stepMs = isTest ? 120 : 380;
  for (const progress of steps) {
    emit({ type: "progress", progress });
    await pause(stepMs);
  }
  await mkdir(cdnDir, { recursive: true });
  const name = isTest ? "test-ok.png" : "architecture-card.png";
  if (filePath) {
    await copyFile(filePath, path.join(cdnDir, name));
  }
  emit({
    type: "result",
    url: baseUrl + "/" + name,
    alt: isTest ? "Test upload" : "Markora v0.5 typing latency benchmark",
  });
}

main().catch((err) => {
  emit({ type: "error", message: String(err?.message || err) });
  process.exit(1);
});
`;
  await writeFile(UPLOADER_SCRIPT_PATH, uploader, "utf8");
  await chmod(UPLOADER_SCRIPT_PATH, 0o755);

  // Stand-in `pandoc` shim for the demo recording PATH so Preferences -> Export & App
  // renders the detected-Pandoc state cleanly on headless machines without pandoc installed.
  const pandocShimPath = path.join(BIN_DIR, "pandoc");
  await writeFile(pandocShimPath, "#!/bin/sh\necho \"pandoc 3.6.4\"\n", "utf8");
  await chmod(pandocShimPath, 0o755);

  return {
    workspaceDir: WORKSPACE_DIR,
    binDir: BIN_DIR,
    cardPngPath: CARD_PNG_PATH,
    uploaderCommand: `${UPLOADER_SCRIPT_PATH} --file {file}`,
    cdnDir: path.join(DEMO_ROOT, "cdn"),
  };
}

export async function createIsolatedProfile(sceneName, options = {}) {
  const profileDir = path.join(DEMO_ROOT, `profile-${sceneName}`);
  await rm(profileDir, { recursive: true, force: true });
  const themesDir = path.join(profileDir, "themes");
  await mkdir(themesDir, { recursive: true });
  if (options.installRosePine !== false) {
    await writeFile(path.join(themesDir, "rose-pine.css"), ROSE_PINE_CSS, "utf8");
  }
  return profileDir;
}
