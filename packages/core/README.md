# markora

A hackable, Typora-style Markdown editor — built to embed anywhere on the web.

`markora` is a headless, embedded Markdown editor toolkit built with ProseMirror and CodeMirror. It provides Typora-style editing while the host application owns mounting, persistence, product chrome, network access, and security policy. Markora parses a documented Markdown dialect into an editable ProseMirror document and serializes supported content to a predictable canonical form.

## Features

- Semantic import/edit/export for the documented Markdown dialect, with normalized serialization
- Exact, inert source preservation for valid link-reference definitions and conservatively recognized front matter, display math, HTML, and directives
- Headings, blockquotes, GitHub-style callout blocks (`NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`), lists, task items, images, code fences, and pipe tables
- Inline marks for bold, italic, code, strike, and links
- Exact, lightweight source-text code-fence shells with viewport-lazy CodeMirror editing
- Opt-in top-level block virtualization (`virtualization: true`) for smooth editing and scrolling in long documents
- Extensible slash command menu (`slashCommands` / `markora/slash`) with inline keyword hint, grouped icons, runtime registration, and headless menu rendering
- Transport-agnostic real-time collaborative CRDT editing (`markora/collab`) powered by Yjs with per-user undo/redo and colored remote cursors (including inside CodeMirror code blocks)
- Optional Google Docs–style highlights and comment threads (`markora/comments`) with rich Markdown comment bodies, `@mentions`, clean read-only reviewing (`editable: false`), four overlap modes, and optional Yjs sync (`createYjsCommentsSync`)
- Optional Google Docs–style inline suggestions / tracked changes (`markora/suggestions`) with clean canonical Markdown serialization, Accept/Reject popover & sidebar, native Yjs sync, and CJK/IME support
- Optional extensible `@mentions` (`markora/mentions`) with sync/async autocomplete for both the editor and standalone `<textarea>`/`<input>` fields
- Lazy-loaded CodeMirror runtime and built-in languages with host-extensible loaders
- Toolbar-friendly commands for formatting, links, images, mature table workflows, clipboard modes, and undo/redo
- Per-editor URL/image/navigation/upload policy plus managed navigation around tables and code blocks
- Reconciled host updates, idle Markdown delivery, deterministic reset, and complete teardown semantics
- Creation-time extension composition with official optional syntax packages
- Localized, RTL-aware, themeable, keyboard-accessible embedded interactions

## Markdown compatibility

`markdown`, `editor.commands.reconcileMarkdown()`, and `editor.commands.resetMarkdown()` are parsing boundaries. `editor.getMarkdown()` and `onChange` return normalized serialization, not the original document bytes. The root entry retains valid CommonMark link-reference definitions plus conservatively recognized front matter, standalone display math, HTML, comments, and directives as inert source atoms. Reference uses still normalize to inline links, while unused and duplicate definition source no longer disappears. Other unsupported extensions may still be reinterpreted without an error. Official extension packages claim their documented forms and give them semantic behavior.

Read the complete [Markdown dialect and fidelity contract](./MARKDOWN_COMPATIBILITY.md), which is also included in the published package.

Opaque HTML is displayed as text and never executed inside the editor. Serialized Markdown still contains that source, so downstream HTML rendering must apply its own sanitization.

## Install

```bash
npm install markora
```

For real-time collaborative editing (`markora/collab`), also install the optional Yjs peer dependencies:

```bash
npm install markora yjs y-prosemirror y-protocols lib0
```

This README describes the `0.1.x` API. The published `markora` package ships these subpath entries and stylesheets:

| Entry | Stylesheet | Purpose |
| --- | --- | --- |
| `markora` | `markora/styles.css` | Full editor (`createEditor`), native callouts, slash command exports, themes/resources/tables/CodeMirror. `styles.css` already bundles `alerts.css` and `slash.css`. |
| `markora/minimal` | `markora/minimal.css` | Lean CommonMark-only static bundle without CodeMirror, tables, tasks, callouts, or slash commands. |
| `markora/collab` | `markora/collab.css` | Transport-agnostic Yjs CRDT collaboration, remote cursors, per-user undo, Yjs comment sync (`createYjsCommentsSync`), and WebSocket/BroadcastChannel sync helpers. Always import `markora/collab.css` when rendering remote cursors. |
| `markora/comments` | `markora/comments.css` | Optional Google Docs–style highlights and comment threads (works in editing and read-only modes, zero Yjs dependency, four overlap policies, portable text-quote re-anchoring, rich Markdown comment bodies, `@mentions`, floating selection popover, and optional sidebar panel). |
| `markora/suggestions` | `markora/suggestions.css` | Optional Google Docs–style Suggesting mode / tracked changes (`<ins>`/`<del>` native ProseMirror marks, clean canonical Markdown projection, CJK/IME reconciliation, click-to-accept/reject popover, and optional sidebar panel). |
| `markora/mentions` | `markora/mentions.css` | Optional extensible `@mention` autocomplete for the editor (`createMentionsExtension`) and standalone `<textarea>`/`<input>` elements (`attachMentionAutocomplete`), round-tripping to clean `@handle` Markdown. |
| `markora/block-handles` | `markora/block-handles.css` | Optional drag grip and insert button for top-level blocks. |
| `markora/slash` | `markora/slash.css` | Extensible `/` command menu extension, default command set, icons, and filtering helpers (for `markora/minimal` or direct extension composition). |
| `markora/alerts` | `markora/alerts.css` | GitHub-style callout blocks extension and localization messages (already active by default in root `markora`; import explicitly for `markora/minimal`). |
| `markora/themes` | `markora/themes.css` | Eight scoped built-in themes, `defineTheme`, and `createThemeController`. |
| `markora/extension-api` | — | Versioned extension authoring API and shared ProseMirror/markdown-it constructors. |

Companion syntax extensions, renderers, and UI are separate workspace packages, not bundled into `markora`.

When upgrading from 0.0.1, rebuild host integrations against the current types and regenerate persisted extension manifests with compatible definitions. Custom extensions must declare a compatible core range, such as `markora: "^0.1.0"`; `^0.0.1` does not accept 0.1.0. The extension API has its own independent version.

Version 0.1.2 adds `createAtomView` through extension API 1.5.0 and shares atom selection, accessibility, event ownership, and cleanup across built-in and optional atom views. Extensions using this helper require both a `markora` peer dependency of `^0.1.2` and runtime compatibility `{ markora: "^0.1.2", extensionApi: "^1.5.0" }`. Opaque-node selection uses the shared 2px outline with a 2px offset; customize it with `--mdw-atom-selection-color`.

## Quick start

```ts
import { createEditor } from "markora";
import "markora/styles.css";

const hostElement = document.querySelector<HTMLElement>("#editor");

if (!hostElement) {
  throw new Error("Editor host not found.");
}

const editor = createEditor({
  element: hostElement,
  markdown: "# Hello Markora",
  ariaLabel: "Document body",
  autofocus: true,
  onChange(nextMarkdown, { origin }) {
    saveDraft(nextMarkdown, { origin });
  },
});

const unsubscribe = editor.subscribe("update", ({ origin }) => {
  markDocumentDirty(origin); // Cheap and synchronous; no Markdown serialization.
});

// Later, when the host view unmounts:
unsubscribe();
editor.destroy();
```

## Native callout blocks

GitHub-style callout blocks (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, and `[!CAUTION]`) are **enabled by default** in the root `createEditor()` entry, with styled headers, Octicon icons, a live kind-switcher popover, and typing shortcuts (type `> [!TIP]` followed by `Enter` to convert a blockquote, or `Backspace` at offset 0 of an empty callout to unwrap). Their styles are already included in `markora/styles.css`.

```ts
import { createEditor } from "markora";
import "markora/styles.css";

// Enabled by default:
const editor = createEditor({
  element: hostElement,
  markdown: "> [!TIP]\n> Callouts work out of the box.",
});

// Disable callouts if you want plain blockquotes instead:
const plainEditor = createEditor({
  element: otherHost,
  callouts: false,
});

// Or customize labels / localize built-in callout copy:
const localizedEditor = createEditor({
  element: localizedHost,
  callouts: {
    messages: {
      kindLabels: { note: "Note", tip: "Astuce" },
    },
  },
});
```

For full typed programmatic control (`wrap`, `toggle`, `setKind`, `unwrap`, `getActive`, `getAlerts`, `isActive`, `canWrap`, `canToggle`, `canSetKind`, `canUnwrap`) or to opt into callouts inside `markora/minimal`, compose `createAlertsExtension()` from `markora/alerts` (or root `markora`):

```ts
import { createEditor } from "markora/minimal";
import { createAlertsExtension } from "markora/alerts";
import "markora/minimal.css";
import "markora/alerts.css";

const alerts = createAlertsExtension();
const editor = createEditor({
  element: hostElement,
  extensions: [alerts],
  markdown: "> [!WARNING]\n> Handle with care.",
});

editor.extensions.get(alerts).commands.setKind("caution");
```

Callout styling exposes `--mdw-alert-*` custom properties for host theming.

## Optional block handles

Install the extension only in editors that need a gutter. The drag grip works on its own.
Enable slash commands to add the plus button, including any custom commands.

```ts
import { createEditor } from "markora";
import { createBlockHandlesExtension } from "markora/block-handles";
import "markora/styles.css";
import "markora/block-handles.css";

const handles = createBlockHandlesExtension({ enabled: false });
const editor = createEditor({
  element: document.querySelector<HTMLElement>("#editor")!,
  slashCommands: true,
  extensions: [handles],
});

// When the user opts in
editor.extensions.get(handles).commands.setEnabled(true);
```

Hover over a block or press Alt+F10 in the editor. Tab to the grip and use ↑ or ↓,
or drag to the insertion line. Each move reorders one top-level block, including
the contents of a list, table or quote. Escape, losing pointer capture or a concurrent
edit cancels the drag. The controls unmount in read-only mode. Use `addLabel` and
`moveLabel` for translated button labels.

The plus button uses `openAfterBlock(position)` from the slash extension. Pass the
document offset immediately before the block. Choosing a command creates a paragraph
below the block or reuses an empty paragraph. The command receives a collapsed range
and `deleteTrigger()` has no effect. Dismissing the menu leaves the document and undo
history unchanged. Custom renderers can check `state.blockPos` to identify this mode.

## Extensible slash commands

Enable the built-in `/` command menu with `slashCommands: true` (styles are already included in `markora/styles.css`), or pass a `SlashCommandsOptions` object to extend, override, filter, or completely replace commands:

```ts
import { createEditor } from "markora";
import "markora/styles.css";

const editor = createEditor({
  element: hostElement,
  slashCommands: {
    // Keep all built-in items and add or override specific IDs:
    extraItems: [
      {
        id: "timestamp",
        label: "Current date",
        group: "Common",
        keywords: ["date", "today", "now"],
        icon: "📅",
        run({ view }) {
          view.dispatch(view.state.tr.insertText(new Date().toISOString().slice(0, 10)));
        },
      },
      // Passing an existing built-in ID replaces that command in place:
      {
        id: "image",
        label: "Upload image…",
        group: "Media & Blocks",
        icon: "image",
        tone: "purple",
        run() {
          openHostImagePicker(editor);
        },
      },
    ],
    exclude: ["divider"], // Optionally omit specific built-in IDs
    placeholder: "Type a keyword", // Inline ghost hint after `/` (or `false` to disable)
    allowInline: false, // Set `true` to also trigger after whitespace mid-paragraph
  },
});
```

### Built-in item IDs

`createDefaultSlashCommands()` ships these IDs (grouped into primary, `Common`, `Headings`, `Callouts`, and `Media & Blocks`):

- Primary: `ordered-list`, `bullet-list`, `code-block`, `quote`, `divider`, `link`
- `Common`: `task-list`
- `Headings`: `heading-1`, `heading-2`, `heading-3`
- `Callouts`: `callout-note`, `callout-tip`, `callout-important`, `callout-warning`, `callout-caution` (shown automatically when callouts are enabled)
- `Media & Blocks`: `table`, `image`

### Runtime registration, custom UI, and `markora/minimal`

Compose `createSlashCommandsExtension()` directly from `markora/slash` (or root `markora`) when you want typed runtime commands (`registerItem`, `registerItems`, `unregisterItem`, `open`, `openAfterBlock`, `close`, `setEnabled`), state queries (`isOpen`, `isEnabled`, `getActiveState`, `getItems`), headless menu rendering via `renderMenu`, or `markora/minimal` support:

