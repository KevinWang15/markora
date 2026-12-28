import { insertEditableLink } from "../insertEditableLink";
import {
  Decoration,
  DecorationSet,
  NodeSelection,
  TextSelection,
  closeHistory,
  Plugin,
  PluginKey,
  defineMarkdownEditorExtension,
  type EditorState,
  type EditorView,
  type MarkdownEditorExtensionRuntime,
} from "../extension-api";
import type { MarkdownEditor } from "../editorApi";
import type { AlertKind, AlertsCommands, AlertsState } from "../alerts/index";
import { MARKORA_VERSION } from "../extensionVersion";
import { handleAutocompleteMenuKeyDown } from "../floatingListbox";
import { isEventInside } from "../overlayTheme";
import {
  SLASH_COMMAND_ICONS,
  createSlashCommandIcon,
  type SlashCommandIconName,
  type SlashCommandIconSpec,
  type SlashCommandIconTone,
} from "./icons";
import { createDefaultSlashMenuRenderer } from "./menuRenderer";

export {
  SLASH_COMMAND_ICONS,
  createSlashCommandIcon,
  type SlashCommandIconName,
  type SlashCommandIconSpec,
  type SlashCommandIconTone,
};

export type SlashCommandRange = Readonly<{
  from: number;
  to: number;
}>;

export type SlashCommandRunContext = Readonly<{
  editor: MarkdownEditor;
  view: EditorView;
  query: string;
  range: SlashCommandRange;
  /** Deletes the `/query` trigger text if it has not already been removed. */
  deleteTrigger: () => void;
}>;

export type SlashCommandItem = Readonly<{
  id: string;
  label: string;
  /** Optional secondary line beneath the label. Omitted on default items for a clean compact menu. */
  description?: string;
  /** Optional right-aligned shortcut hint badge. */
  shortcut?: string;
  /** Section heading label. Use `""` or omit for the primary unheaded top group. */
  group?: string;
  /** Additional search keywords matched when filtering. */
  keywords?: string | readonly string[];
  /** Built-in icon name, custom text/emoji, or DOM/SVG factory. */
  icon?: SlashCommandIconSpec;
  /** Semantic accent color for the icon. */
  tone?: SlashCommandIconTone;
  /** Ordering priority within a group (lower values appear first). */
  order?: number;
  /** Dynamically include or hide this item for the current editor state. */
  isVisible?: (context: Readonly<{ editor: MarkdownEditor; state: EditorState }>) => boolean;
  /** Dynamically enable or disable this item. */
  isEnabled?: (context: Readonly<{ editor: MarkdownEditor; state: EditorState }>) => boolean;
  /** When true, the `/query` trigger text is NOT automatically deleted before `run`. */
  keepTrigger?: boolean;
  /** Action executed when the user selects this item. */
  run: (context: SlashCommandRunContext) => boolean | void | Promise<boolean | void>;
}>;

export type SlashCommandSource =
  | readonly SlashCommandItem[]
  | ((context: Readonly<{
      editor: MarkdownEditor;
      query: string;
      state: EditorState;
    }>) => readonly SlashCommandItem[]);

export type SlashCommandActiveState = Readonly<{
  /** Set for menus opened by openAfterBlock, where no trigger was typed. */
  blockPos?: number;
  query: string;
  range: SlashCommandRange;
  items: readonly SlashCommandItem[];
  activeIndex: number;
  coords: Readonly<{ left: number; top: number; bottom: number; right: number }>;
}>;

export type SlashCommandMenuRenderer = (
  props: Readonly<{
    state: SlashCommandActiveState | null;
    editor: MarkdownEditor;
    select: (item: SlashCommandItem) => void;
    setActiveIndex: (index: number) => void;
    close: () => void;
  }>,
) => void | (() => void);

export type SlashCommandsOptions = Readonly<{
  /** Trigger character. Default: `"/"`. */
  trigger?: string;
  /** Allow triggering after whitespace mid-paragraph, not only at paragraph start. Default: `false`. */
  allowInline?: boolean;
  /**
   * Inline ghost placeholder rendered immediately after `/` when the query is
   * empty. Default: `"Type a keyword"`. Pass `false` or `""` to disable.
   */
  placeholder?: string | false;
  /**
   * Replace the built-in default items entirely. To keep built-in items and
   * add or override specific commands, use `extraItems` instead.
   */
  items?: SlashCommandSource;
  /**
   * Additional custom items merged with the built-in items. Passing an item
   * with an existing built-in `id` replaces that built-in item in place.
   */
  extraItems?: SlashCommandSource;
  /** Built-in item IDs to exclude from the menu. */
  exclude?: readonly string[];
  /** Post-process, reorder, or dynamically inject items after merging. */
  transformItems?: (
    items: readonly SlashCommandItem[],
    context: Readonly<{ editor: MarkdownEditor; query: string; state: EditorState }>,
  ) => readonly SlashCommandItem[];
  /** Preferred display order of group headings (unlisted groups follow in discovery order). */
  groupOrder?: readonly string[];
  /** Custom filter/ranking function for matching items against the typed query. */
  filter?: (query: string, items: readonly SlashCommandItem[]) => readonly SlashCommandItem[];
  /** Portal container for the built-in floating menu. Defaults to ShadowRoot or `document.body`. */
  portalRoot?: HTMLElement | ShadowRoot;
  /** Headless hook: supply a custom UI renderer instead of the built-in popover. */
  renderMenu?: SlashCommandMenuRenderer;
  /** Text for no matches. By default typed triggers hide the menu and explicit block menus show a hint. */
  emptyMessage?: string | null;
  /** Initial enabled state (can also be toggled dynamically via `commands.setEnabled`). Default: `true`. */
  enabled?: boolean;
  /** Accessible label for the menu listbox. Default: `"Slash commands"`. */
  ariaLabel?: string;
  onOpen?: (state: SlashCommandActiveState) => void;
  onClose?: () => void;
  onSelect?: (item: SlashCommandItem) => void;
}>;

