# Markora App

![Markora](./banner.png)

A hackable, Typora-style Markdown editor — local-first on your desktop, and built on the embeddable [`markora`](./README.md) engine.

[Download Latest Release](https://github.com/KevinWang15/markora/releases) · [Try the Web Playground](https://KevinWang15.github.io/markora/) · [Embeddable Library README](./README.md)

| | |
|---|---|
| **Live WYSIWYG & Slash commands (`/`)**: instant Markdown formatting, callouts, tables & `Ctrl+/` source view<br>![Live WYSIWYG and Slash commands](docs/app-demo/writing-slash.gif) | **Math, Mermaid diagrams & Code blocks**: local KaTeX inline editing, live Mermaid SVG previews, YAML front matter & footnotes<br>![Math and Mermaid diagrams](docs/app-demo/math-diagrams.gif) |
| **Multi-tab & Drag-to-split panes**: reorder tabs, drag to split side-by-side or stacked, resize dividers & collapse the sidebar<br>![Tabs and split panes](docs/app-demo/tabs-panes.gif) | **Workspace tree, Quick Open & Find in Folder**: `Ctrl+P` files, `Ctrl+Shift+P` actions & `Ctrl+Shift+H` folder-wide search<br>![Workspace navigation and search](docs/app-demo/workspace-search.gif) |
| **Built-in & Custom CSS themes + Zoom**: switch Light, Sepia, Night or live-reloaded `.css` themes & zoom with `Ctrl+=/-`<br>![Themes and custom CSS](docs/app-demo/themes-custom-css.gif) | **Focus & Typewriter modes**: hide all chrome, dim surrounding paragraphs & keep your active line centered<br>![Focus and Typewriter modes](docs/app-demo/focus-typewriter.gif) |
| **Non-base64 images & Custom CLI uploader**: local paths, `.assets` copies, or custom CLI scripts with live JSONL progress overlays<br>![Image paste and Custom CLI uploader](docs/app-demo/image-upload.gif) | **Virtualized long documents & Export**: 60 FPS editing on multi-megabyte handbooks, binary-search Outline & HTML/PDF/Pandoc export<br>![Virtualized long documents and export](docs/app-demo/long-doc-export.gif) |

These are recorded from the real Electron app by `scripts/app-demo/record.sh` (see [Demo recordings](#demo-recordings)).

---

## Why Markora App

Markora keeps your documents as plain `.md` files in ordinary folders on disk — no accounts, no proprietary databases, and no cloud sync required:

- **Typora-style seamless writing**:
  - Headings, **bold**, *italic*, `inline code`, blockquotes, lists, task checklists, and pipe tables format live as you type, with optional auto-pairing for brackets, quotes, and Markdown delimiters.
  - Type **`/`** at the start of any line to insert headings, callouts (`NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`), tables, code fences, math blocks, Mermaid/PlantUML diagrams, images, or YAML front matter without touching the mouse.
  - Press **`Ctrl+/`** (`⌘/` on macOS) at any moment to switch to syntax-highlighted whole-document Markdown source and back, sharing a unified undo/redo stack across both views.
- **Rich technical & visual Markdown — 100% local**:
  - **Math (`$...$` / `$$...$$`)**: click any formula (or press `Ctrl/Cmd+Shift+M`) to edit highlighted LaTeX inline; press `Esc` to render instantly with locally bundled KaTeX.
  - **Diagrams**: live local SVG rendering for **Mermaid** and **PlantUML**, plus exact-source fences for GeoJSON, TopoJSON, and STL.
  - **Code blocks**: viewport-lazy CodeMirror editors with built-in syntax highlighting across common languages.
  - **Structured writing**: YAML front matter, GitHub-style alerts, semantic footnotes with diagnostics and jump links, `[TOC]` blocks, sanitized HTML previews, and rectangular table matrix selection/reordering.
- **Multi-tab & multi-pane workspace**:
  - VS Code–style document tabs with unsaved indicators, middle-click / `Ctrl+W` close, `Ctrl+Tab` cycling, pointer-captured drag reordering, and tab context menus.
  - Drag any tab to the left, right, top, or bottom edge of an editor to split into arbitrary side-by-side or stacked panes; drag dividers to resize, double-click to snap back to 50/50, maximize/restore any pane, or tear a tab out into its own native window.
  - Session restore reopens your folder, tabs, and split layout right where you left off.
- **Fast workspace navigation & search**:
  - **File tree** with multi-selection (`Ctrl/Cmd+Click`, `Shift+Click`), inline rename (`F2`), new file/folder, Trash/Recycle Bin delete, drag-and-drop move into folders (open tabs track moved/renamed paths automatically), and native OS context menus.
  - **Quick Open (`Ctrl/Cmd+P`)** for fuzzy file jumping and **Quick Actions (`Ctrl/Cmd+Shift+P`)** for running any command, export, or theme switch from the keyboard.
  - **Find in Folder (`Ctrl/Cmd+Shift+H`)** for literal search across every Markdown file in your workspace (with match-case and whole-word toggles), plus in-document **Find & Replace (`Ctrl/Cmd+F` / `H`)**.
  - **Collapsible Outline** with live heading filtering, collapse/expand all, and binary-search scroll-spy that stays smooth even across hundreds of sections.
  - **Local Markdown link navigation**: click relative `[links](./other.md#section)` to open or create sibling notes and jump straight to the target heading.
- **Calm writing modes & hackable themes**:
  - **Focus mode (`Ctrl/Cmd+Shift+F`)** hides the sidebar, titlebar chrome, and toolbar while gently dimming surrounding paragraphs; **Typewriter mode** keeps the active line vertically centered.
  - **Built-in themes**: `System`, `Light`, `Dark`, `GitHub`, `Newsprint`, `Sepia`, `Night`, and `High contrast`.
  - **Custom CSS themes**: open Markora's `themes/` folder from **Preferences → Editor & Files** and drop in any `.css` stylesheet (a `rose-pine.css.example` starter is created automatically). Markora watches the folder and hot-reloads edits live.
  - **Typography controls**: switch font family (`Theme`, `Serif`, `Sans`, `Mono`), page width (`Narrow`, `Balanced`, `Wide`, `Full`), line height, and editor zoom (`Ctrl/Cmd+=`, `Ctrl/Cmd+-`, `Ctrl/Cmd+Shift+0`, or `Ctrl/Cmd+Wheel`).
- **Non-base64 image handling & Custom CLI uploader**:
  - **Local path** (default): inserts relative paths inside the document folder (or `file://` URLs for external files) and saves pasted screenshots beside your note instead of bloating Markdown with base64 strings.
  - **Copy to `.assets`**: automatically copies inserted images into `<document>.assets/`.
  - **Custom CLI uploader**: configure any shell command (e.g. `my-uploader --file {file}`) in **Preferences → Images**. Markora shows a live preview with an **Uploading…** / percentage progress overlay driven by newline-delimited JSON on `stdout`, then swaps in the returned URL on completion:
    ```jsonl
    {"type":"progress","progress":0.45}
    {"type":"result","url":"https://cdn.example.com/diagram.png","alt":"Architecture"}
    {"type":"error","message":"401 Unauthorized"}
    ```
- **Themed export (HTML, PDF, Word, EPUB, LaTeX)**:
  - Built-in **Export HTML** (self-contained static HTML with inline styles, MathML, Mermaid SVGs, and embedded local images) and native **Export PDF** (using Chromium's `printToPDF` with your active theme, including dark themes).
  - Optional **Pandoc integration** (**Preferences → Export & App**) adds one-click export to **Word (`.docx`)**, **EPUB (`.epub`)**, and **LaTeX (`.tex`)** with custom extra arguments.
- **Local-first safety**:
  - Atomic temp-file + rename saves with automatic `.<filename>.markora-backup` snapshots, external-edit detection with one-click reload from disk (never silently overwriting external changes), multi-tab unsaved close protection (**Save All**), and automatic crash recovery (`recovery.json`).

---

## Performance

Starting in **v0.5.0**, Markora App enables opt-in top-level **block virtualization** (alongside binary-search outline tracking, virtualized long outlines, isolated active-heading updates, and cached rich `EditorState` tab switching) so multi-megabyte handbooks edit and scroll at 60 FPS.

Measured in Chromium/Electron against synthetic Markdown benchmarks:

| Document | Metric | Before v0.5 | v0.5.0 | Improvement |
| --- | --- | ---: | ---: | ---: |
| **2 MiB** (30,350 lines, 5,001 blocks) | `.ProseMirror` DOM nodes | 78,901 | **5,174** | **-93.4%** |
| | Open time | 2,671 ms | **659 ms** | **4.1× faster** |
| | Typing P95 (top / mid / bottom) | 98.7 / 110.8 / 130.8 ms | **15.6 / 15.8 / 15.6 ms** | **8.4× faster** |
| | Scroll P95 (Outline open) | 118.7 ms | **19.5 ms** | **6.1× faster** |
| | Rich Find (`Ctrl+F`) | 395 ms | **204 ms** | **1.9× faster** |
| **5 MiB** (76,000 lines, 12,500 blocks) | Open / Typing P50 / Scroll P95 | ~200k DOM nodes | **1,401 ms** / **14.7–29.5 ms** / **30.1–46.7 ms** | Smooth 5 MiB editing |
| **500 KiB tech-rich** (math + Mermaid + footnotes + tables + code) | Open / Typing P95 / Scroll P95 | 1,427 ms / 67.3 ms / 89.6 ms | **393–555 ms** / **16.5 ms** / **30.6 ms** | **2.9×–4.1× faster** |
| **500 KiB tab switch** | Switch P50 (P95) | 336.0 ms (362 ms) | **66.0 ms (66.2 ms)** | **5.5× faster** |

Virtualization materializes target sections synchronously on outline jumps, search selections, and `Ctrl+End`, and expands all blocks cleanly during `beforeprint` so PDF export and printing stay complete.

---

## Download & Install

Grab the latest prebuilt release from [GitHub Releases](https://github.com/KevinWang15/markora/releases) (all desktop builds are self-contained — no Node.js or Electron install required):

- **macOS (Apple Silicon & Intel — Developer ID signed & Apple notarized):**
  - Download `Markora-<version>-macos-arm64.dmg` (Apple Silicon) or `Markora-<version>-macos-x64.dmg` (Intel), open the DMG, and drag **Markora.app** into **Applications** (ZIP archives are also provided).
- **Windows (x64):**
  - **Installer (recommended):** run `Markora-<version>-windows-x64-setup.exe` (includes optional `.md` file associations and Start Menu shortcut).
  - **Portable:** extract `Markora-<version>-windows-x64.zip` and run `Markora.exe`.
- **Linux (x64):**
  - Extract `Markora-<version>-linux-x64.tar.gz` and run `./install.sh` (or `./install.sh --set-default` to register `.md` file associations), or launch `./Markora` directly.
- **Verify downloads:** every release includes `SHA256SUMS.txt`.

---

## Key Shortcuts

| Action | Windows / Linux | macOS |
| --- | --- | --- |
| New tab / Open file / Open folder | `Ctrl+N` / `Ctrl+O` / `Ctrl+Shift+O` | `⌘N` / `⌘O` / `⌘⇧O` |
| Save / Save As / Close tab | `Ctrl+S` / `Ctrl+Shift+S` / `Ctrl+W` | `⌘S` / `⌘⇧S` / `⌘W` |
| Quick Open file / Quick Actions | `Ctrl+P` / `Ctrl+Shift+P` | `⌘P` / `⌘⇧P` |
| Find / Find & Replace / Find in Folder | `Ctrl+F` / `Ctrl+H` / `Ctrl+Shift+H` | `⌘F` / `⌥⌘F` / `⌘⇧H` |
| Toggle Rich ↔ Markdown Source | `Ctrl+/` | `⌘/` |
| Focus mode / Toggle sidebar | `Ctrl+Shift+F` / `Ctrl+Shift+B` | `⌘⇧F` / `⌘⇧B` |
| Zoom in / out / reset | `Ctrl+=` / `Ctrl+-` / `Ctrl+Shift+0` | `⌘=` / `⌘-` / `⌘⇧0` |
| Insert slash block / Display math / Link | `/` / `Ctrl+Shift+M` / `Ctrl+K` | `/` / `⌘⇧M` / `⌘K` |
| Preferences / Keyboard Shortcuts | `Ctrl+,` / `Ctrl+Shift+/` | `⌘,` / `⌘⇧/` |

---

## Building from Source

Requires Node.js 22+ and `pnpm`:

```sh
pnpm install
pnpm build:packages
pnpm --filter markora-app dev:electron
```

To package a self-contained desktop build into `packages/app/release/<platform>-<arch>`:

```sh
pnpm dist:app
```

For packaging details, native checks, custom CLI uploader specs, and the macOS signing/notarization workflow, see [`packages/app/README.md`](./packages/app/README.md). For embedding Markora in web applications, see [`README.md`](./README.md).

---

## Demo Recordings

`scripts/app-demo/record.sh [scene ...]` builds Markora App and re-records the GIFs in `docs/app-demo/` directly from the real Electron application (all 8 scenes by default, ~2 minutes; pass `--no-build` to reuse an existing build):

```sh
# Re-record every demo GIF
scripts/app-demo/record.sh

# Re-record specific scenes without rebuilding
scripts/app-demo/record.sh --no-build writing-slash tabs-panes
```

Available scenes: `writing-slash`, `math-diagrams`, `tabs-panes`, `workspace-search`, `themes-custom-css`, `focus-typewriter`, `image-upload`, `long-doc-export`.

It runs on Linux using `xvfb-run`, Playwright (`@playwright/test` Electron driver), Python 3 with `Pillow`, and `ffmpeg` (two-pass optimal palette encoding with MD5 frame deduplication). Everything runs against an isolated demo workspace and `--user-data-dir` under `/tmp/markora-demo/`, so it never touches your real desktop, clipboard, or Markora settings. Scratch frames and 3×3 QA contact sheets go to `scripts/app-demo/out/` (gitignored).