```ts
import { createEditor } from "markora/minimal";
import { createSlashCommandsExtension } from "markora/slash";
import "markora/minimal.css";
import "markora/slash.css";

const slash = createSlashCommandsExtension({
  // Optional headless hook: supply your own React/Vue/DOM menu instead of the default popover.
  // renderMenu: ({ state, select, setActiveIndex, close }) => { ... },
});

const editor = createEditor({
  element: hostElement,
  extensions: [slash],
});

const slashApi = editor.extensions.get(slash);
slashApi.commands.registerItem({
  id: "signature",
  label: "Insert sign-off",
  group: "Common",
  run({ view }) {
    view.dispatch(view.state.tr.insertText("Best regards,"));
  },
});
slashApi.commands.setEnabled(false); // Toggle without recreating the editor
```

Additional `SlashCommandsOptions` include `trigger` (default `"/"`), `items` (replace defaults completely; accepts an array or dynamic function), `transformItems`, `groupOrder`, `filter`, `portalRoot`, `emptyMessage`, `ariaLabel`, `onOpen`, `onClose`, and `onSelect`. Keyboard navigation supports `ArrowUp`, `ArrowDown`, `Enter`, `Tab`, and `Escape`, and respects IME composition.

## Collaborative (CRDT) editing

`markora/collab` integrates **Yjs** (`yjs`, `y-prosemirror`, `y-protocols`, `lib0` — all optional peer dependencies) as a transport-agnostic extension. It provides conflict-free real-time editing, per-user CRDT undo/redo (so `Ctrl/Cmd+Z` only reverts your own edits), and colored remote collaborator cursors with high-contrast name badges across both ProseMirror text and active CodeMirror code blocks.

```bash
npm install markora yjs y-prosemirror y-protocols lib0
```

```ts
import { createEditor } from "markora";
import {
  Awareness,
  Y,
  createCollabExtension,
  createWebSocketSync,
  pickCollabColor,
} from "markora/collab";
import "markora/styles.css";
import "markora/collab.css";

const doc = new Y.Doc();
const awareness = new Awareness(doc);
const name = "Alice";

const collab = createCollabExtension({
  doc,
  awareness,
  user: {
    name,
    // Omit `color` for automatic per-user assignment with collision avoidance,
    // or compute a deterministic color explicitly:
    color: pickCollabColor(name),
  },
  cursors: {
    labelBehavior: "auto", // "auto" (show on activity + hover), "always", or "hover"
    labelFadeDelayMs: 2400,
    showCodeBlockCursors: true,
  },
  onPeersChange(peers) {
    renderPresenceBar(peers);
  },
});

const editor = createEditor({
  element: hostElement,
  extensions: [collab],
  slashCommands: true,
});

// Connect to any y-protocols WebSocket server (e.g. @markora/collab-server or y-websocket):
const transport = createWebSocketSync(doc, awareness, "wss://collab.example.com/rooms/doc-1", {
  onStatusChange(status) {
    renderConnectionStatus(status); // "connecting" | "connected" | "disconnected"
  },
  onSynced(synced) {
    // Seed only AFTER initial server sync so concurrent first joiners do not duplicate content:
    if (synced) {
      editor.extensions.get(collab).commands.seedFromMarkdown("# Shared Doc\n\nStart editing…");
    }
  },
});

// Update local collaborator identity at any time:
editor.extensions.get(collab).commands.setUser({ name: "Alice Rivera", color: pickCollabColor("Alice Rivera") });

// Teardown order: disconnect transport, destroy editor, then destroy awareness & doc.
function teardown() {
  transport.destroy();
  editor.destroy();
  awareness.destroy();
  doc.destroy();
}
```

### Transports and providers

`createCollabExtension()` only binds to your `Y.Doc` (or `Y.XmlFragment`) and optional `Awareness` — it has no network lock-in:

- **`createWebSocketSync(doc, awareness, url, options)`** (built into `markora/collab`): standard `y-protocols` binary WebSocket sync with exponential backoff reconnect and clean `pagehide` teardown. Compatible with `y-websocket`, Hocuspocus, and this repository's lightweight [`@markora/collab-server`](https://github.com/KevinWang15/markora/tree/main/packages/collab-server).
- **`createBroadcastChannelSync(doc, awareness, channelName)`** (built into `markora/collab`): zero-backend sync across browser tabs or same-page editors (with an automatic in-memory fallback when `BroadcastChannel` is unavailable). Great for local tests and side-by-side demos.
- **Any Yjs provider**: pass `provider.doc` and `provider.awareness` from `y-websocket`, `@hocuspocus/provider`, `y-webrtc`, `y-indexeddb`, Liveblocks, PartyKit, etc.

### Seeding, undo, cursors, and server-side Markdown conversion

- **Avoiding duplicate initial content:** For local/single-client setup you may pass `initialMarkdown` to `createCollabExtension()`, which populates the fragment only if it is empty at mount. For networked rooms, designate a single initializer. Two peers seeding the same empty fragment independently can duplicate the initial text even after initial sync.
- **Per-user undo/redo:** When `createCollabExtension()` is installed (with `undo !== false`), it automatically replaces Markora's single-user ProseMirror history with `y-prosemirror`'s `yUndoPlugin`. Both `Mod-z` / `Shift-Mod-z` and `editor.commands.undo()` / `redo()` route through per-user CRDT history. Use `collabApi.commands.stopCapturing()` to split undo groups explicitly.
- **Remote cursors & contrast:** Cursor colors from remote awareness payloads are sanitized before rendering, and badge text automatically chooses black or white (`pickCollabContrastColor(bg)`) for contrast. Remote edits carry transaction origin `"extension:markora-collab"`, so `onChange` and `update` subscribers can distinguish remote CRDT edits from local `"user"` edits.
- **Headless Yjs ↔ Markdown helpers:** `seedYDocFromMarkdown(codec, docOrFragment, markdown, options)` and `yFragmentToMarkdown(codec, docOrFragment, options)` convert between a `Y.XmlFragment` and canonical Markora Markdown using a compiled `MarkdownEditorCodec`.
- **`markora/minimal`:** `createCollabExtension()` works with both root `markora` and `markora/minimal`.

Use `createMarkdownEditorCodec` in Node to compile the same Markdown dialect as `createEditor`. Pass matching `extensions`, `extensionPreset`, `callouts`, `resources` and `messages` where relevant. The factory skips editor views and extension runtimes. Schema and Markdown contributions must work in your environment.

```ts
import { createMarkdownEditorCodec } from "markora";
import { Y, seedYDocFromMarkdown, yFragmentToMarkdown } from "markora/collab";

const codec = createMarkdownEditorCodec();
const doc = new Y.Doc();
seedYDocFromMarkdown(codec, doc, "**Hello**"); // Only for a new room
// After applying updates, capture both representations before awaiting storage.
const state = Y.encodeStateAsUpdate(doc);
const markdown = yFragmentToMarkdown(codec, doc);
doc.destroy();
```

## Highlights & comments (`markora/comments`)

`markora/comments` is an optional, zero-Yjs-dependency extension for Google Docs–style highlights and comment threads. Simple offline/single-user apps do not need to load it, and canonical Markdown output stays 100% clean — annotations live in a structured overlay alongside the document.

- **Works in both editing mode and read-only mode:** Set `editable: false` (and optionally `attributes: { role: "document", tabindex: "-1" }`) to strip all editing controls, syntax markers, table cell rings, and focus rings while still letting reviewers select text, highlight, add comments, reply, resolve, and delete threads.
- **Four overlap policies (inspired by `@notelix/web-marker`):** `"allow"` (default, Google Docs–style overlapping & nested threads with sweep-line overlap intensity and click-to-cycle), `"merge"` (iterative fixed-point boundary expansion), `"deleteOverlappedHighlight"`, and `"dontCreateNewHighlight"`.
- **Portable text-quote re-anchoring:** Every thread stores `{ text, textBefore, textAfter }` + `offsetHint` so highlights survive reloads, `reconcileMarkdown()`, `resetMarkdown()`, and external Markdown edits — plus live ProseMirror `Mapping` and Undo resurrection during editing.
- **CodeMirror code blocks & `markora/minimal`:** Highlights render inside active CodeMirror blocks as well as prose, tables, and callouts, and the extension works on both root `markora` and `markora/minimal`.

```ts
import { createEditor } from "markora";
import { createCommentsExtension, createCommentsPanel } from "markora/comments";
import "markora/styles.css";
import "markora/comments.css";

const comments = createCommentsExtension({
  currentUser: { name: "Ada Lovelace", color: "#2563eb" },
  overlappingHighlight: "allow", // or "merge" | "deleteOverlappedHighlight" | "dontCreateNewHighlight"
  allowInReadOnly: true,
  onThreadsChange(threads) {
    saveThreads(editor.extensions.get(comments).state.serializeThreads());
  },
  onRequestCreateComment(selection) {
    panel.openComposer(selection);
  },
});

const editor = createEditor({
  element: editorHost,
  markdown,
  editable: false, // Read-only reviewing with zero editing visuals!
  attributes: { role: "document", tabindex: "-1" },
  extensions: [comments],
});

// Optional framework-agnostic Google Docs sidebar:
const panel = createCommentsPanel({
  editor,
  comments,
  container: sidebarHost,
  currentUser: { name: "Ada Lovelace", color: "#2563eb" },
  mentions: teamMembers, // Enables @autocomplete in comment & reply composers
  richBody: true, // Default: safe inline Markdown + @mention pills
  formattingToolbar: true, // Compact B / I / <> / @ buttons in draft composer
  onMentionClick: ({ handle }) => openProfile(handle),
});

// Persist & restore threads across reloads or external Markdown edits:
const commentsApi = editor.extensions.get(comments);
const json = JSON.stringify(commentsApi.state.serializeThreads());
// Later, after reloading or reconciling Markdown:
commentsApi.commands.loadThreads(JSON.parse(json));
```

- **Commands (`editor.extensions.get(comments).commands`):** `createThread`, `addReply`, `editComment`, `deleteComment`, `setThreadColor`, `setThreadStatus`, `resolveThread`, `reopenThread`, `deleteThread`, `setActiveThread`, `setHoveredThread`, `scrollToThread`, `setShowResolved`, `setOverlappingPolicy`, `loadThreads`, `clearThreads`.
- **State (`editor.extensions.get(comments).state`):** `canAnnotate`, `getThreads`, `getThread`, `getThreadsAt`, `getThreadsInRange`, `getActiveThreadId`, `getActiveThread`, `getHoveredThreadId`, `getShowResolved`, `getOverlappingPolicy`, `getSelection`, `getSegments`, `serializeThreads`, `subscribe`.
- **Headless / custom UI:** Pass `selectionAction: false` to disable the built-in floating pill completely, or pass `renderSelectionAction` to render your own React/Vue/DOM selection popover.

### Real-time collaborative comments with Yjs

When paired with `markora/collab`, call `createYjsCommentsSync(doc, editor, comments, { mapName?, field? })` from `markora/collab` to synchronize highlights, replies, resolves, and `Y.RelativePosition` anchors live over the same `Y.Doc` (including between editing and read-only peers). For networked rooms, omit `initialThreads` on `createCommentsExtension()` and seed persisted threads only after your transport fires `onSynced(true)` if the shared room is still empty:

```ts
import { createCollabExtension, createYjsCommentsSync } from "markora/collab";
import { createCommentsExtension } from "markora/comments";

const commentsSync = createYjsCommentsSync(doc, editor, comments);
// Call commentsSync.destroy() before destroying the editor & Y.Doc.
```

### Full Markdown comments and replies

Supply the editor factory for compact Markora fields in new comments, replies and edits. The panel renders posted messages with the same Markdown features in read-only mode. Import the editor, comment, slash and mention styles for the features you enable.

```ts
import { createEditor } from "markora";
import { createCommentsPanel } from "markora/comments";

const panel = createCommentsPanel({
  editor, comments, container, currentUser, mentions,
  markdown: {
    createEditor,
    maxLength: 10_000, // Optional limit on serialized Markdown
    configure: ({ editable }) => ({
      callouts: true,
      resources: {
        resolveUrl,
        assets: editable ? { upload } : undefined,
      },
    }),
  },
});
```

The empty reply stays one row high. Focus the field for formatting, tables and source mode. Enter adds a line. Ctrl/Cmd+Enter submits. Each draft has its own editor, selection, history and uploads. Only submitted Markdown becomes part of the thread.

Return fresh extensions and UI controllers from `configure` for each instance. The panel supplies a mention extension using its directory. Parent editor state and collaboration plugins are never copied. The host controls URL resolution, upload availability and file storage. Pending and failed uploads block submission until completed, retried or dismissed.

For custom file drop confirmation, intercept files in capture and call `panel.editorAt(target)` with the target node. After confirmation, check the same editor is still active before calling its `assets.upload(files)`. Previews and source mode return null.

### Host-controlled comments

Set `onMutation` once on `createCommentsExtension` to handle writes from both
the floating controls and the panel. Omit it for local editing.