export type SlashCommandsCommands = Readonly<{
  /** Dynamically register or override a slash command item at runtime. */
  registerItem(item: SlashCommandItem): boolean;
  /** Dynamically register or override multiple slash command items in one update. */
  registerItems(items: readonly SlashCommandItem[]): boolean;
  /** Remove a dynamically registered slash command item by ID. */
  unregisterItem(id: string): boolean;
  /** Insert the trigger at the current caret (if needed) to open the slash menu programmatically. */
  open(): boolean;
  /** Open without editing. The chosen command runs in an empty paragraph after the
   * top-level block at this document position, or in that block if already empty. */
  openAfterBlock(position: number): boolean;
  /** Close the currently open slash menu (dismissing it at the current trigger position). */
  close(): boolean;
  /** Enable or disable slash command triggering without recreating the editor. */
  setEnabled(enabled: boolean): boolean;
}>;

export type SlashCommandsState = Readonly<{
  isOpen(): boolean;
  isEnabled(): boolean;
  getActiveState(): SlashCommandActiveState | null;
  getItems(): readonly SlashCommandItem[];
}>;

export type SlashCommandsExtension = ReturnType<typeof createSlashCommandsExtension>;

export type SlashQueryMatch = Readonly<{
  query: string;
  triggerLength: number;
}>;

const DEFAULT_TRIGGER = "/";
const DEFAULT_PLACEHOLDER = "Type a keyword";
const DEFAULT_GROUP_ORDER: readonly string[] = Object.freeze([
  "",
  "Common",
  "Headings",
  "Callouts",
  "Media & Blocks",
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
}

/**
 * Detect an active slash command query immediately before the caret inside a
 * plain paragraph. Returns the matched query text (without the trigger) and
 * total character length to delete, or `null` when not in a trigger position.
 */
export function detectSlashQuery(
  textBeforeCaret: string,
  options?: Readonly<{ trigger?: string; allowInline?: boolean }>,
): SlashQueryMatch | null {
  const trigger = options?.trigger ?? DEFAULT_TRIGGER;
  if (!trigger) return null;
  const escaped = escapeRegex(trigger);
  const pattern = options?.allowInline
    ? new RegExp(`(?:^|\\s)(${escaped}([^\\s${escaped}]{0,32}))$`, "u")
    : new RegExp(`^(${escaped}([^\\s${escaped}]{0,32}))$`, "u");
  const match = pattern.exec(textBeforeCaret);
  if (!match) return null;
  return {
    query: match[2] ?? "",
    triggerLength: match[1]!.length,
  };
}

function normalizeKeywords(keywords: string | readonly string[] | undefined): string {
  if (!keywords) return "";
  return Array.isArray(keywords) ? keywords.join(" ") : String(keywords);
}

/**
 * Score and filter slash command items by label, keywords, group, or
 * description. Preserves group order when `query` is empty and ranks matches
 * by prefix/keyword relevance when filtering.
 */
export function filterSlashCommands(
  query: string,
  items: readonly SlashCommandItem[],
): readonly SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;

  const scored: Array<{ item: SlashCommandItem; score: number; index: number }> = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    const label = item.label.toLowerCase();
    const id = item.id.toLowerCase();
    const keywords = normalizeKeywords(item.keywords).toLowerCase();
    const desc = (item.description ?? "").toLowerCase();
    const group = (item.group ?? "").toLowerCase();

    let score = 0;
    if (label === q || id === q) score = 120;
    else if (label.startsWith(q)) score = 100;
    else if (label.split(/\s+/u).some((word) => word.startsWith(q))) score = 90;
    else if (keywords.split(/\s+/u).some((word) => word.startsWith(q))) score = 80;
    else if (id.startsWith(q)) score = 70;
    else if (label.includes(q)) score = 60;
    else if (keywords.includes(q)) score = 45;
    else if (group.startsWith(q)) score = 30;
    else if (desc.includes(q)) score = 20;

    if (score > 0) {
      scored.push({ item, score, index });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.item);
}

