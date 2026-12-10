# Markora App

Markora App is the installable, local-first desktop edition of Markora — a hackable, Typora-style Markdown editor built to embed anywhere on the web. It uses Electron with native OS dialogs, menus, context menus, file pickers, and PDF export while reusing the `markora` and `markora-ui` packages for editing.

## Product features

- Native Markdown open, save, save-as, launch-with-file, drag-to-open, and single-instance flows
- Unsaved-change protection for new, open, and close actions
- VS Code–style document tabs: unsaved dot (turns into × on hover), middle-click / `Ctrl+W` to close, `Ctrl+Tab` / `Ctrl+PageDown` to cycle, drag to reorder, and a tab context menu (Close Others / to the Right / Saved / All, Copy Path, Reveal). Each tab keeps its own undo history and scroll position; closing a window with several unsaved tabs offers **Save All**, and crash recovery restores every unsaved tab
- File tree with multi-selection (click, `Ctrl`/`Cmd`+click, `Shift`+click, arrow keys), inline **Rename** (`F2`), **New File / New Folder**, **Delete** to the Recycle Bin/Trash (with confirmation), drag-and-drop **move** into folders (folders auto-expand while hovering), Copy (Relative) Path, Reveal in File Explorer/Finder, and native context menus; open tabs follow renamed or moved files
- **Find in Folder** (`Ctrl+Shift+H`, or right-click a folder): literal search across Markdown files with match-case / whole-word options, results grouped by file; picking a line opens it in a tab and selects that occurrence
- Syntax-highlighted whole-document source mode with `Ctrl+/` or `Cmd+/`
- Folder workspace tree, quick file switcher (`Ctrl+P`), outline navigation that follows the section in view, recent documents, and word, character, selection and reading-time counts
- Focus mode (`Ctrl+Shift+F`) with active-paragraph dimming, typewriter mode, editor zoom (`Ctrl+=`, `Ctrl+-`, `Ctrl+Shift+0`), and a keyboard shortcut reference (`Ctrl+Shift+/`)
- Preferences (`Ctrl+,`) for typography, page width, line height, auto-pairing, spell check, typewriter mode, and optional auto-save
- Automatic detection of external file edits with one-click reload from disk
- YAML front matter, GitHub alerts, sanitized HTML block previews, math, diagrams, footnotes, `[TOC]`, in-app link insertion (`Ctrl+K`), and a compact find-and-replace panel
- Light, dark, and system appearance modes
- Native menus and familiar document shortcuts
- Non-base64 image insertion: **Local path** (default), **Copy to `<document>.assets`**, or **Custom CLI uploader** with live image preview overlay and JSONL progress/error streaming
- Self-contained Electron distributions for the current operating system

## Image insertion & Custom CLI uploader protocol

Configure image insertion in **Preferences (`Ctrl+,`) → Images**:

- **Local path** (default): inserts relative paths for images inside the document folder, or `file://` URLs for external files. Clipboard screenshots are written to `<document>.assets/` (or Markora's `userData/images/` when unsaved) rather than base64-encoded.
- **Copy to `.assets`**: copies inserted images into a sibling `<document>.assets/` folder alongside the saved Markdown file.
- **Custom CLI**: runs a user-configured CLI command in the background while showing a live image preview with an **Uploading…** (or progress percentage) overlay, then replaces it with the returned URL.

### Custom CLI JSONL protocol

Specify a command template such as `my-uploader --file {file}` (if `{file}` is omitted, the image path is appended as the final argument). Markora also sets `MARKORA_IMAGE_PATH`, `MARKORA_FILE_NAME`, and `MARKORA_DOCUMENT_PATH` in the child environment.

Write one JSON object per line to `stdout` (non-JSON lines are ignored):

```jsonl
{"type":"progress","progress":0.45}
{"type":"result","url":"https://cdn.example.com/diagram.png","alt":"Architecture","title":"Optional title"}
```

To report an error explicitly:

```jsonl
{"type":"error","message":"401 Unauthorized: invalid upload token"}
```

Shorthand objects (`{"progress":0.45}`, `{"percent":45}`, `{"url":"https://..."}`, `{"error":"..."}`) are also accepted. If no `progress` events are emitted, Markora displays an indeterminate **Uploading…** overlay over the image preview until the `result` line arrives. On failure, the preview remains in place with the error message plus **Retry** and **Dismiss** controls.

## Develop

From the repository root:

```sh
pnpm install
pnpm build:packages
pnpm --filter markora-app dev:electron
```

`dev:electron` builds the renderer + Electron main/preload bundles and launches the desktop application.

For renderer-only browser work:

```sh
pnpm --filter markora-app dev
```

## Build a distributable application

```sh
pnpm dist:app
```

The application is written to `packages/app/release/<platform>-<architecture>`. On Linux, run `./install.sh` from that platform directory to install Markora for the current user, or launch `Markora` in place. The Electron runtime is included, so recipients do not need Node.js, pnpm, or Electron installed.

To cross-build the portable Windows x64 application from any supported host:

```sh
pnpm dist:app:windows
```

The result is `packages/app/release/win-x64/Markora.exe`. Distribute the complete `win-x64` directory because the executable uses the Electron DLLs and resources beside it. This is a portable application, not an installer.

Electron is pinned in `packages/app/package.json`; upgrading it is an explicit product update rather than an ambient dependency change.

## Automated desktop releases & Apple notarization

Desktop releases are handled by [`.github/workflows/app-release.yml`](../../.github/workflows/app-release.yml), completely separate from the `markora` npm package publishing workflow (`scripts/release-core.mjs`).

### Required GitHub configuration

Create a GitHub Actions environment named `macos-signing` with deployment policies allowing `main` and tags matching `app-v*`, and configure these five environment secrets:

- `MAC_CERTIFICATE_P12` — Base64-encoded Developer ID Application `.p12` certificate
- `MAC_CERTIFICATE_PASSWORD` — Password for the `.p12` certificate
- `MAC_TEAM_ID` — 10-character Apple Developer Team ID
- `MAC_NOTARY_APPLE_ID` — Apple ID used for `xcrun notarytool`
- `MAC_NOTARY_APP_PASSWORD` — App-specific password for notarization

### Cutting a desktop release

1. Bump `"version"` in `packages/app/package.json` (used automatically for the Windows executable metadata, macOS `Info.plist`, staged Electron manifest, and release filenames).
2. Commit and push an `app-v<version>` tag (for example, `git tag app-v0.1.0 && git push origin app-v0.1.0`), or trigger **App Release** manually via `workflow_dispatch` on `main` with `publish_release=true`.

The workflow builds and smoke-tests Linux (`x64`), Windows (`x64`), and macOS (`arm64` and `x64`), signs the Electron `.app` bundles inside-out with Hardened Runtime entitlements (`packages/app/packaging/macos/entitlements.plist`), Apple-notarizes, staples, and Gatekeeper-verifies both `.zip` and `.dmg` downloads, and publishes a GitHub Release with `SHA256SUMS.txt`.

## Document safety

Saves write and flush a temporary file before replacing the destination. The
previous saved version is kept beside the document as `.<filename>.markora-backup`.
If a file changes outside Markora after it was opened or saved, Save refuses to
overwrite it. Reopen it to review the disk version, or use Save As for a separate
copy. Untouched documents retain their original Markdown and line endings.

Unsaved changes are checkpointed to `recovery.json` in Electron's `userData`
directory. Source edits are coalesced over 300 ms; rich edits use the editor's idle
change delivery (up to five seconds during continuous typing). After an unexpected
exit, the app offers Restore or Discard recovery. Recovery is a recent checkpoint,
not a guarantee that the final keystroke before a crash reached disk. Normal close
waits for its final checkpoint. The renderer-only browser uses local storage.

The desktop dialect enables semantic footnotes, `[TOC]`, math, and diagram fences. Source and rich views
share a bounded document undo/redo history, including edits made before switching
views. Typing bursts are grouped; explicit view changes separate groups. Rich
history snapshots retain immutable editor nodes, so typing does not require
serializing the document on each keystroke. The outline uses the editor's indexed
heading positions in rich mode and CommonMark source positions in source mode.

Save As copies relative images within the original document folder to the new
folder while keeping the authored URLs unchanged. Existing different images are
never overwritten, and references outside the document folder require saving in
the original folder or using absolute URLs. External HTTP images are not copied.
The app asks before saving table structures that Markdown cannot represent.

Run `pnpm test:app:browser` from the repository root for production-renderer
behavior checks, including CDP input, mode-switch history, exact-source saves,
modal focus, outline navigation, footnotes, and recovery. These run alongside the
unit/typecheck job in CI; native filesystem checks also use isolated Electron CDP
sessions during development.


## Manual Windows and macOS builds

In GitHub, open **Actions → Build desktop binaries → Run workflow**. Choose
`windows-x64`, `macos-arm64` (Apple Silicon), `macos-x64` (Intel), or `all`.
The default builds Windows only. This workflow has only `workflow_dispatch`:
commits, pull requests, tags, and schedules never start binary builds.

Each selected target builds on its native runner, verifies the packaged manifest
and renderer entry, and checks that the native process stays running through
startup. Detailed CDP checks live in the separate app browser suite. Successful jobs upload a ZIP and SHA-256
checksum under the run's **Artifacts** section. Artifacts expire after seven days;
download them before then. ZIP contents include the Electron runtime. Extract the
complete Windows folder before running `Markora.exe`; the Mac ZIP contains
`Markora.app` and preserves its permissions and framework symlinks.

Windows builds have no publisher signature. Mac builds are ad-hoc signed after
packaging, without Developer ID signing or notarization. These are testable
portable builds; trusted public distribution still needs signing credentials.
The existing browser and performance workflows keep their separate triggers.

Source and rich views retain their own caret and scroll positions when switching.
Entering source mode asks for consent if the current table structure cannot be
represented by Markdown; cancelling leaves the rich document intact. Accepted
source edits remain undoable back to the rich snapshot.

Word counts and source outlines run in a coalescing worker. Stale outline entries
are disabled until current positions arrive. See
[desktop performance measurements](../../docs/desktop-performance.md) for the
100 KB–1 MB source-typing comparison and reproduction command.

## Find, previews, and export

- **Find and replace** (`Ctrl/Cmd+F` or `Ctrl/Cmd+H`) searches the active view. Rich
  searches cross formatting marks within a text block; source searches include
  Markdown syntax. Matching is literal, with case and Unicode whole-word options.
  Replace all is one document undo step. Searches report a 10,000-match limit and
  disable Replace all when exceeded; up to 1,000 matches plus the active result
  are highlighted to bound decoration work.
- Inline/block math uses a locally bundled, lazy-loaded KaTeX parser and native
  MathML. Mermaid uses a lazy-loaded local renderer with strict security and SVG
  labels. Source-edit controls retain the extension's stale-target protection.
  Configuration directives and active/unsupported SVG output fall back to source;
  GeoJSON, TopoJSON and STL remain editable source without a preview renderer.
- **Insert → Math**, the Σ toolbar button, or **Ctrl/Cmd+Shift+M** inserts a display
  formula and focuses its highlighted TeX source in the document. Click any existing
  formula to edit it directly; click elsewhere or press **Escape** to render it.
  **Ctrl/Cmd+Enter** or **Tab** continues writing after the formula; inline formulas
  also accept **Enter**. The context menu offers inline insertion and conversion.
  Edits update the document as you type and remain undoable across rich/source mode
  switches. Empty formulas are removed on exit. Invalid TeX remains available as
  source; text incompatible with Markdown's math delimiters is preserved as text.
  There is no math modal. The app and playground use the same extension-owned UI.
- **Export HTML** writes a static, sanitized document with inline styles, MathML,
  rendered Mermaid (or source on rendering failure), and embedded native local
  images. Remote images remain remote. Local image embedding accepts PNG, JPEG,
  GIF, WebP and SVG, with a 20 MB limit per image. Missing local files report an
  error. Export preserves the active document's path, saved baseline and history.
- **File → Export → PDF…** (or **Export PDF** in the toolbar) in the desktop app writes the same document to the chosen PDF
  path using Chromium printing and an atomic file replacement. Browser previews
  show **Print / Save as PDF** and open their print dialog. Editor tools, search
  highlights and source-mode chrome are excluded; current source edits are included.

Renderer configuration follows the official [KaTeX options](https://katex.org/docs/options),
[Mermaid API](https://mermaid.js.org/config/usage.html), and
[Chromium printing protocol](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-printToPDF).
The native PDF path uses Electron's `webContents.printToPDF()` directly in the main process and writes the output atomically.
The native File menu is available on Windows, Linux and macOS, with both PDF and
HTML exports using the same actions as the toolbar. Export actions stay disabled
while an export is running.

## Native behavior checks

The manual binary workflow has an optional **behavior_checks** checkbox (off by default). It runs `scripts/native-behavior.mjs` over CDP on the packaged Electron build, and
uploads a JSON report, screenshot and runtime log. No Windows/macOS build runs on pushes, PRs or schedules.

The checks cover native command-line opening, relative image loading, math,
atomic saves and backups, edits during a delayed save, Save As with asset copying,
find/replace and undo, native HTML/PDF output, recovery and unsaved-close handling.
Only file chooser interaction is substituted; filesystem writes and the
Chromium PDF renderer are real. Unicode insertion is synthetic and does **not** certify
OS IME, VoiceOver/NVDA or native chooser accessibility. Those remain human checks
in the [assistive technology checklist](../../docs/assistive-technology-checklist.md).

For a local diagnostic build after `pnpm build:app`:

```sh
node packages/app/scripts/electron.mjs build linux x64
node packages/app/scripts/native-behavior.mjs linux x64
```

Use `win x64`, `osx arm64` or `osx x64` on the corresponding host. Linux needs a
display (for example `xvfb-run -a` in a headless environment).

PDF exports use the selected theme’s colors, typography, headings, tables, and code surfaces. System appearance is resolved when export starts. Dark themes retain their dark paper background. Exporting from source mode uses the latest source without changing document history or saved state.