```ts
const comments = createCommentsExtension({
  canReply: thread => permissions(thread.id).reply,
  canChangeThreadStatus: thread => permissions(thread.id).moderate,
  onMutation: async action => {
    const result = await saveCommentAction(action);
    if (!result.accepted) return false;
    editor.extensions.get(comments).commands.loadThreads(result.threads);
    return true;
  },
  onMutationError: showError,
});
```

The host receives a `CommentMutation`. A standalone highlight uses
`createThread` with an empty body. Apply the saved state with `loadThreads`
or `replaceThreads`. Return `true` to clear the submitted draft, or return
`false` or throw to keep it. Both surfaces block duplicate submissions
on the same thread while a write is pending.

Use `canAnnotate` on the extension to turn off annotation. The individual
controls also support `canEditMessage`, `canDeleteMessage`, `canDeleteThread`
and `canChangeThreadColor`. A mounted panel can supply missing action hooks.
Extension settings take precedence and stay active when the panel closes.
Call `panel.refresh()` when permissions change outside the editor.

These hooks control the UI. Direct commands and Yjs synchronization still
apply local state. Enforce permissions on every write in your backend.
For external storage, `encodeYjsRange` and `resolveYjsRange` from
`markora/collab` preserve selection endpoints across edits without sharing
the discussion through Yjs. Keep the quote for matching when a range no
longer resolves.

### Rich comment bodies and @mentions