function runCalloutWrap(editor: MarkdownEditor, kind: AlertKind): boolean {
  if (!editor.extensions.has("markora-extension-alerts")) {
    return false;
  }
  const alertsHandle = editor.extensions.get("markora-extension-alerts");
  const commands = alertsHandle.commands as unknown as Partial<AlertsCommands>;
  const state = alertsHandle.state as unknown as Partial<AlertsState>;
  if (typeof state.isActive === "function" && state.isActive()) {
    return typeof commands.setKind === "function" ? commands.setKind(kind) : false;
  }
  return typeof commands.wrap === "function" ? commands.wrap(kind) : false;
}

function hasAlertsExtension(editor: MarkdownEditor): boolean {
  return editor.extensions.has("markora-extension-alerts");
}

function insertEditableImage({ editor, view }: SlashCommandRunContext): boolean {
  const beforePos = view.state.selection.from;
  const inserted = editor.commands.insertImage({
    src: "https://example.com/image.png",
    alt: "Image",
  });
  if (!inserted) return false;
  if (editor.ui) {
    const imagePos = Math.max(0, Math.min(beforePos, view.state.doc.content.size - 1));
    const node = view.state.doc.nodeAt(imagePos);
    if (node?.type === view.state.schema.nodes.image) {
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, imagePos)));
      editor.ui.editImage();
    }
  }
  return true;
}

/**
 * Built-in default slash command items organized into clean sections: primary
 * block actions at the top, followed by `Common` and `Callouts` (shown only
 * when callout blocks are enabled).
 */
export function createDefaultSlashCommands(): readonly SlashCommandItem[] {
  return Object.freeze<readonly SlashCommandItem[]>([
    {
      id: "ordered-list",
      label: "Numbered list",
      group: "",
      order: 10,
      keywords: "ol ordered numbered steps 1 2 3",
      icon: "ordered-list",
      tone: "indigo",
      run: ({ editor }) => editor.commands.toggleOrderedList(),
    },
    {
      id: "bullet-list",
      label: "Bullet list",
      group: "",
      order: 20,
      keywords: "ul unordered bullets list items",
      icon: "bullet-list",
      tone: "indigo",
      run: ({ editor }) => editor.commands.toggleBulletList(),
    },
    {
      id: "code-block",
      label: "Code block",
      group: "",
      order: 30,
      keywords: "code snippet fenced pre programming",
      icon: "code-block",
      tone: "green",
      run: ({ editor }) => editor.commands.setCodeBlock(),
    },
    {
      id: "quote",
      label: "Quote",
      group: "",
      order: 40,
      keywords: "blockquote citation excerpt",
      icon: "quote",
      tone: "blue",
      run: ({ editor }) => editor.commands.toggleBlockquote(),
    },
    {
      id: "divider",
      label: "Divider",
      group: "",
      order: 50,
      keywords: "hr horizontal rule line separator",
      icon: "divider",
      tone: "orange",
      run: ({ editor }) => editor.commands.insertHorizontalRule(),
    },
    {
      id: "link",
      label: "Link",
      group: "",
      order: 60,
      keywords: "url href hyperlink anchor",
      icon: "link",
      tone: "blue",
      run: ({ editor }) => insertEditableLink(editor),
    },
    {
      id: "task-list",
      label: "Task",
      group: "Common",
      order: 10,
      keywords: "todo checklist checkbox task list",
      icon: "task-list",
      tone: "indigo",
      isVisible: ({ state }) => Boolean(state.schema.nodes.list_item?.spec.attrs?.checked),
      run: ({ editor }) => editor.commands.toggleTaskList(),
    },
    {
      id: "heading-1",
      label: "Heading 1",
      group: "Common",
      order: 20,
      keywords: "h1 title header big",
      icon: "heading-1",
      tone: "blue",
      run: ({ editor }) => editor.commands.setHeading(1),
    },
    {
      id: "heading-2",
      label: "Heading 2",
      group: "Common",
      order: 30,
      keywords: "h2 subtitle header section",
      icon: "heading-2",
      tone: "blue",
      run: ({ editor }) => editor.commands.setHeading(2),
    },
    {
      id: "heading-3",
      label: "Heading 3",
      group: "Common",
      order: 40,
      keywords: "h3 subheader subsection",
      icon: "heading-3",
      tone: "blue",
      run: ({ editor }) => editor.commands.setHeading(3),
    },
    {
      id: "table",
      label: "Table",
      group: "Common",
      order: 50,
      keywords: "grid columns rows spreadsheet",
      icon: "table",
      tone: "teal",
      isVisible: ({ state }) => Boolean(state.schema.nodes.table),
      run: ({ editor }) => editor.commands.insertTable({ rows: 3, columns: 3 }),
    },
    {
      id: "image",
      label: "Image",
      group: "Common",
      order: 60,
      keywords: "picture photo img graphic",
      icon: "image",
      tone: "purple",
      isVisible: ({ state }) => Boolean(state.schema.nodes.image),
      isEnabled: ({ editor }) => editor.state.can.insertImage(),
      run: insertEditableImage,
    },
    {
      id: "callout-note",
      label: "Note callout",
      group: "Callouts",
      order: 10,
      keywords: "callout alert note info box github",
      icon: "callout-note",
      tone: "blue",
      isVisible: ({ editor }) => hasAlertsExtension(editor),
      run: ({ editor }) => runCalloutWrap(editor, "note"),
    },
    {
      id: "callout-tip",
      label: "Tip callout",
      group: "Callouts",
      order: 20,
      keywords: "callout alert tip hint advice github",
      icon: "callout-tip",
      tone: "green",
      isVisible: ({ editor }) => hasAlertsExtension(editor),
      run: ({ editor }) => runCalloutWrap(editor, "tip"),
    },
    {
      id: "callout-important",
      label: "Important callout",
      group: "Callouts",
      order: 30,
      keywords: "callout alert important key highlight github",
      icon: "callout-important",
      tone: "purple",
      isVisible: ({ editor }) => hasAlertsExtension(editor),
      run: ({ editor }) => runCalloutWrap(editor, "important"),
    },
    {
      id: "callout-warning",
      label: "Warning callout",
      group: "Callouts",
      order: 40,
      keywords: "callout alert warning caution attention github",
      icon: "callout-warning",
      tone: "amber",
      isVisible: ({ editor }) => hasAlertsExtension(editor),
      run: ({ editor }) => runCalloutWrap(editor, "warning"),
    },
    {
      id: "callout-caution",
      label: "Caution callout",
      group: "Callouts",
      order: 50,
      keywords: "callout alert caution danger stop github",
      icon: "callout-caution",
      tone: "red",
      isVisible: ({ editor }) => hasAlertsExtension(editor),
      run: ({ editor }) => runCalloutWrap(editor, "caution"),
    },
  ]);
}

function mergeItems(
  baseItems: readonly SlashCommandItem[],
  extraItems: readonly SlashCommandItem[],
  dynamicItems: ReadonlyMap<string, SlashCommandItem>,
  excludeSet: ReadonlySet<string>,
  groupOrder: readonly string[],
): readonly SlashCommandItem[] {
  const byId = new Map<string, SlashCommandItem>();
  const insertionOrder: string[] = [];

  const upsert = (item: SlashCommandItem) => {
    if (!byId.has(item.id)) {
      insertionOrder.push(item.id);
    }
    byId.set(item.id, item);
  };

  for (const item of baseItems) {
    if (!excludeSet.has(item.id)) {
      upsert(item);
    }
  }
  for (const item of extraItems) {
    upsert(item);
  }
  for (const item of dynamicItems.values()) {
    upsert(item);
  }

  const groupIndex = (group: string) => {
    const idx = groupOrder.indexOf(group);
    return idx >= 0 ? idx : groupOrder.length;
  };
  const discoveredGroupOrder = new Map<string, number>();
  const merged = insertionOrder.map((id, idx) => {
    const item = byId.get(id)!;
    const g = item.group ?? "";
    if (!discoveredGroupOrder.has(g)) {
      discoveredGroupOrder.set(g, discoveredGroupOrder.size);
    }
    return { item, idx, group: g };
  });

  merged.sort((a, b) => {
    const ga = groupIndex(a.group);
    const gb = groupIndex(b.group);
    if (ga !== gb) return ga - gb;
    if (a.group !== b.group) {
      return (discoveredGroupOrder.get(a.group) ?? 0) - (discoveredGroupOrder.get(b.group) ?? 0);
    }
    const oa = a.item.order ?? 1000;
    const ob = b.item.order ?? 1000;
    return oa - ob || a.idx - b.idx;
  });

  return merged.map((entry) => entry.item);
}

type SlashMatch = Readonly<{ query: string; range: SlashCommandRange; blockPos?: number }>;

function insertionTarget(state: EditorState, pos: number) {
  const { doc, schema } = state;
  if (!Number.isInteger(pos) || pos < 0 || pos >= doc.content.size) return null;
  const $pos = doc.resolve(pos);
  const block = $pos.nodeAfter;
  const paragraph = schema.nodes.paragraph;
  if ($pos.depth !== 0 || !block || !paragraph) return null;
  if (block.type === paragraph && !block.content.size) return { at: pos, insert: false };
  const index = $pos.index() + 1;
  if (!doc.canReplaceWith(index, index, paragraph)) return null;
  return { at: pos + block.nodeSize, insert: true };
}

type SlashPluginMeta = Readonly<{
  blockMenu?: SlashMatch | null;
  activeIndex?: number;
  dismissedPos?: number | null;
  enabled?: boolean;
  refresh?: boolean;
}>;

type SlashPluginInternalState = Readonly<{
  enabled: boolean;
  dismissedPos: number | null;
  match: SlashMatch | null;
  activeIndex: number;
}>;

const slashPluginKey = new PluginKey<SlashPluginInternalState>("markoraSlashCommands");

function resolveSource(
  source: SlashCommandSource | undefined,
  fallback: readonly SlashCommandItem[],
  context: Readonly<{ editor: MarkdownEditor; query: string; state: EditorState }>,
): readonly SlashCommandItem[] {
  if (!source) return fallback;
  return typeof source === "function" ? source(context) : source;
}