Without the `markdown` option, comment messages render inline Markdown (`**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, sanitized `https://` links, bullet lists, line breaks) and `@handle` pills using pure DOM construction (zero `innerHTML`). Pass `mentions` to `createCommentsExtension()` / `createCommentsPanel()` to enable `@` autocomplete in comment composers and reply boxes, and listen to `onMentioned` for host notifications (inline code spans like `` `@ada` `` are automatically ignored). Pass `richBody: false` on `createCommentsPanel()` to render plain text instead.

## Inline suggestions / tracked changes (`markora/suggestions`)

`markora/suggestions` adds an opt-in Google Docs–style **Suggesting mode** (`"editing"` vs `"suggesting"`). Offline/solo setups remain completely unaffected when the extension is omitted.

```ts
import { createEditor } from "markora";
import { createSuggestionsExtension, createSuggestionsPanel } from "markora/suggestions";
import "markora/styles.css";
import "markora/suggestions.css";

const suggestions = createSuggestionsExtension({
  initialMode: "suggesting",
  currentUser: () => getCurrentReviewer(), // Static author object or dynamic getter
  markdownMode: "original", // Default: exclude unaccepted edits from editor.getMarkdown()
  onModeChange(mode) {
    updateModeToggle(mode);
  },
  onSuggestionsChange(list) {
    updatePendingBadge(list.length);
  },
  onSuggestionAccept(suggestion) {
    auditLog("accepted", suggestion.id);
  },
  onSuggestionReject(suggestion) {
    auditLog("rejected", suggestion.id);
  },
});

const editor = createEditor({
  element: editorHost,
  markdown: "Hello **world** today.",
  extensions: [suggestions],
});

const api = editor.extensions.get(suggestions);
editor.getMarkdown();              // "Hello **world** today." (clean canonical Markdown)
api.state.getMarkdown("accepted"); // Preview Markdown with all suggestions accepted
api.commands.setMode("editing");   // Toggle mode without losing pending suggestions
api.commands.acceptAll();          // Single atomic undoable transaction

// Optional framework-agnostic review sidebar:
const panel = createSuggestionsPanel({
  editor,
  suggestions,
  container: sidebarHost,
  title: "Suggestions",
});
```

- **Commands (`editor.extensions.get(suggestions).commands`):** `setMode`, `toggleMode`, `suggestInsert`, `suggestDelete`, `suggestReplace`, `acceptSuggestion`, `rejectSuggestion`, `acceptAll`, `rejectAll`, `setActiveSuggestion`, `setHoveredSuggestion`, `scrollToSuggestion`.
- **State (`editor.extensions.get(suggestions).state`):** `getMode`, `isSuggesting`, `getSuggestions`, `getSuggestion`, `getActiveSuggestionId`, `getHoveredSuggestionId`, `getMarkdown(mode?)`, `subscribe`.
- **Headless popover & read-only mode:** Clicking any `<ins>`/`<del>` span opens a floating Accept/Reject popover by default (`popover: false` disables it; `renderPopover` replaces it with custom UI). When `editable: false`, reviewers can still inspect and scroll to suggestions while Accept/Reject mutations are automatically hidden and blocked.
- **Undo/Redo, Yjs collaboration, and CJK/IME support:** Insertions and deletions use native ProseMirror marks (`suggestion_insert` / `suggestion_delete`), so Undo/Redo and `markora/collab` Yjs sync work automatically with zero extra wiring. CJK/IME compositions (such as Chinese Pinyin typed over selected text) stay undisturbed while composing and reconcile cleanly to `<del>/<ins>` (or restore the original selection on `Esc`) strictly after `compositionend`.

## `@mentions` (`markora/mentions`)

`markora/mentions` provides extensible `@mention` autocomplete for both the Markora editor (`createMentionsExtension`) and standalone `<textarea>`/`<input>` fields (`attachMentionAutocomplete`). Inline mentions round-trip to standard `@handle` Markdown and intentionally ignore emails (`me@example.com`), inline code, and scoped package names (`@markora/react-ui`).

```ts
import { createEditor } from "markora";
import {
  attachMentionAutocomplete,
  createMentionsExtension,
  extractMentionsFromText,
} from "markora/mentions";
import "markora/styles.css";
import "markora/mentions.css";

// Arrays and local search functions also work. Use a provider for a remote directory.
const directory = {
  search: (query: string, signal: AbortSignal) => searchDirectory(query, signal),
  emptyMessage: "No matching people",
  errorMessage: "Could not load people",
};

const mentions = createMentionsExtension({
  items: directory,
  maxResults: 8,
  insertSpace: true,
  onSelect: (item) => notifyMentioned(item),
  onMentionClick: ({ handle, item }) => openProfile(handle, item),
});

const editor = createEditor({
  element: editorHost,
  markdown: "Ping @ada for review.",
  extensions: [mentions],
});

const mentionsApi = editor.extensions.get(mentions);
mentionsApi.state.getMentionsInDoc(); // [{ id, handle, label, from, to }, ...]
mentionsApi.commands.setItems(updatedDirectory);

// Reuse the exact same autocomplete on any standalone <textarea> or <input>:
const inputAutocomplete = attachMentionAutocomplete(commentTextarea, {
  items: directory,
  onSelect: (item) => console.log("Picked", item.handle),
});
const mentionedHandles = extractMentionsFromText(commentTextarea.value);
// Later: inputAutocomplete.destroy();
```

A **MentionProvider** can be shared by the editor, comment panel, selection popover and standalone fields. Its search receives an abort signal for each query. The picker preserves provider ranking and applies the result limit. Optional synchronous resolve(handle) supplies metadata for saved mentions without starting a search. When the query changes or closes, pending results become ineligible for selection even if the host ignores cancellation.

- **Commands (`editor.extensions.get(mentions).commands`):** `setItems`, `insertMention`, `close`, `setEnabled`.
- **State (`editor.extensions.get(mentions).state`):** `isOpen`, `isEnabled`, `getActiveState`, `getMentionsInDoc`.
- **Custom rendering & Shadow DOM:** Pass `renderMenu` for custom picker UI, `portalRoot` for Shadow DOM hosts, and `trigger` to customize the trigger character (default `"@"`). Works in both root `markora` and `markora/minimal`.

> **Composing the full review stack:** `createCollabExtension`, `createCommentsExtension`, `createSuggestionsExtension`, `createMentionsExtension`, and `slashCommands` are all independent and opt-in — combine any subset in `extensions: [...]` (or omit all of them for a lightweight local/offline editor).

## Opaque source editing

Opaque atoms are read-only unless the host supplies `onEditOpaqueMarkdown`. Use the hook to open a host-owned source editor:

```ts
const editor = createEditor({
  element: hostElement,
  markdown: initialMarkdown,
  ariaLabel: "Document body",
  onEditOpaqueMarkdown({ kind, source, update }) {
    openHostSourceEditor({
      label: kind,
      source,
      onSave(nextSource) {
        if (!update(nextSource)) {
          showSourceConflict();
        }
      },
    });
  },
});
```

`update(nextSource)` returns `false` if the atom was removed, replaced, or changed while the source editor was open. A successful update is undoable, preserves the atom's existing kind, and does not validate or reclassify the new source. See the compatibility contract for the exact preservation boundary and recognized shapes.

## Optional default UI

The following example is for **workspace builds only**. The repository's `markora-ui` package is not published under that name; the npm package with that name is unrelated. Do not install it as Markora's UI integration. A separately named UI release is required for registry consumers.

`markora` is headless by default. Add `markora-ui` when you want the repo's built-in link, image, and code-fence metadata editors plus the table-creation/dimension dialog and table toolbar overlays. `editor.ui.createTable()` opens the creation dialog. The toolbar exposes before/after insertion, row/column movement and deletion, automatic/left/center/right alignment, exact logical resizing, and table deletion; Alt+F10 or `editor.ui.editTable()` moves focus into it from an active table. Hosts can use the same command surface without this package, including `insertTable()` and `resizeTable()`.

```ts
import { createEditor } from "markora";
import { createDefaultUi } from "markora-ui";
import "markora/styles.css";
import "markora-ui/styles.css";

const editor = createEditor({
  element: hostElement,
  markdown: initialMarkdown,
  ariaLabel: "Document body",
  ui: createDefaultUi(),
  onChange(nextMarkdown, { origin }) {
    saveDraft(nextMarkdown, { origin });
  },
});
```

Rapid document changes coalesce through idle scheduling, so full Markdown serialization does not run in the synchronous input path.

## Clipboard semantics

The outer editor chooses one inbound representation in this order:

1. A transfer containing any file is wholly owned by `resources.assets`; accompanying HTML, Markdown, and plain text are never inserted.
2. Explicit plain paste, including Ctrl/Cmd-Shift-V, uses `text/plain` literally. URL- and email-shaped text receives a minimal canonical backslash escape so reset cannot silently promote it into an autolink.
3. Otherwise `text/html` wins. This retains internal ProseMirror slice context and HTML-only semantics such as table row-header scope.
4. Without HTML, `text/markdown` is parsed with this editor's finalized codec and extension syntax.
5. Otherwise `text/plain` remains literal.

Supported HTML is schema-parsed in a detached document, passed through ordered extension transforms, and clamped by the final built-in link/image URL sanitizer. Common `<pre><code class="language-ts">` and `lang-ts` language metadata is retained, as are leading task-list checkbox inputs. Unsupported elements and attributes do not become live host DOM. Raw HTML recognized inside explicit Markdown follows the documented inert opaque-source policy; exported Markdown remains untrusted input to downstream renderers.

For host-owned paste buttons or menus, pass an already-read string to the typed commands:

```ts
if (editor.state.can.pasteMarkdown()) {
  editor.commands.pasteMarkdown(markdownText);
}

editor.commands.pastePlainText(literalText);
```

Markora does not request Clipboard API permission. The embedding host owns asynchronous clipboard reads, user activation, denial UI, and fallbacks. A successful command replaces the retained ProseMirror selection, focuses the editor, has origin `"command"`, and contributes one undo step. Empty input, read-only mode, and active composition return `false`; non-string programmer input throws `TypeError`.

For a non-empty outer selection, copy and cut synchronously attempt these event representations:

- `text/html`: semantic schema HTML with internal `data-pm-slice` context; task items contain disabled portable checkbox inputs, not editor buttons or generated IDs;
- `text/markdown`: canonical Markdown from the same compiled codec, including extension serializers;
- `text/plain`: human-readable text with list/task markers, hard line breaks, tab-separated table cells, and exact code text.

`transformCopied` runs before all three representations are derived. Inbound extension clipboard transforms are not reused on outbound data. Failure to write the optional Markdown MIME leaves HTML/plain copy working. Copy is read-only safe and does not change history or selection. Cut writes first and then performs one `"user"` transaction with `uiEvent: "cut"`; in read-only mode it writes without deleting.

A rectangular table-cell selection has an explicit matrix contract. `text/plain` is TSV, with cells containing tabs, line breaks, or quotes encoded using CSV-style double-quote escaping. `text/markdown` is a complete standalone GFM table; when a body-only rectangle is copied, its first selected row necessarily becomes the header of that clipboard table. HTML remains a semantic table slice. Cut clears the selected cells without removing their rows or columns. A pasted table or TSV matrix is clipped to a smaller selected rectangle or repeated across a larger one, and the resulting edit is one undo step. TSV table-text parsing is bounded to 1 MiB and 100 rows by 100 columns; a caret table-matrix paste is refused when it would exceed the 100-row or 100-column table bound.

Active CodeMirror and passive code shells remain literal code surfaces: plain text wins unless a configured nested HTML transform explicitly changes the rich representation; otherwise Markdown is preferred to HTML-derived text when plain text is absent. Their native source selection copies plain code so CodeMirror's linewise copy/cut behavior remains intact. Selecting a complete code block through the outer ProseMirror surface produces fenced `text/markdown`. Nested code always rejects files.

A native drag that spans a live CodeMirror DOM owner and the surrounding ProseMirror DOM is not a portable destructive selection: Firefox and WebKit expose mutually inconsistent DOM, CodeMirror, and document-model endpoints, including in Shadow DOM. Markora therefore owns such a cut as plain-text copy and suppresses deletion rather than risk DOM/model divergence. The browser-projected copied substring can vary on that boundary. For exact or destructive behavior, select within the active code editor, within the outer editor, or select the complete code block through the outer surface.

## Resources, links, images, and asset uploads

`CreateEditorOptions.resources` is a creation-only, per-editor policy boundary. It lets the embedding host decide which URLs may be stored in Markdown, how stored URLs resolve at use time, how modifier-click navigation works, how images are fetched, and whether pasted or dropped files may become Markdown. Storage, authentication, and upload transport remain host responsibilities.

### Stored URL policy

The same final sanitizer runs after Markdown parsing, rich paste (including extension clipboard and raw-plugin slice transforms), typing rules, built-in UI, public link/image commands, upload results, and runtime resolution. This prevents an earlier parser or paste transform from bypassing the configured policy.

| Setting | Link default | Image default |
| --- | --- | --- |
| `allowedProtocols` | `http:`, `https:`, `mailto:`, `tel:` | `http:`, `https:`, `data:` |
| `allowRelative` | `true` | `true` |
| `allowCredentials` | `false` | `false` |
| `allowedDataMimeTypes` | none | `image/avif`, `image/gif`, `image/jpeg`, `image/png`, `image/webp` |
| `maxDataUrlBytes` | 1,048,576 | 1,048,576 |
| `maxDataUrlCharacters` | 1,398,358 | 1,398,358 |
| Image privacy | — | `crossOrigin: null`, `referrerPolicy: "no-referrer"` |
| Link navigation | `target: null`, `rel: null` (defaults `rel` to `"noopener noreferrer"` when `target: "_blank"`) | — |

`data:` must appear in `allowedProtocols` and its exact MIME type must appear in `allowedDataMimeTypes`; URL-policy MIME entries do not accept wildcards. A data URL accepts a bare MIME type and at most one `;base64` marker, so charset and other metadata parameters are rejected. `maxDataUrlBytes` counts the decoded base64 or percent-decoded UTF-8 payload, while `maxDataUrlCharacters` bounds work before decoding. Both are positive, independent, inclusive limits; a host that permits larger data must review and raise both.

Protocol-relative URLs, backslashes, embedded whitespace or ASCII controls, malformed schemes, and disallowed protocols are rejected; surrounding whitespace is trimmed. `javascript:` and `vbscript:` cannot be enabled. URL userinfo requires the explicit `allowCredentials: true` opt-in; that flag does not control browser cookies or fetch credentials, which remain the host's responsibility through image presentation and loading policy. Other custom schemes are supported when named explicitly. Rejected imported links keep their label as unlinked text, while rejected images are removed; accepted absolute URLs may be canonicalized by the browser URL parser.

The public default constants are `DEFAULT_LINK_PROTOCOLS`, `DEFAULT_IMAGE_PROTOCOLS`, `DEFAULT_IMAGE_DATA_MIME_TYPES`, `DEFAULT_MAX_DATA_URL_BYTES`, and `DEFAULT_MAX_DATA_URL_CHARACTERS`.

This is the supported entry-path contract, not a sandbox around raw ProseMirror. `editor.view` and trusted extension plugins can construct arbitrary transactions outside the typed link/image APIs. Runtime open/load checks still deny an unsafe built-in destination, but hosts and extension authors must not use raw transactions to persist unvalidated URL attrs.

### Resolve, open, and load hooks

Stored Markdown remains stable when the host needs tenant-aware, signed, or authenticated display URLs:

```ts
const editor = createEditor({
  element: hostElement,
  markdown: "[Guide](docs/guide)\n\n![Diagram](asset:diagram-42)",
  resources: {
    links: {
      allowedProtocols: ["https:", "docs:"],
    },
    images: {
      allowedProtocols: ["https:", "asset:"],
      allowRelative: false,
      crossOrigin: "anonymous",
      referrerPolicy: "same-origin",
    },
    resolveUrl({ kind, purpose, url }) {
      return resolveStoredResource({ kind, purpose, storedUrl: url });
    },
    openUrl({ event, kind, storedUrl, url }) {
      openHostResource({ event, kind, storedUrl, resolvedUrl: url });
    },
    async loadImage({ signal, storedUrl, url }) {
      const response = await fetch(url, { signal, credentials: "include" });
      if (!response.ok) return null;
      return {
        src: await response.blob(),
        cleanup: () => releaseImageLease(storedUrl),
      };
    },
  },
});
```

`resolveUrl({ kind, purpose, url })` is synchronous. It receives the sanitized stored URL and a purpose of `"load"` or `"open"`, and returns a candidate runtime URL or `null` to deny the action. The returned string is sanitized again against the same kind-specific policy and is never written back to Markdown.

Every link renders with the URL it opens: its anchor's `href` is the stored URL resolved with purpose `"open"`, plus any host-configured `resources.links.target` and `resources.links.rel` attributes for navigable document URLs (omitted for fragment-only `#...`, `mailto:`, and `tel:` links), so the browser's own link behavior (a click while read only, middle-click, "Open in new tab", the status bar) goes where modifier-click opening goes. Setting `resources.links.target: "_blank"` automatically sets `rel="noopener noreferrer"` unless `rel` is explicitly overridden (or `null`). A denied link renders as an anchor without `href`, `target`, or `rel`, and without link styling; Markdown, the clipboard and the document keep the stored URL. `editor.refreshResources()` re-resolves rendered links as it reloads images.

Ctrl/Cmd-click on a link or image resolves it with purpose `"open"`. `openUrl` then runs synchronously with the original `MouseEvent`, resource kind, stored URL, and resolved URL, preserving the browser user-activation window. Without the hook, Markora uses `window.open(url, "_blank", "noopener,noreferrer")`. A denied or rejected URL is still consumed and is not passed to browser navigation.

`onClick({ editable, event, kind, label, loadState, storedUrl, title, url })` lets a host intercept primary clicks on images and links in both editable and read-only modes before Markora's default behavior runs (for example, opening an in-app image lightbox or attachment preview modal). Return `true` (or call `event.preventDefault()`) to consume the click and suppress default selection, overlay editing, or `openUrl`; return `false` or `undefined` to fall through. Like `openUrl`, `onClick` only runs for URLs allowed by policy and `resolveUrl`.

Every image resolves with purpose `"load"`. `loadImage` may return a result, `null`, or a promise of either. `null` is an intentional denial. A result supplies `src: string | Blob` and may override `crossOrigin` and `referrerPolicy` or provide `cleanup()`. String results are policy-checked again. Blob results use a Markora-owned object URL, which Markora revokes automatically. The request's `AbortSignal` aborts when the source becomes stale or the NodeView is destroyed; stale async results are ignored. Host cleanup and object-URL revocation each run once when the accepted result is replaced or destroyed, and a stale result's cleanup still runs once.

During the active lifecycle, thrown/rejected resolver, opener, loader, and cleanup failures produce a recoverable `error` event with code `"resource-callback-failed"` and `context.phase` equal to `"resolve"`, `"open"`, `"load"`, or `"cleanup"`. A cleanup failure encountered inside `destroy()` instead joins the teardown error/aggregate while later cleanup still runs. Intentional `null` denial is not an error. Without an error subscriber, active callback failures reach the editor window's global error reporting path.

### File upload contract

File-bearing paste, dragover, and drop are consumed so the browser cannot navigate or insert a local file. They start uploads only when `resources.assets` is present:

```ts
const editor = createEditor({
  element: hostElement,
  resources: {
    assets: {
      allowedMimeTypes: ["image/*", "application/pdf"],
      maxFileBytes: 20 * 1024 * 1024,
      maxFiles: 5,
      async upload({ file, id, reportProgress, signal, source }) {
        const storedUrl = await uploadAsset(file, {
          id,
          onProgress: reportProgress,
          signal,
          source,
        });

        return file.type.startsWith("image/")
          ? { kind: "image", url: storedUrl, alt: file.name }
          : { kind: "link", url: storedUrl, label: file.name };
      },
    },
  },
});

const stopAssets = editor.subscribe("asset", ({ reason, upload }) => {
  updateAccessibleUploadUi(reason, upload);
});
```

The default upload limits are the five raster image MIME types above, 10,485,760 bytes per file, and 10 files per transfer. `allowedMimeTypes` accepts exact values plus subtype and global wildcards such as `image/*` and `*/*`; an empty `File.type` is rejected. `maxFileBytes` and `maxFiles` are positive integers, `maxFiles` cannot exceed 100, and a batch exceeding the count is rejected as a whole before individual MIME/size checks. `DEFAULT_ASSET_MIME_TYPES`, `DEFAULT_MAX_ASSET_FILE_BYTES`, and `DEFAULT_MAX_ASSET_FILES` expose these defaults.

The frozen upload request contains the `File`, stable upload `id`, transfer `source` (`"paste"` or `"drop"`), a per-attempt `AbortSignal`, and `reportProgress(number)`. Progress must be finite and inclusive from 0 through 1. Reporting progress emits an asset event but does not dispatch a ProseMirror transaction or serialize Markdown. The upload may complete synchronously or asynchronously and returns either an image result (`url`, optional `alt`/`title`) or a link result (`url`, optional `label`/`title`). URLs pass through the corresponding stored policy; omitted image alt text and link labels default to the file name, with `"Uploaded file"` used when a link has neither a label nor a non-empty file name.

Subscribe to `"asset"` for reasons `"started"`, `"progress"`, `"failed"`, `"retried"`, `"completed"`, `"cancelled"`, and `"rejected"`. Each event contains an immutable file/upload snapshot and a status of `"uploading"`, `"failed"`, `"completed"`, `"cancelled"`, or `"rejected"`. Failure codes distinguish `file-too-large`, `insertion-blocked`, `invalid-result`, `too-many-files`, `unsupported-file-type`, and `upload-failed`.

`editor.assets.getUploads()` returns current uploading and failed snapshots. `cancel(id)` aborts and removes a retained upload; `retry(id)` gives a failed upload a new signal while retaining its ID and mapped insertion anchor. Both return `false` when the requested transition is unavailable and throw on non-string IDs. These methods and `getUploads()` follow the normal destroyed-editor contract.

A multi-file transfer waits until every remaining member succeeds, then inserts all results in original transfer order through one `"user"` transaction and one undo step. Async completion does not steal focus. The insertion anchor maps through intervening editor and reconciliation transactions. If one member fails, successful members remain pending; retry the failure, or cancel it to allow the remaining ready members to commit together. Invalid results and anchors that no longer accept the returned nodes fail without partially inserting the batch.

Starting a transfer while read-only or during composition produces rejected snapshots and never calls the uploader. If completion is blocked because the editor became read-only or composing, uploads remain failed and can be retried after it becomes editable and non-composing; other insertion-blocked errors can require cancellation or host recovery. `resetMarkdown()` aborts retained uploads and emits `"cancelled"`; `reconcileMarkdown()` preserves and maps them; `destroy()` aborts them silently before subscriptions are cleared. The outer ProseMirror surface owns this upload flow. Nested CodeMirror blocks always reject files and remain plain-text clipboard surfaces, even when assets are configured.

Core is headless: it exposes no upload toast, live region, progress bar, retry button, or confirmation UI. A conforming host must announce meaningful failures/completion, expose labelled cancel/retry controls, avoid noisy announcements for every progress tick, and keep status available without relying on color alone. The host also owns authentication prompts, privacy consent, offline policy, and upload persistence.

## Extensions and the minimal entry

The root entry includes tables, tasks, strike-through, opaque source, CodeMirror
fences, and the optional UI integration. Add public extensions with the
`extensions` option; definitions are validated and compiled before the host
element is claimed. Presets select a named extension set; they do not replace
the root runtime.

### Official optional extensions

Install only the syntax required by the embedding product. None of these packages is included in the root or minimal graph by default, and each package stylesheet is an explicit import.

| Package | Semantic surface | Compatible entry | External runtime |
| --- | --- | --- | --- |
| [`markora-extension-components`](https://github.com/KevinWang15/markora/tree/main/packages/extension-components) | Registered, typed custom block components with editable properties | Root and minimal | Host-owned DOM; no framework or chart engine |
| [`markora-extension-frontmatter`](https://github.com/KevinWang15/markora/tree/main/packages/extension-frontmatter) | Exact-source YAML-like document-head blocks | Root and minimal | No YAML parser |
| [`markora-extension-footnotes`](https://github.com/KevinWang15/markora/tree/main/packages/extension-footnotes) | References, definitions, diagnostics, and navigation | Root and minimal | None |
| [`markora-extension-math`](https://github.com/KevinWang15/markora/tree/main/packages/extension-math) | Inline and block math | Root and minimal | Optional host renderer; no TeX engine |
| [`markora-extension-alerts`](https://github.com/KevinWang15/markora/tree/main/packages/extension-alerts) | Compatibility alias for `markora/alerts` (already built into root `markora` by default) | Root and minimal | None |
| [`markora-extension-toc`](https://github.com/KevinWang15/markora/tree/main/packages/extension-toc) | Generated heading outline backed by `[TOC]` | Root and minimal | None |
| [`markora-extension-html`](https://github.com/KevinWang15/markora/tree/main/packages/extension-html) | Exact-source CommonMark HTML and bounded block previews | Root | No HTML parser; previews require a host renderer and sanitizer |
| [`markora-extension-diagrams`](https://github.com/KevinWang15/markora/tree/main/packages/extension-diagrams) | Mermaid, GeoJSON, TopoJSON, and STL fences | Root and minimal | Optional host renderers; no diagram engine |

The HTML extension requires the root codec's exact HTML tokenizer anchors, so `markora/minimal` rejects it during dependency resolution. Every other official package in the table supports both entries. Math, HTML, and diagrams stay fully usable in accessible source mode when no renderer callback is supplied.

Persist `editor.extensions.manifest` beside Markdown that depends on optional syntax, then restore compatible definitions before parsing that document again. The manifest records compatibility identity and ordering; host callbacks, messages, parsers, sanitizers, and renderer engines remain runtime configuration and are not serialized.

Extension packages should define their schema, Markdown codec, commands, state,
plugins, NodeViews, clipboard behavior, and headless UI actions through
`markora/extension-api`. That entry also re-exports the supported Markdown-it
and ProseMirror constructors so packages do not accidentally install duplicate
runtime identities. Published extensions should peer-depend on a compatible
`markora` version.

For non-editable block or inline nodes, `createAtomView()` from
`markora/extension-api` provides a shared accessible frame, controls, selection
ring, event ownership, and lifecycle cleanup. Supply only the rendering and
actions specific to your node. This additive helper requires extension API
`^1.5.0`; editable containers should continue to implement their own NodeViews.
See the [atom view contract](https://github.com/KevinWang15/markora/blob/main/docs/extension-system-rfc.md#shared-atom-node-views).

Extension contexts receive a frozen public codec facade containing only the
final schema plus `parse()` and `serialize()`. State queries are observational:
attempting to dispatch directly or through `runCommand()` while a query is
running throws an attributed extension error. Keeping captured extension
storage unchanged inside a query remains the extension author's responsibility.

Clipboard contributions can target the outer ProseMirror editor,
`nested-code` CodeMirror editors, or `both`. Nested code is a plain-text
surface: consumed paste/drop handlers run before ordered HTML-to-text and text
transforms, while read-only and file policy always run first. The configured
asset hook owns files in the outer editor; nested code always rejects them. It has
no ProseMirror `Slice` stage, so a `slice` transform cannot target only
`nested-code`; with `surface: "both"`, that slice transform runs outer-only.

```ts
import { createEditor } from "markora/minimal";
import { defineMarkdownEditorExtension } from "markora/extension-api";
import "markora/minimal.css";

const extension = defineMarkdownEditorExtension({
  name: "@acme/counter",
  version: "1.0.0",
  compatibility: { markora: "^0.1.0", extensionApi: "^1.0.0" },
  createStorage: () => ({ count: 0 }),
  createRuntime: ({ storage }) => ({
    commands: {
      increment: () => {
        storage.count += 1;
        return true;
      },
    },
    state: { count: () => storage.count },
  }),
});

const editor = createEditor({
  element: hostElement,
  extensions: [extension],
  markdown: "Small by default",
});

editor.extensions.get(extension).commands.increment();
console.log(editor.extensions.manifest);
```

`markora/minimal` is a separate static bundle graph. It keeps the CommonMark
document foundation, basic editing, lifecycle policy, events, history, links,
images, and the extension kernel, while omitting tables, tasks, strike-through,
opaque source, CodeMirror, and the default UI. Fenced code remains editable as a
plain ProseMirror code block. Full-runtime options such as `ui`,
`codeBlockLanguages`, and `onEditOpaqueMarkdown` have no built-in surface in
this entry. Passing `createMinimalMarkdownEditorPreset()` to the root entry
selects that preset's extension set while retaining root runtime behavior; import
`markora/minimal` for the smaller runtime and static bundle-isolation guarantee.
Pair that entry with `markora/minimal.css` to omit full-runtime table, task, opaque-source,
and CodeMirror selectors as well;
`markora/styles.css` remains the full stylesheet.

Extension sets are creation-only. Persist `editor.extensions.manifest` beside
Markdown that depends on non-default syntax, and destroy/recreate the editor to
change definitions or configuration. The complete versioning, ordering,
ownership, lifecycle, security, and persistence contract is documented in the
repository's extension-system RFC.

## Localization

Core-rendered text and accessible names are creation-time configuration through
`createEditor({ messages })`. This includes task fallback names, passive and
active code-block labels, image loading/policy/failure status, preserved-source
labels and actions, and the unnamed uploaded-file fallback.

```ts
import {
  createEditor,
  type MarkdownEditorMessageOverrides,
} from "markora";

const messages = {
  codeBlockPlainTextLabel: "texte brut",
  imageEmptyAltTextLabel: "Image sans texte alternatif",
  imageLoading: "Chargement de l’image",
  taskFallbackLabel: "Tâche",
  opaqueKindLabels: {
    frontmatter: "Métadonnées",
  },
  opaqueSourceLabel: ({ kindLabel }) => `Source Markdown : ${kindLabel}`,
} satisfies MarkdownEditorMessageOverrides;

const editor = createEditor({
  element: document.querySelector<HTMLElement>("#editor")!,
  markdown: "- [ ] À faire",
  messages,
});
```

The empty-alt label is exposed only for the image object inside the editable
authoring surface; stored Markdown and the image element's native `alt=""`
remain unchanged. `MarkdownEditorMessages` describes a complete locale,
`MarkdownEditorMessageOverrides` accepts a partial locale with English
fallback, and `defaultMarkdownEditorMessages` exposes the frozen English
defaults. Overrides and nested opaque-kind labels are validated, copied, and
frozen during creation; formatter results must be nonblank. Recreate the editor
to switch locale. Set `lang` and `dir` on the editor's DOM ancestry, and pass a
separate `createDefaultUi({ messages })` locale when using `markora-ui`.
User-authored Markdown, URLs, image metadata, code-fence info, and structured
developer diagnostics are not translated by this surface.

## Theme contract

Every color, type, spacing, radius, focus, motion, and overlay-layer value in
`markora/styles.css`, `markora/minimal.css`, and `markora-ui/styles.css` is
exposed through a documented `--mdw-*` custom property with its previous value
as the fallback. An integration that sets no tokens keeps the compatibility
appearance.

Import `markora/themes.css` for Light, Dark, System, High contrast, GitHub,
Newsprint, Sepia, and Night. The document presets include typography, readable
column widths, and heading/code styles as well as colors. Scope one with `data-mdw-theme="light"`,
`"dark"`, `"auto"`, `"contrast"`, `"github"`, `"newsprint"`, `"sepia"`, or `"night"` (or the equivalent
`.mdw-theme-*` class). Reduced motion and forced colors are honored
automatically; `.mdw-motion-reduce` and `data-mdw-motion="reduce"` provide an
explicit reduced-motion scope.

The optional `markora/themes` entry exports `builtInThemes`, `defineTheme`, and
`createThemeController` for immutable custom definitions, isolated live switching,
subscriptions, and opt-in persistence. It does not recreate editors when switching.

Default UI mirrors the active editor's effective `--mdw-*` tokens, theme and
motion scope, color scheme, language, and direction onto body-portaled
overlays. A local `portalRoot` remains useful for host stacking, landmark, and
Shadow DOM ownership. See
the repository's [theme and visual-ownership contract](https://github.com/KevinWang15/markora/blob/main/docs/theme-contract.md)
for the full token table, Shadow DOM guidance, reference behavior, and the
core/default-UI/host responsibility boundary.

## Integration notes

A typical integration has four parts:

- import `createEditor` from `markora`
- import `markora/styles.css`
- optionally pass `ui: createDefaultUi()` from `markora-ui`
- destroy the editor instance when the host view unmounts

Host-facing behavior to keep in mind:

- `ariaLabel` or `ariaLabelledBy` gives the inner editor a host-specific accessible name
- task items expose a stable native button with checkbox semantics, a task-text accessible name, separate checked state, exact-once Space/Enter activation, and native disabled behavior in read-only mode
- `editor.focus()` targets the outer ProseMirror surface; `editor.blur()` blurs whichever owned ProseMirror or CodeMirror surface is active, and lazy activation or boundary-exit work does not reclaim focus after that blur or after a host control takes it
- `editor.commands.reconcileMarkdown(markdown)` applies an authoritative host snapshot while mapping selection/history and preserving plugin state
- `editor.commands.resetMarkdown(markdown)` explicitly rebuilds editor state
- `editor.commands.pasteMarkdown(text)` and `pastePlainText(text)` give host-owned clipboard UI an explicit parsing choice without reaching through `editor.view`
- `editor.subscribe("state", ...)` refreshes host controls for every accepted state transition, including stored-mark-only changes; `update` remains the document-change-only signal and `onTransaction` the ProseMirror-aware transaction hook
- `resources` configures stored and runtime URL policy, image loading/privacy, link opening, and optional paste/drop upload; `editor.assets` controls retained upload attempts
- `editor.subscribe("asset", ...)` drives host-owned progress, cancellation, retry, failure, and completion UI without polling Markdown
- `onEditOpaqueMarkdown` lets a host provide explicit source editing for otherwise read-only opaque atoms
- `onChange` uses coalesced idle delivery
- `editor.getMarkdown()` is a lazy synchronous save/export snapshot, and `editor.flushChange()` forces pending `onChange` work to run immediately
- the package ships editor base styles, while surrounding layout and product UI remain the host app's responsibility

## Markdown snapshots and change delivery

`editor.getMarkdown()` is the explicit synchronous snapshot boundary. It serializes the latest document on demand, then reuses that string until the document changes. Calling it from a synchronous `update` listener is supported, but deliberately puts full-document serialization back into the typing path; use the event itself for dirty flags, toolbar state, indexing queues, and other work that does not need Markdown yet.

`onChange(markdown, context)` is the convenience path for normalized output. It waits for a 300 ms trailing quiet period, coalesces every intervening change, and serializes the latest pending document outside the synchronous state-update path. A five-second deadline measured from the first pending change prevents indefinite starvation during continuous input.

Pending delivery always keeps the latest document and change origin. A changed authoritative reconciliation or reset cancels stale local output; a semantic reconciliation no-op preserves it. Changing `onChange` through `updateOptions()` first flushes pending output through the old listener.

Form submission, an explicit Save action, export, and other boundaries that must observe current data can flush synchronously:

```ts
form.addEventListener("submit", () => {
  editor.flushChange();
  markdownField.value = editor.getMarkdown();
});
```

`flushChange()` delivers a pending callback at most once; `getMarkdown()` returns the latest snapshot whether or not an `onChange` callback is configured. `destroy()` performs the same final flush and caches the latest Markdown before releasing editor resources, so `getMarkdown()` remains available after teardown.

## Commands and state

The headless command surface operates on the current model selection; a host does not need to inspect or mutate ProseMirror state directly.

| Area | Commands | Activity checks |
| --- | --- | --- |
| Host Markdown | `reconcileMarkdown`, `resetMarkdown` | — |
| Clipboard | `pasteMarkdown`, `pastePlainText` | `pasteMarkdown`, `pastePlainText` |
| Inline and media | `toggleMark`, `setLink`, `removeLink`, `insertImage`, `removeImage` | `mark`, generic `node` |
| Text and blocks | `setParagraph`, `setHeading`, `toggleBlockquote`, `insertHardBreak`, `insertHorizontalRule`, `setCodeBlock` | `paragraph`, `heading`, `blockquote`, `hardBreak`, `horizontalRule`, `codeBlock`, generic `node` |
| Lists and tasks | `toggleBulletList`, `toggleOrderedList`, `sinkListItem`, `liftListItem`, `toggleTaskList`, `setTaskChecked` | `bulletList`, `orderedList`, `taskList`, `taskChecked`, generic `node` |
| Tables | `insertTable`, `addTableRow`, `addTableColumn`, `resizeTable`, `moveTableRow`, `moveTableColumn`, `deleteTableRow`, `deleteTableColumn`, `setTableColumnAlignment`, `deleteTable` | `table`, `tableCellSelection`, `tableColumnAlignment`, generic `node` |
| History | `undo`, `redo` | — |

Every interactive Boolean command has a same-named `editor.state.can.*` check. Link and image capability checks take no payload because they test only whether the current selection can accept the operation. `editor.state.isActive.*` is observational: use the specialized checks in the table, `isActive.mark(mark)` for `"strong"`, `"em"`, `"code"`, `"strike"`, or `"link"`, and `isActive.node(node)` for a generic node query.

Here is a compact host-toolbar pattern:

```ts
const quoteButton = document.querySelector<HTMLButtonElement>("#quote");
const undoButton = document.querySelector<HTMLButtonElement>("#undo");

if (!quoteButton || !undoButton) {
  throw new Error("Toolbar buttons not found.");
}

function renderToolbar() {
  quoteButton.setAttribute("aria-pressed", String(editor.state.isActive.blockquote()));
  quoteButton.disabled = !editor.state.can.toggleBlockquote();
  undoButton.disabled = !editor.state.can.undo();
}

quoteButton.addEventListener("click", () => editor.commands.toggleBlockquote());
undoButton.addEventListener("click", () => editor.commands.undo());

const stopToolbar = editor.subscribe("state", renderToolbar);
renderToolbar();
```

The command contract is designed for toolbar and keyboard integrations:

- `state.can.*` performs a pure dry run. It does not dispatch, focus, add history, or emit an event. It returns `false` in read-only mode, while an IME composition is active, when a feature is absent, when the selection is inapplicable, or when the operation would be a no-op.
- `state.isActive.*` remains available and accurate in read-only mode and during composition.
- A successful interactive command focuses the outer editor. A successful built-in interactive document-changing command other than undo/redo is one transaction with origin `"command"` and contributes one undoable history step. A successful stored-mark-only command emits `state` with `docChanged: false` and does not emit `update`.
- A command that returns `false` does not focus the editor, mutate history, or emit state/update/change activity. Invalid programmer arguments still throw instead of returning `false`: heading levels are integers from 1 through 6; table dimensions are integers from 1 through 100; table insertion sides are `"before"` or `"after"`; row directions are `"up"` or `"down"`; column directions are `"left"` or `"right"`; task values are Boolean; alignments are `"left"`, `"center"`, `"right"`, or `null`; and a code-block language is a string or `null`, trimmed on input, with a normalized limit of 128 characters and no NUL or line-break character. Backticks are legal in the complete fence info string; serialization uses a safe tilde fence for them.

The root entry supports tasks and tables. Ragged pipe-table source is expanded to its widest authored row on import, with blank cells added instead of discarding extra body cells; expansion is bounded at 65,536 synthesized cells. Task items may contain supported additional blocks and nested bullet or task lists. New tasks are unchecked; `sinkListItem()` and `liftListItem()` preserve checked state while an item remains in a list, and `setTaskChecked(checked)` applies only to task items and returns `false` when the item is already in the requested state.

`insertTable()` defaults to three columns and two total rows, including the header row. Its `rows` and `columns` options accept integers from 1 through 100; a one-row table contains only its header. `addTableRow(side)` and `addTableColumn(side)` default to `"after"`; for a rectangular cell selection they insert before its first row/column or after its last. Deleting, moving, or aligning applies to the selected contiguous rows or columns. Body rows can move without crossing the pinned header row, and columns carry their alignment with them.

`resizeTable({ rows, columns, discardContent })` changes logical row and column counts, not CSS or persisted pixel widths. Supply at least one target dimension. Growth adds empty cells while preserving existing alignments. Shrinking returns `false` if it would remove non-empty cells unless `discardContent: true` explicitly authorizes that data loss. A semantic no-op also returns `false`. Column alignment is `"left"`, `"center"`, `"right"`, or `null`, where `null` restores automatic/default alignment.

Cell rectangles can be selected by pointer drag, Shift-click from a table caret or existing cell selection, or Shift+Arrow at a cell boundary. Plain Arrow, Escape, Enter, or F2 collapses a cell rectangle back to a caret; Backspace/Delete clears its contents. Tab and Shift-Tab traverse cells in row-major order regardless of empty, multiline, or nested block content. Tab from the last cell appends a row unless the table is already at the 100-row limit, in which case navigation moves after the table. Vertical arrows stay within multiline/nested content until the caret reaches the first or last visual line, then move to the same column in the adjacent row; a shorter ragged row uses its last available cell. Crossing the first or last row reaches the managed boundary before or after the table.

Valid GFM output requires a rectangular table, column headers in the first row, unmerged cells, and one paragraph of supported inline content per cell. `editor.state.tableIssues()` scans every live table and returns frozen diagnostics for `"ragged-row"`, `"missing-column-header"`, `"merged-cell"`, `"multi-block-cell"`, and `"row-header-scope"`. Each issue includes the table document position and zero-based row and nullable column coordinates. The query is observational: it does not repair or reject a document, and it is not a general Markdown preflight validator. Call it before persistence when HTML paste, extensions, or advanced `editor.view` transactions may have introduced structures that GFM cannot encode.

`markora/minimal` and the root entry with `createMinimalMarkdownEditorPreset()` expose the same typed methods, so shared host toolbar code does not need a different interface. Because tasks and tables are absent from that schema, their commands and matching `can`/`isActive` checks consistently return `false`, while `tableIssues()` returns an empty frozen list. The minimal preset still supports paragraphs, headings, blockquotes, ordinary bullet and ordered lists (including indent/lift), hard breaks, horizontal rules, and plain code blocks.

Root and minimal share ordinary-list keyboard editing: Enter continues the
current item, Enter on the resulting empty item exits the list, Tab indents an
item when a preceding sibling makes that possible, and Shift-Tab outdents it.
Each edit participates in normal history. Tab remains native when the selection
is outside a list; in root tables it retains the table-navigation behavior
described above, and a focused task checkbox retains native sequential focus.

Plain Backspace at the first caret of a list item's first block lifts exactly
that item: a nested item outdents one level, a top-level item becomes a
paragraph, and a middle item splits the surrounding list without turning its
text into an indented continuation paragraph. A second Backspace from the
lifted paragraph merges its text into the preceding list's final item. Each
press is a separate undo event. Later blocks inside one item keep ordinary
block-joining behavior, while read-only state and active composition cannot
trigger the item-level transform.

Plain Delete at the final caret of a list item's textblock performs the
matching forward edit. A following sibling item or paragraph joins into the
current item without becoming an indented continuation. An immediate shallow
nested list joins its first item and hoists any remaining siblings; a branching
nested list first hoists its immediate items one level while preserving their
deeper descendants. Deleting again performs the next join, with each press kept
as a separate undo event. Higher-level siblings join into the current nested
item, marks and task state are retained, and later blocks inside the same item
continue to use ordinary block joining. Read-only state and active composition
cannot trigger these transforms.

Root and minimal also share inline-mark boundary exit. At the visible edge of
strong, emphasis, inline-code, link, or available strikethrough text, one plain
physical horizontal-arrow press clears every coincident mark without moving
the model caret; subsequent text is unmarked and mark/link state queries become
inactive. Modified arrows and active composition remain browser-owned.

They also share heading-marker editing at the start of a heading. Plain
Backspace removes one `#` level (with level one becoming a paragraph), while
typing `#` adds one level through level six. Each change is one ordinary undo
step; modified deletion, composition, selections, and read-only editors retain
their normal behavior.

Foundation Markdown typing rules are shared as well. Heading, blockquote,
bullet/ordered-list, fenced-code, image, link/autolink, strong, emphasis, and
inline-code syntax transforms in either entry; Enter also converts complete
horizontal-rule and fence markers. Rules are assembled from the live schema,
so minimal does not import or emulate root-only tasks or
strikethrough.

Immediately after one of those typing rules transforms source, plain Backspace
restores the literal Markdown markers while the caret remains at the transform.
This includes extension-provided input rules, standalone-image normalization,
and a fence whose compatibility-entry focus has already moved into CodeMirror.
Modified deletion, composition, read-only state, a moved caret, or any later
document edit cannot trigger the reversal.

At the first caret of a fenced code block, plain Backspace unwraps each source
line into its own paragraph in both entries; an empty fence becomes one empty
paragraph. The replacement is one ordinary undo step. Modified deletion,
active composition, selections, and read-only state cannot trigger recovery.
The root entry preserves its CodeMirror-to-ProseMirror focus transfer,
while minimal performs the same document transform in its plain code block.

Unmodified primary clicks resolve empty textblocks from their actual DOM target
instead of borrowing the nearest non-empty text coordinate. Loaded empty bullet
or ordered items—including nested and middle items—empty headings, and empty
blockquotes therefore receive the caret exactly where they are drawn. This
shares the same model-owned click completion used to keep revealed Markdown
markers from swallowing a click; insertion and undo remain ordinary editor
transactions in root and minimal.

Inline images also retain deterministic atomic editing in both entries. A click
or one inward horizontal arrow from either adjacent caret selects the image;
plain Backspace or Delete then removes exactly that image. Either deletion key
also removes a clicked horizontal rule, while typing over a selected image
replaces only the image. Each mutation is one ordinary undo step.

## Typing ergonomics and keymaps

`CreateEditorOptions.typing` is a copied, creation-time policy. `autoPairs` accepts `parentheses`, `square-brackets`, `braces`, `single-quotes`, `double-quotes`, `emphasis-asterisks`, `emphasis-underscores`, `strong-asterisks`, `strong-underscores`, `inline-code`, and `strikethrough`. It defaults to an empty list. `wrapSelection` defaults to `true`; set it to `false` to leave non-empty selections to the browser/editor's ordinary text-input behavior.

Only generated closers receive skip and empty-pair Backspace behavior. That provenance maps through ordinary edits and undo/redo but is retired after consumption, deletion, reset, or a divergent history branch. Quotes avoid apostrophe-like word interiors, Markdown delimiters use flanking checks, escaped openers remain literal, cross-block/node/table selections are not transformed, and every automated document change is one normal history transaction. All transformations and configurable keymaps reject active composition, including keyboard events marked `isComposing` or key code 229.

Markdown marker assistance is disabled in code marks and code blocks. The lazy CodeMirror runtime independently receives only configured bracket and quote pairs, preserving its initial-bundle boundary. `markora/minimal` supports the same policy for schema features it contains; for example, selecting `strikethrough` has no effect when the minimal schema omits the strike mark.

`CreateEditorOptions.shortcuts` is a copied, creation-time policy that maps stable action IDs to one key, an ordered key array, or `false`. The built-in IDs are:

- `@markora/core/bold`
- `@markora/core/italic`
- `@markora/core/inline-code`
- `@markora/core/strikethrough`
- `@markora/core/hard-break`
- `@markora/core/table-toolbar` (root entry)
- `@markora/core/undo`
- `@markora/core/redo`

Compatibility-entry defaults are bold `Mod-b`, italic `Mod-i`, inline code `Mod-e`, strikethrough `Mod-Shift-x`, table toolbar `Alt-F10`, undo `Mod-z`, and redo `Shift-Mod-z` plus `Mod-y`. Root and the independently bundled `markora/minimal` both bind hard break to `Shift-Enter`; minimal also contributes the bold, italic, inline-code, undo, and redo defaults, while its strikethrough action has no default binding and it has no table-toolbar contribution.

An extension keymap's ID is its qualified contribution ID, such as `@acme/editor/toggle-note`. Remapping occurs after extension resolution, retains contribution ordering and first-true chaining, and canonicalizes equivalent modifier spellings. Unknown IDs are retained so one host policy can be assembled before optional extensions are resolved. A remapped or disabled built-in consumes its former default key instead of allowing native contenteditable behavior to leak through. Configured undo/redo bindings also drive active CodeMirror blocks; other action shortcuts remain outer-editor keymaps.

## Reconciled updates and hard resets

Use reconciliation for ordinary controlled-component or server-driven updates:

```ts
const changed = editor.commands.reconcileMarkdown(nextMarkdown);
```

The incoming string is parsed before comparison. If its parsed document is semantically equal to the current document, `reconcileMarkdown()` returns `false`, dispatches no transaction, preserves any pending batched local output, and does not emit state/selection/update events. Otherwise it returns `true` and applies one non-history transaction. The current selection and history are mapped through the change, plugin state is preserved, and pending idle or animation-frame `onChange` output is cancelled so stale local Markdown cannot fire afterward. Disjoint local history remains usable; an entry overlapping replaced content can map to a no-op or be consumed. Reconciliation works while `editable` is `false` and is silent by default; pass `{ emitChange: true }` only when the host intentionally wants `onChange` to receive the authoritative value again.

Reconciliations are synchronous and ordered by invocation. Each call is a complete, authoritative document snapshot, so the last changed call wins when updates overlap. Markora does not merge snapshots, track revisions, or reject stale responses. Hosts with asynchronous reads or writes must gate stale revisions before calling `reconcileMarkdown()`.

`resetMarkdown(markdown, { emitChange? })` is intentionally stronger: it replaces EditorState, resets the selection to the new document default, clears undo/redo and plugin state, and cancels pending batched output. It bypasses `onTransaction` because state replacement does not create a ProseMirror transaction. A `state` event and any applicable selection/update events report origin `"reset"`, and `{ emitChange: true }` emits normalized Markdown with that origin. Use it for switching documents or deliberately discarding transient state.

## Change origins

Markora identifies dispatched and accepted activity with a `MarkdownEditorChangeOrigin`:

- `"user"` for DOM input and otherwise untagged raw transactions;
- `"command"` for built-in formatting, history, and media commands;
- `"external"` for `reconcileMarkdown()`;
- `"reset"` for state replacement through `resetMarkdown()`;
- `` `extension:${string}` `` for a transaction deliberately tagged by a host extension.

`onChange(markdown, context)` exposes the origin in its second argument. `onTransaction(transaction, view, context)` exposes it in its third argument and observes dispatch attempts after editor policy has run; inspect the resulting view state or typed events rather than treating the callback alone as proof of a document change. State, selection, and update subscription events have an `origin` field and describe accepted state changes. In idle and animation-frame modes, coalesced output reports the origin of the latest pending document change.

Advanced ProseMirror extensions can attach a namespaced origin before dispatch and read one later:

```ts
import {
  getMarkdownEditorTransactionOrigin,
  setMarkdownEditorTransactionOrigin,
} from "markora";

const transaction = setMarkdownEditorTransactionOrigin(
  editor.view.state.tr.insertText("generated"),
  "extension:autocomplete",
);

editor.view.dispatch(transaction);
console.log(getMarkdownEditorTransactionOrigin(transaction));
```

Only non-empty `"extension:name"` values are accepted by the public setter; built-in origins are assigned by Markora. Origins classify where activity entered the editor. They are not proof that a filtered transaction changed state, revision IDs, authorization checks, or a loop-prevention protocol. Controlled hosts should normally leave reconciliations silent rather than echoing every `onChange` back with `{ emitChange: true }`.

## Embed options

The creation options cover common embedded-editor states:

- `editable?: boolean` defaults to `true`.
- `placeholder?: string` supplies guidance while the document is empty.
- `autofocus?: boolean` defaults to `false`.
- `initialSelection?: "start" | "end" | "all" | { anchor: number; head?: number }` sets the initial model selection independently of focus.
- `attributes?: Readonly<Record<string, string>>` applies host attributes to the inner editor DOM.
- `ariaLabel?: string` and `ariaLabelledBy?: string` provide accessible naming. Prefer `ariaLabelledBy` when the host renders a visible label.
- `callouts?: boolean | AlertsExtensionOptions` enables or configures native GitHub-style callout blocks (default: `true` on the root entry; pass `false` to disable).
- `slashCommands?: boolean | SlashCommandsOptions` enables and configures the built-in extensible `/` command menu (default: disabled; pass `true` or an options object to opt in).
- `history?: boolean` defaults to `true`; set `false` to disable Markora's built-in ProseMirror history plugin when supplying external history (extensions with a `history` contribution such as `markora/collab` override built-in history automatically).
- `resources?: MarkdownEditorResourceOptions` sets the immutable per-editor URL, image, navigation, and upload policy described above.
- `virtualization?: boolean | MarkdownEditorVirtualizationOptions` enables opt-in top-level block virtualization for long documents (default: `false`; available on the root `markora` entry, excluded from `markora/minimal`).

### Long-document virtualization

For multi-megabyte documents or hosts that load thousands of top-level blocks, pass `virtualization: true` (or tune thresholds with `{ minBlocks, overscanPx }`):

```ts
const editor = createEditor({
  element: hostElement,
  markdown: largeMarkdown,
  virtualization: {
    minBlocks: 120,   // activate once top-level block count reaches minBlocks (default: 120)
    overscanPx: 1200, // viewport overscan margin in pixels above/below (default: 1200)
  },
});
```

When active, off-screen top-level blocks render as lightweight height-preserving placeholders while the full ProseMirror document stays in memory. Markora automatically tracks either the nearest scrollable ancestor container or `window` scroll (including Shadow DOM hosts), preserves upward scroll anchors as blocks materialize, materializes target ranges synchronously on selection jumps (`Ctrl+End`, programmatic `setSelection`, find/outline jumps), and expands all blocks cleanly on `beforeprint`/`afterprint`. Keep `virtualization: false` (the default) if host code expects every off-screen block to remain mounted in `.ProseMirror` DOM at all times.

Markora supplies textbox-role and multiline defaults. The inner editor's contenteditable/read-only and placeholder attributes are managed values and take precedence over conflicting entries in `attributes`.

Object selection targets use integer ProseMirror positions. Both positions must be within the current document and resolve inside text blocks; invalid targets throw `RangeError` before creation claims the host or before `focus()` changes the selection.

Attribute names are normalized to lowercase and validated before use. Inline event-handler attributes and `nodeName` are rejected; use host event listeners and editor subscriptions for behavior.

Read-only mode keeps selection and copy available, while blocking user input, built-in UI mutations, formatting commands, history commands, and ordinary document-changing `view.dispatch()` transactions. Host-controlled `reconcileMarkdown()` and `resetMarkdown()` remain available so a preview can receive new content. This is an interaction mode, not an authorization boundary: trusted host code can still replace content through those APIs, and unsupported raw state replacement can bypass the policy.

`autofocus` and the initial selection are creation actions. Subscriptions added after `createEditor()` returns do not replay them.

## Dynamic options

Use `updateOptions()` for configuration that does not require EditorState reconstruction:

```ts
editor.updateOptions({
  editable: false,
  placeholder: null,
  attributes: { "data-document-id": documentId },
  ariaLabel: "Document preview",
  onChange: null,
});
```

The method accepts `editable`, `placeholder`, `attributes`, `ariaLabel`, `ariaLabelledBy`, `onChange`, `onTransaction`, and `onEditOpaqueMarkdown`. Nullable fields clear their current value. Changing `onChange` first flushes pending output once through the previous listener, then installs the new listener. Callback and presentation changes do not rebuild EditorState or emit an `update` event.

`element`, `markdown`, `initialSelection`, the autofocus action, `ui`, `typing`, `shortcuts`, `codeBlockLanguages`, `callouts`, `slashCommands`, `history`, `resources`, `virtualization`, `extensionPreset`, and `extensions` are creation-only. Use `commands.reconcileMarkdown()` for ordinary host snapshots or `commands.resetMarkdown()` for an explicit state replacement.

## Typed events

`subscribe()` accepts `"focus"`, `"blur"`, `"state"`, `"selection"`, `"update"`, `"asset"`, or `"error"` and returns an idempotent unsubscribe function:

```ts
const stopState = editor.subscribe(
  "state",
  ({ docChanged, origin, selection, selectionChanged }) => {
    syncHostControls(editor.state, { docChanged, origin, selection, selectionChanged });
  },
);

const stopSelection = editor.subscribe("selection", ({ origin, previousSelection, selection }) => {
  console.log(origin, previousSelection.from, selection.from);
});

const stopUpdates = editor.subscribe("update", ({ origin, selection }) => {
  markDocumentDirty(selection, { origin });
});

const stopAssets = editor.subscribe("asset", ({ reason, upload }) => {
  updateAccessibleUploadUi(reason, upload);
});

const stopErrors = editor.subscribe("error", ({ code, context, error, recoverable }) => {
  if (code === "code-block-language-load-failed") {
    reportLanguageFailure(context.language, error, recoverable);
  } else if (code === "code-block-runtime-load-failed") {
    reportCodeEditorFailure(context.language, error, recoverable);
  }
});
```

- Focus and blur events expose `nativeEvent`. The focus boundary includes the outer ProseMirror surface and nested CodeMirror editors, so moving between them does not create a false blur/focus pair. Both events cross one microtask boundary: focus waits for the browser and nested editor's focus stack to finish, while blur waits until the next focused element can be checked.
- State events fire synchronously for every accepted state transition, including stored-mark-only formatting and hard resets. They expose `origin`, the current `selection`, `docChanged`, and `selectionChanged`; subscribe to this event to keep host toolbars current.
- Selection events provide `previousSelection`, `selection`, and `origin`. Each host snapshot contains `anchor`, `head`, `from`, `to`, `empty`, and `kind`.
- State, selection, and update events are ordered state first, then selection when the selection changed, then update when the document changed. Update events contain the accepted change's `origin` and current selection, neither Markdown nor a ProseMirror transaction; call `event.editor.getMarkdown()` only when that subscriber intentionally needs a synchronous snapshot.
- Asset events report upload lifecycle independently of ProseMirror state; only successful batch insertion subsequently produces ordinary state/update/change activity.
- Error events report recoverable code-runtime-load, code-language-load, resource-callback, and table-clipboard rejections plus attributed extension runtime failures. A rejected merged or over-limit table transfer uses `"table-operation-rejected"` with clipboard phase and leaves the document unchanged. A code-runtime failure leaves the exact static source shell usable and reports phase `"runtime"`. Resource events use code `"resource-callback-failed"` with a resolve/open/load/cleanup phase. Extension events use an `EXTENSION_*` code plus `context.phase` and, when known, `context.extension`, `context.contribution`, or `context.participants`. Runtime activation, language loaders, and extensions run outside the current editor state update, so deferred failures use the same event path without re-entering that update.

If a recoverable runtime failure has no error subscriber, Markora forwards it to the editor window's global error reporting path rather than silently swallowing it.

Hosts with exhaustive `MarkdownEditorErrorCode` switches must handle
`"code-block-runtime-load-failed"`. It means advanced code editing could not
activate; the Markdown document and static code source remain available.

`onChange` and `onTransaction` remain supported. Use the default idle `onChange(markdown, context)` for coalesced normalized Markdown output, `state` for host UI, `update` for a cheap document-only signal, and `onTransaction(transaction, view, context)` only when an advanced integration needs ProseMirror transaction details.

## Destruction and post-destroy behavior

`destroy()` synchronously serializes and caches the latest document, flushes one pending `onChange`, aborts image loads and uploads, runs accepted image-result cleanup, tears down the editor, nested code editors, optional UI, listeners, and subscriptions, and completes cleanup even when a teardown callback reports an error. Upload cancellation is silent during teardown. It is idempotent.

After destruction:

- `editor.isDestroyed` is `true`.
- `editor.getMarkdown()` returns the cached final Markdown.
- `editor.flushChange()`, repeated `destroy()`, and unsubscribe functions returned before destruction are no-ops.
- Every other high-level call throws `MarkdownEditorDestroyedError`.
- `editor.view` refers to the destroyed raw ProseMirror view and must not be used.

## Advanced `view` escape hatch

`editor.view` remains available for version-coupled integrations. State/DOM inspection and `view.dispatch()` are supported as advanced usage. Direct `view.setProps()`, `view.updateState()`, DOM mutation, or `view.destroy()` can bypass lifecycle guards, configuration, and typed events; those operations and ProseMirror internals are outside Markora's semver compatibility boundary.

## Exports

Root entry (`markora`):

```ts
import {
  DEFAULT_ASSET_MIME_TYPES,
  DEFAULT_IMAGE_DATA_MIME_TYPES,
  DEFAULT_IMAGE_PROTOCOLS,
  DEFAULT_LINK_PROTOCOLS,
  DEFAULT_MAX_ASSET_FILE_BYTES,
  DEFAULT_MAX_ASSET_FILES,
  DEFAULT_MAX_DATA_URL_BYTES,
  DEFAULT_MAX_DATA_URL_CHARACTERS,
  MARKORA_EXTENSION_API_VERSION,
  MarkdownEditorDestroyedError,
  MarkdownEditorExtensionError,
  SLASH_COMMAND_ICONS,
  alertKinds,
  createAlertsExtension,
  createDefaultCodeBlockLanguageRegistry,
  createDefaultMarkdownEditorPreset,
  createDefaultSlashCommands,
  createEditor,
  createMinimalMarkdownEditorPreset,
  createSlashCommandIcon,
  createSlashCommandsExtension,
  defaultAlertsMessages,
  defaultMarkdownEditorMessages,
  defineMarkdownEditorExtension,
  defineMarkdownEditorPreset,
  detectSlashQuery,
  filterSlashCommands,
  getMarkdownEditorTransactionOrigin,
  mapMarkdownOffsetBetweenSources,
  setMarkdownEditorTransactionOrigin,
} from "markora";
```

Dedicated subpath entries:

- `markora/collab` (`markora/collab.css`): `createCollabExtension`, `createWebSocketSync`, `createBroadcastChannelSync`, `createYjsCommentsSync`, `seedYDocFromMarkdown`, `yFragmentToMarkdown`, `pickCollabColor`, `pickCollabContrastColor`, `COLLAB_CURSOR_PALETTE`, `Y`, `Awareness`, plus all `Collab*` and `*Sync*` types.
- `markora/comments` (`markora/comments.css`): `createCommentsExtension`, `createCommentsPanel`, `createCommentId`, `serializeCommentThread`, `renderRichCommentBody`, `extractCommentQuote`, `reanchorQuoteInDoc`, `resolveOverlapPolicy`, `computeHighlightSegments`, `sanitizeHighlightColor`, `HIGHLIGHT_COLOR_PRESETS`, plus all `Comment*` / `Highlight*` types.
- `markora/suggestions` (`markora/suggestions.css`): `createSuggestionsExtension`, `createSuggestionsPanel`, `SUGGESTION_INSERT_MARK`, `SUGGESTION_DELETE_MARK`, `collectSuggestionsFromDoc`, `projectDocWithoutSuggestions`, `createSuggestionId`, `sanitizeSuggestionColor`, plus all `Suggestion*` types.
- `markora/mentions` (`markora/mentions.css`): `createMentionsExtension`, `attachMentionAutocomplete`, `createDefaultMentionMenuRenderer`, `DEFAULT_MENTION_TRIGGER`, `detectMentionQuery`, `extractMentionsFromText`, `filterMentions`, `findMentionByHandle`, `resolveMentionHandle`, `sanitizeMentionColor`, `sanitizeMentionAvatarUrl`, plus all `Mention*` types.
- `markora/slash` (`markora/slash.css`): `createSlashCommandsExtension`, `createDefaultSlashCommands`, `createSlashCommandIcon`, `SLASH_COMMAND_ICONS`, `detectSlashQuery`, `filterSlashCommands`, plus all `Slash*` types.
- `markora/alerts` (`markora/alerts.css`): `createAlertsExtension`, `alertKinds`, `defaultAlertsMessages`, plus all `Alert*` / `Alerts*` types.
- `markora/themes` (`markora/themes.css`): `builtInThemes`, `defineTheme`, `createThemeController`.
- `markora/minimal` (`markora/minimal.css`): lean CommonMark `createEditor` entry.
- `markora/extension-api`: extension authoring API, `createAtomView`, and shared ProseMirror/markdown-it exports.

Root TypeScript types:

```ts
import type {
  CodeBlockLanguageRegistry,
  CodeBlockLanguageSupport,
  CreateEditorOptions,
  EditorUiFactory,
  MarkdownEditor,
  MarkdownEditorActiveMark,
  MarkdownEditorActiveNode,
  MarkdownEditorAssets,
  MarkdownEditorAssetEvent,
  MarkdownEditorAssetEventReason,
  MarkdownEditorAssetFileSnapshot,
  MarkdownEditorAssetInsertionKind,
  MarkdownEditorAssetTransferKind,
  MarkdownEditorAssetUploadError,
  MarkdownEditorAssetUploadErrorCode,
  MarkdownEditorAssetUploadOptions,
  MarkdownEditorAssetUploadRequest,
  MarkdownEditorAssetUploadResult,
  MarkdownEditorAssetUploadSnapshot,
  MarkdownEditorAssetUploadStatus,
  MarkdownEditorBlurEvent,
  MarkdownEditorBuiltinChangeOrigin,
  MarkdownEditorChangeContext,
  MarkdownEditorChangeOrigin,
  MarkdownEditorCodeBlockOptions,
  MarkdownEditorCommands,
  MarkdownEditorDomAttributes,
  MarkdownEditorErrorCode,
  MarkdownEditorErrorEvent,
  MarkdownEditorEventListener,
  MarkdownEditorEventMap,
  MarkdownEditorEventName,
  MarkdownEditorFocusEvent,
  MarkdownEditorHeadingLevel,
  MarkdownEditorExtensionOrigin,
  MarkdownEditorMark,
  MarkdownEditorMarkdownUpdateOptions,
  MarkdownEditorImageLoadRequest,
  MarkdownEditorImageLoadResult,
  MarkdownEditorImagePolicy,
  MarkdownEditorOpenUrlRequest,
  MarkdownEditorResolveUrlRequest,
  MarkdownEditorResourceErrorEvent,
  MarkdownEditorResourceErrorPhase,
  MarkdownEditorResourceKind,
  MarkdownEditorResourceOptions,
  MarkdownEditorResourcePurpose,
  MarkdownEditorSelectionEvent,
  MarkdownEditorSelectionKind,
  MarkdownEditorSelectionSnapshot,
  MarkdownEditorSelectionTarget,
  MarkdownEditorState,
  MarkdownEditorStateEvent,
  MarkdownEditorTableAlignment,
  MarkdownEditorTableColumnMoveDirection,
  MarkdownEditorTableInsertOptions,
  MarkdownEditorTableInsertSide,
  MarkdownEditorTableIssue,
  MarkdownEditorTableIssueCode,
  MarkdownEditorTableResizeOptions,
  MarkdownEditorTableRowMoveDirection,
  MarkdownEditorTableOperationErrorEvent,
  MarkdownEditorUi,
  MarkdownEditorUnsubscribe,
  MarkdownEditorUpdateEvent,
  MarkdownEditorUrlPolicy,
  OpaqueMarkdownEditRequest,
  OpaqueMarkdownKind,
  UpdateEditorOptions,
} from "markora";
```

## Code block languages

The root entry initially renders every fence as an exact, lightweight source-text shell with its language label and line numbers. This permanent shell stays selectable, copyable, searchable, and synchronized with the ProseMirror document without loading CodeMirror. A shared per-editor viewport observer keeps the settled CodeMirror pool bounded to eight editors near the viewport. Placing a caret or starting an edit in an inactive fence also activates it; a native range selection remains on the shell so drag selection and copy are not disrupted. An offscreen editor returns to its shell after a short idle delay when it no longer owns focus, selection, or composition. Browsers without `IntersectionObserver` retain the shell and activate on caret or edit interaction.

The inactive shell deliberately presents plain source rather than running a second syntax engine. Syntax highlighting and advanced code editing begin when the CodeMirror runtime activates. The runtime is outside the root entry's initial JavaScript graph, and the built-in grammars (JavaScript/JSX, TypeScript/TSX, JSON, CSS/SCSS/Less, HTML, XML, Markdown, Python, C/C++, Java, Rust, Go, C#, Kotlin, Scala, Swift, Dart, Objective-C, Ruby, Lua, SQL dialects, TOML, YAML, INI/properties, Dockerfile, diff, nginx, Protobuf, CMake, HTTP, shell/PowerShell, and GLSL/HLSL/WGSL shaders) remain separate on-demand chunks. Fence info strings with metadata such as ```` ```toml title="Cargo.toml" ````, ```` ```rust,no_run ````, or ```` ```ts{1,3} ```` resolve their leading language token when no exact key matches. You can add or override a grammar with `codeBlockLanguages`:

```ts
import { createDefaultCodeBlockLanguageRegistry, createEditor } from "markora";

const editor = createEditor({
  element: hostElement,
  ariaLabel: "Document body",
  codeBlockLanguages: {
    ...createDefaultCodeBlockLanguageRegistry(),
    custom: async () => [
      // Return CodeMirror extensions for your custom fenced language.
    ],
  },
});
```

Markora invokes language loaders only after a block activates and installs their CodeMirror extensions after the current outer-editor update completes. Multiple blocks in the same editor share the cached result for a language. A block removed, deactivated, or superseded before deferred work starts does not apply stale support. Runtime chunk/construction failures emit `"code-block-runtime-load-failed"`; grammar failures emit `"code-block-language-load-failed"`. Both are recoverable error events and leave exact plain source available.

With `markora-ui`, the language label is an accessible button and `editor.ui?.editCodeBlockLanguage()` opens the same non-modal editor. It edits the exact complete info string, not only a guessed first language token. Saving changes only `code_block.attrs.params`, keeps the code body and selection, preserves an already-active CodeMirror instance, and reconfigures highlighting through the existing cancelable loader path. A request becomes stale after cancellation, supersession, any body/metadata edit, reset, removal, undo, a read-only transition, or teardown; updates are temporarily rejected during composition, so an overlay cannot overwrite newer state. Headless hosts can continue to call `editor.commands.setCodeBlock({ language })`; custom UI factories may provide the optional `codeBlockLanguageEditor` controller and must call `request.cancel()` when they dismiss a request without saving.

## API highlights

- `editor.getMarkdown()` returns the current normalized Markdown serialization
- `onChange` uses coalesced idle delivery
- `editor.flushChange()` synchronously drains pending callback output for submit/save boundaries and teardown does so automatically
- `editor.commands.reconcileMarkdown(markdown, { emitChange })` applies an authoritative snapshot while mapping selection/history and preserving plugin state
- `editor.commands.resetMarkdown(markdown, { emitChange })` explicitly rebuilds EditorState
- change callbacks, transaction callbacks, and state/selection/update events expose a typed origin
- `onEditOpaqueMarkdown` receives an opaque atom's `kind`, exact `source`, and guarded `update(nextSource)` function
- `editor.commands` covers inline/media editing, paragraphs and headings, blockquotes, ordinary and task lists, breaks and rules, code blocks, tables, and undo/redo
- `editor.state.can.*` and `editor.state.isActive.*` expose host-friendly capability and activity checks
- `editor.ui?.editLink()`, `editImage()`, and `editCodeBlockLanguage()` are optional namespaced UI entry points when overlays are attached
- `CreateEditorOptions.resources` owns URL/image/navigation/upload policy and `editor.assets` exposes upload cancellation, retry, and snapshots
- `editor.subscribe(...)` exposes typed focus, blur, state, selection, update, asset, and recoverable error events
- `editor.updateOptions(...)` updates dynamic presentation, editable state, and callbacks without rebuilding EditorState
- `editor.destroy()` performs idempotent teardown and exposes its state through `editor.isDestroyed`

## Development

- `pnpm dev` prepares package outputs, then starts the core, extension, UI, and demo watchers together
- `pnpm pack:smoke` verifies all nine public tarballs plus isolated root, minimal, per-extension, and all-extension consumer graphs
- `pnpm release:check` dry-runs the core npm tarball and then runs the packed-consumer smoke test
- `pnpm check` builds the workspace, runs typechecks, executes API type tests, smoke-tests Node ESM imports, and runs the shared test suite

## Host clipboard integration

`editor.clipboard` works in both the full and minimal entry points without reading or writing the system clipboard. It reuses the native clipboard pipeline, including extension transforms, table rectangles, resource policies, and isolated undo steps.

```ts
const capture = editor.clipboard.captureSelection();
if (capture) {
  // Immutable { text, html?, markdown? } formats, generated from the selection.
  await hostClipboard.write(capture.content);
  // For Cut only: returns false if the document/selection changed,
  // the editor became read-only, or the editor was destroyed.
  capture.deleteSelection();
}

const content = await hostClipboard.read();
// Hosts must verify that their intended target is still current after awaiting.
editor.clipboard.paste(content);
```

Copy simply omits `deleteSelection()`. Capture returns `null` for an empty/composing selection or a failed serialization. Unsupported table shapes can still produce HTML/text while refusing deletion. Paste accepts `{ text, html?, markdown? }`, dispatches through the outer editor's clipboard handlers, and returns whether the event was handled. For deliberately literal text, use `editor.commands.pastePlainText(text)`. Embedded code editors retain their own clipboard/selection ownership.

A custom `EditorUiFactory` can return an optional `mount(editor)` hook to attach editor-bound UI after extension setup. Its returned cleanup runs before view destruction, including cleanup after later setup failures. If the hook itself throws, it must release any resources it allocated before throwing; core still tears down the editor and existing overlays. Returning cleanup after reentrant destruction causes it to run immediately. Existing UI factories need no changes.