function assertValidItem(item: SlashCommandItem) {
  if (!item || typeof item.id !== "string" || !item.id.trim()) {
    throw new TypeError("Slash command item must have a non-empty string `id`.");
  }
  if (typeof item.label !== "string" || !item.label.trim()) {
    throw new TypeError(`Slash command item "${item.id}" must have a non-empty string \`label\`.`);
  }
  if (typeof item.run !== "function") {
    throw new TypeError(`Slash command item "${item.id}" must provide a \`run\` function.`);
  }
}

function stepActiveIndex(
  items: readonly SlashCommandItem[],
  currentIndex: number,
  delta: 1 | -1,
  editor: MarkdownEditor,
  state: EditorState,
): number {
  const count = items.length;
  if (count === 0) return 0;
  for (let step = 1; step <= count; step += 1) {
    const candidate = (currentIndex + delta * step + count) % count;
    const item = items[candidate]!;
    if (!item.isEnabled || item.isEnabled({ editor, state })) {
      return candidate;
    }
  }
  return currentIndex;
}

/**
 * Create an extensible slash-command extension for Markora with an inline
 * `Type a keyword` ghost hint, grouped colorful icon popover, full keyboard
 * navigation, runtime command registration, and optional headless rendering.
 */
export function createSlashCommandsExtension(options: SlashCommandsOptions = {}) {
  const trigger = options.trigger ?? DEFAULT_TRIGGER;
  const allowInline = options.allowInline ?? false;
  const placeholder = options.placeholder === false
    ? ""
    : (options.placeholder ?? DEFAULT_PLACEHOLDER);
  const excludeSet = new Set(options.exclude ?? []);
  const groupOrder = options.groupOrder ?? DEFAULT_GROUP_ORDER;
  const filterFn = options.filter ?? filterSlashCommands;
  const emptyMessage = options.emptyMessage ?? null;
  const ariaLabel = options.ariaLabel ?? "Slash commands";
  const defaultItems = createDefaultSlashCommands();

  return defineMarkdownEditorExtension({
    name: "markora-slash",
    version: MARKORA_VERSION,
    compatibility: { extensionApi: "^1.5.0", markora: "^0.1.0" },
    createRuntime({ getState, ownerDocument }) {
      const dynamicItems = new Map<string, SlashCommandItem>();
      let enabled = options.enabled ?? true;
      let attachedEditor: MarkdownEditor | null = null;
      let attachedView: EditorView | null = null;
      let activeState: SlashCommandActiveState | null = null;
      let renderer: SlashCommandMenuRenderer | null = null;
      let rendererCleanup: (() => void) | null = null;
      let wasOpen = false;

      const computeItems = (
        editor: MarkdownEditor,
        state: EditorState,
        query: string,
      ): readonly SlashCommandItem[] => {
        const ctx = { editor, query, state };
        const base = resolveSource(options.items, defaultItems, ctx);
        const extra = resolveSource(options.extraItems, [], ctx);
        let merged = mergeItems(base, extra, dynamicItems, excludeSet, groupOrder);
        if (options.transformItems) {
          merged = options.transformItems(merged, ctx);
        }
        const visible = merged.filter((item) => (
          item.isVisible ? item.isVisible({ editor, state }) : true
        ));
        return filterFn(query, visible);
      };

      const detectFromEditorState = (
        state: EditorState,
        isEditable: boolean,
        isComposing: boolean,
      ): SlashMatch | null => {
        if (!enabled || !isEditable || isComposing) return null;
        const { selection } = state;
        if (!selection.empty) return null;
        const { $from } = selection;
        if ($from.parent.type.name !== "paragraph") return null;
        if ($from.marks().some((mark) => mark.type.name === "code")) return null;

        const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\ufffc", "\ufffc");
        const matched = detectSlashQuery(textBefore, { trigger, allowInline });
        if (!matched) return null;

        // In paragraph-start mode, require caret at end of paragraph so editing
        // earlier text doesn't unexpectedly summon the menu.
        if (!allowInline && $from.parentOffset !== $from.parent.content.size) {
          return null;
        }

        const from = selection.from - matched.triggerLength;
        return {
          query: matched.query,
          range: Object.freeze({ from, to: selection.from }),
        };
      };

      const closeMenu = (dismiss = true) => {
        const view = attachedView;
        if (!view || view.isDestroyed) return false;
        const pState = slashPluginKey.getState(view.state);
        const dismissPos = dismiss ? (pState?.match?.range.from ?? pState?.dismissedPos ?? null) : null;
        const tr = view.state.tr
          .setMeta(slashPluginKey, { dismissedPos: dismissPos, blockMenu: null } satisfies SlashPluginMeta)
          .setMeta("addToHistory", false);
        view.dispatch(tr);
        return true;
      };

      const setActiveIndex = (nextIndex: number) => {
        const view = attachedView;
        if (!view || view.isDestroyed) return;
        const tr = view.state.tr
          .setMeta(slashPluginKey, { activeIndex: nextIndex } satisfies SlashPluginMeta)
          .setMeta("addToHistory", false);
        view.dispatch(tr);
      };

      const executeItem = (item: SlashCommandItem) => {
        const editor = attachedEditor;
        const view = attachedView;
        const current = activeState;
        if (!editor || !view || view.isDestroyed || !view.editable || view.composing || !current) return;
        const match = slashPluginKey.getState(view.state)?.match;
        if (!match) return;
        if (item.isEnabled && !item.isEnabled({ editor, state: view.state })) return;

        // Opening and dismissing the gutter menu must never create a document
        // edit. Only prepare a paragraph once a command has been chosen.
        let range = current.range;
        const fromBlock = match.blockPos !== undefined;
        if (match.blockPos !== undefined) {
          const target = insertionTarget(view.state, match.blockPos);
          if (!target) return;
          const tr = view.state.tr;
          if (target.insert) closeHistory(tr).insert(target.at, view.state.schema.nodes.paragraph!.create());
          const caret = target.at + 1;
          tr.setSelection(TextSelection.create(tr.doc, caret));
          tr.setMeta(slashPluginKey, { blockMenu: null } satisfies SlashPluginMeta);
          view.dispatch(tr);
          if (!view.state.doc.eq(tr.doc) || !view.state.selection.eq(tr.selection)) return;
          range = Object.freeze({ from: caret, to: caret });
          view.focus();
        }

        let triggerDeleted = fromBlock;
        const deleteTrigger = () => {
          if (triggerDeleted || view.isDestroyed) return;
          triggerDeleted = true;
          // Re-read live range from plugin state so concurrent CRDT edits
          // shifting positions never delete the wrong characters.
          const liveRange = slashPluginKey.getState(view.state)?.match?.range ?? current.range;
          const docSize = view.state.doc.content.size;
          const safeFrom = Math.max(0, Math.min(liveRange.from, docSize));
          const safeTo = Math.max(safeFrom, Math.min(liveRange.to, docSize));
          if (safeTo > safeFrom) {
            const tr = view.state.tr.delete(safeFrom, safeTo);
            tr.setMeta(slashPluginKey, { dismissedPos: null } satisfies SlashPluginMeta);
            view.dispatch(tr);
          }
        };

        if (!fromBlock) {
          if (item.keepTrigger) closeMenu(true);
          else deleteTrigger();
        }

        options.onSelect?.(item);
        void item.run({
          editor,
          view,
          query: current.query,
          range,
          deleteTrigger,
        });
      };

      const renderCurrent = (view: EditorView) => {
        const editor = attachedEditor;
        if (!editor || !renderer) return;

        const pState = slashPluginKey.getState(view.state);
        const match = pState && pState.enabled && pState.match && pState.dismissedPos !== pState.match.range.from
          ? pState.match
          : null;

        const items = match && view.editable && !view.composing ? computeItems(editor, view.state, match.query) : null;
        if (!match || !items || (match.blockPos === undefined && items.length === 0 && !emptyMessage)) {
          activeState = null;
          renderer({
            state: null,
            editor,
            select: executeItem,
            setActiveIndex,
            close: () => { closeMenu(true); },
          });
          if (wasOpen) {
            wasOpen = false;
            options.onClose?.();
          }
          return;
        }

        let coords: SlashCommandActiveState["coords"];
        try {
          const block = match.blockPos === undefined ? null : view.nodeDOM(match.blockPos);
          const rect = block?.nodeType === 1
            ? (block as Element).getBoundingClientRect()
            : view.coordsAtPos(match.range.to);
          coords = Object.freeze({
            left: rect.left,
            top: rect.top,
            bottom: block ? Math.min(rect.bottom, rect.top + 28) : rect.bottom,
            right: rect.right,
          });
        } catch {
          coords = Object.freeze({ left: 16, top: 16, bottom: 36, right: 16 });
        }

        let clampedIndex = items.length > 0
          ? Math.max(0, Math.min(pState?.activeIndex ?? 0, items.length - 1))
          : -1;
        if (items.length > 0) {
          const candidate = items[clampedIndex];
          if (candidate?.isEnabled && !candidate.isEnabled({ editor, state: view.state })) {
            clampedIndex = items.findIndex((item) => (
              !item.isEnabled || item.isEnabled({ editor, state: view.state })
            ));
          }
        }
        const nextActive: SlashCommandActiveState = Object.freeze({
          ...match,
          items,
          activeIndex: clampedIndex,
          coords,
        });
        activeState = nextActive;

        const maybeCleanup = renderer({
          state: nextActive,
          editor,
          select: executeItem,
          setActiveIndex,
          close: () => { closeMenu(true); },
        });
        if (typeof maybeCleanup === "function") {
          rendererCleanup = maybeCleanup;
        }

        if (!wasOpen) {
          wasOpen = true;
          options.onOpen?.(nextActive);
        }
      };

      const refreshView = () => {
        const view = attachedView;
        if (!view || view.isDestroyed) return;
        const tr = view.state.tr
          .setMeta(slashPluginKey, { enabled, refresh: true } satisfies SlashPluginMeta)
          .setMeta("addToHistory", false);
        view.dispatch(tr);
      };

      const commands: SlashCommandsCommands = {
        registerItem(item) {
          assertValidItem(item);
          dynamicItems.set(item.id, item);
          refreshView();
          return true;
        },
        registerItems(items) {
          for (const item of items) {
            assertValidItem(item);
          }
          for (const item of items) {
            dynamicItems.set(item.id, item);
          }
          refreshView();
          return true;
        },
        unregisterItem(id) {
          const removed = dynamicItems.delete(id);
          if (removed) {
            refreshView();
          }
          return removed;
        },
        open() {
          const view = attachedView;
          if (!enabled || !view || view.isDestroyed || !view.editable || view.composing) {
            return false;
          }
          const { selection } = view.state;
          if (!selection.empty || selection.$from.parent.type.name !== "paragraph") {
            return false;
          }
          const pState = slashPluginKey.getState(view.state);
          if (pState?.match) {
            const tr = view.state.tr
              .setMeta(slashPluginKey, { dismissedPos: null, activeIndex: 0 } satisfies SlashPluginMeta)
              .setMeta("addToHistory", false);
            view.dispatch(tr);
            view.focus();
            return true;
          }
          const prefix = allowInline && selection.$from.parentOffset > 0
            && !/\s$/u.test(selection.$from.parent.textBetween(0, selection.$from.parentOffset))
            ? ` ${trigger}`
            : trigger;
          if (!allowInline && selection.$from.parent.content.size > 0) {
            return false;
          }
          const tr = view.state.tr.insertText(prefix, selection.from, selection.to);
          tr.setMeta(slashPluginKey, { dismissedPos: null, activeIndex: 0 } satisfies SlashPluginMeta);
          view.dispatch(tr.scrollIntoView());
          view.focus();
          return true;
        },
        openAfterBlock(position) {
          const view = attachedView;
          if (!enabled || !view || view.isDestroyed || !view.editable || view.composing) return false;
          const target = insertionTarget(view.state, position);
          if (!target) return false;
          view.focus();
          const blockMenu = { blockPos: position, query: "", range: { from: target.at, to: target.at } };
          view.dispatch(view.state.tr
            .setMeta(slashPluginKey, { blockMenu, dismissedPos: null, activeIndex: 0 } satisfies SlashPluginMeta)
            .setMeta("addToHistory", false));
          return Boolean(activeState);
        },
        close: () => closeMenu(true),
        setEnabled(nextEnabled) {
          enabled = Boolean(nextEnabled);
          refreshView();
          return true;
        },
      };

      const stateApi: SlashCommandsState = {
        isOpen: () => Boolean(activeState),
        isEnabled: () => enabled,
        getActiveState: () => activeState,
        getItems: () => {
          if (!attachedEditor) return Object.freeze([]);
          return computeItems(attachedEditor, getState(), activeState?.query ?? "");
        },
      };

      let lastCompositionEndAt = 0;

      const handleSlashKeyDown = (view: EditorView, event: KeyboardEvent): boolean => {
        if (!activeState || !attachedEditor) return false;
        const { items, activeIndex } = activeState;
        const match = slashPluginKey.getState(view.state)?.match;
        if (match?.blockPos !== undefined && !event.defaultPrevented && !event.isComposing
          && !view.composing && !event.altKey && !event.metaKey && !event.ctrlKey
          && (event.key === "Backspace" || event.key === "Delete" || event.key.length === 1)) {
          event.preventDefault();
          if (event.key === "Delete") return true;
          const query = event.key === "Backspace" ? match.query.slice(0, -1) : (match.query + event.key).slice(0, 32);
          view.dispatch(view.state.tr
            .setMeta(slashPluginKey, { blockMenu: { ...match, query } } satisfies SlashPluginMeta)
            .setMeta("addToHistory", false));
          return true;
        }
        return handleAutocompleteMenuKeyDown(event, {
          isOpen: true,
          itemCount: items.length,
          pending: match?.blockPos !== undefined && activeIndex < 0,
          hasSelectableActiveItem: activeIndex >= 0,
          isComposing: view.composing,
          lastCompositionEndAt,
          onClose: () => {
            closeMenu(true);
          },
          onMove: (delta) => {
            setActiveIndex(stepActiveIndex(items, activeIndex, delta, attachedEditor!, view.state));
          },
          onSelect: () => {
            const chosen = items[Math.min(activeIndex, items.length - 1)];
            if (chosen) {
              executeItem(chosen);
            }
          },
        });
      };

      return {
        commands,
        state: stateApi,
        plugins: [{
          id: "slash-commands",
          create: () => new Plugin<SlashPluginInternalState>({
            key: slashPluginKey,
            state: {
              init() {
                return {
                  enabled,
                  dismissedPos: null,
                  match: null,
                  activeIndex: 0,
                };
              },
              apply(tr, prev, _oldState, newState) {
                const meta = tr.getMeta(slashPluginKey) as SlashPluginMeta | undefined;
                const nextEnabled = meta?.enabled ?? prev.enabled;
                const view = attachedView;
                // An explicit block menu has no trigger in the document. Never
                // carry its target across edits, selection changes or a reset.
                const blockMenu = meta && "blockMenu" in meta ? meta.blockMenu
                  : prev.match?.blockPos !== undefined && view?.editable && !tr.docChanged && !tr.selectionSet
                    ? prev.match
                    : null;
                const match = nextEnabled
                  ? blockMenu ?? detectFromEditorState(
                      newState,
                      view ? view.editable : true,
                      view ? view.composing : false,
                    )
                  : null;

                let dismissedPos = meta && "dismissedPos" in meta
                  ? (meta.dismissedPos ?? null)
                  : prev.dismissedPos;

                if (!match || (dismissedPos !== null && match.range.from !== dismissedPos)) {
                  dismissedPos = null;
                }

                const queryChanged =
                  prev.match?.query !== match?.query
                  || prev.match?.range.from !== match?.range.from;

                const activeIndex = typeof meta?.activeIndex === "number"
                  ? meta.activeIndex
                  : queryChanged
                    ? 0
                    : prev.activeIndex;

                return {
                  enabled: nextEnabled,
                  dismissedPos,
                  match,
                  activeIndex,
                };
              },
            },
            props: {
              decorations(editorState) {
                if (!placeholder || attachedView?.editable === false) return null;
                const pState = slashPluginKey.getState(editorState);
                if (
                  !pState
                  || !pState.enabled
                  || !pState.match
                  || pState.match.blockPos !== undefined
                  || pState.match.query.length > 0
                  || pState.dismissedPos === pState.match.range.from
                ) {
                  return null;
                }

                const widget = Decoration.widget(
                  pState.match.range.to,
                  () => {
                    const span = ownerDocument.createElement("span");
                    span.className = "mdw-slash-placeholder";
                    span.setAttribute("aria-hidden", "true");
                    span.setAttribute("contenteditable", "false");
                    span.textContent = placeholder;
                    return span;
                  },
                  { side: 1, key: "mdw-slash-placeholder" },
                );
                return DecorationSet.create(editorState.doc, [widget]);
              },
              handleKeyDown: handleSlashKeyDown,
              handleDOMEvents: {
                // Run before document-level navigation plugins (e.g. element
                // interaction ArrowUp/ArrowDown/Escape around managed blocks)
                // whenever the slash menu is visibly open.
                keydown: handleSlashKeyDown,
                // The original caret may be in a different block. Do not let
                // browser text input edit it while filtering a block menu.
                beforeinput(_view, event) {
                  if (activeState?.blockPos === undefined) return false;
                  event.preventDefault();
                  return true;
                },
                compositionend() {
                  lastCompositionEndAt = Date.now();
                  queueMicrotask(() => {
                    if (attachedView && !attachedView.isDestroyed) {
                      refreshView();
                    }
                  });
                  return false;
                },
                blur(_view, event) {
                  if (!activeState) return false;
                  const related = (event as FocusEvent).relatedTarget as Element | null;
                  if (related && typeof related.closest === "function" && related.closest(".mdw-slash-menu")) {
                    return false;
                  }
                  closeMenu(true);
                  return false;
                },
              },
            },
            view(editorView) {
              attachedView = editorView;
              return {
                update(view) {
                  renderCurrent(view);
                },
                destroy() {
                  rendererCleanup?.();
                  rendererCleanup = null;
                  activeState = null;
                  attachedView = null;
                },
              };
            },
          }),
        }],
        setup({ editor, view, lifecycle }) {
          attachedEditor = editor;
          attachedView = view;
          renderer = options.renderMenu ?? createDefaultSlashMenuRenderer({
            ownerDocument,
            hostElement: view.dom,
            portalRoot: options.portalRoot,
            ariaLabel,
            emptyMessage,
          });

          const ownerWindow = ownerDocument.defaultView;
          const handleScrollOrResize = (event: Event) => {
            if (!activeState || !attachedView || attachedView.isDestroyed) return;
            // Scrolling inside the slash menu itself must not re-render or reposition it.
            if (event.type === "scroll" && isEventInside(event, [], ".mdw-slash-menu")) {
              return;
            }
            renderCurrent(attachedView);
          };
          const handleOutsidePointer = (event: Event) => {
            if (!activeState) return;
            if (isEventInside(event, [view.dom], ".mdw-slash-menu")) {
              return;
            }
            closeMenu(true);
          };

          ownerWindow?.addEventListener("scroll", handleScrollOrResize, true);
          ownerWindow?.addEventListener("resize", handleScrollOrResize);
          ownerDocument.addEventListener("pointerdown", handleOutsidePointer, true);

          lifecycle.addCleanup(() => {
            ownerWindow?.removeEventListener("scroll", handleScrollOrResize, true);
            ownerWindow?.removeEventListener("resize", handleScrollOrResize);
            ownerDocument.removeEventListener("pointerdown", handleOutsidePointer, true);
            rendererCleanup?.();
            rendererCleanup = null;
            if (wasOpen) {
              wasOpen = false;
              options.onClose?.();
            }
            activeState = null;
            renderer = null;
            attachedEditor = null;
            attachedView = null;
          });
        },
      } satisfies MarkdownEditorExtensionRuntime<
        undefined,
        SlashCommandsCommands,
        SlashCommandsState
      >;
    },
  });
}
