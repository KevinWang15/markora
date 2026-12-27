import type { MarkdownEditor } from "../editorApi";

export type MentionItem = Readonly<{
  /** Stable unique identifier (user ID, slug, etc.). */
  id: string;
  /** Handle inserted after `@` (e.g. `"ada"` -> `@ada`). Defaults to normalized `id` / `label`. */
  handle?: string;
  /** Human-readable display label (e.g. `"Ada Lovelace"`). */
  label: string;
  /** Optional subtitle shown in the picker (role, team, email). */
  description?: string;
  /** Optional safe accent color (hex/rgb/hsl) for avatar/pill styling. */
  color?: string;
  /** Optional safe `https://` or `http://` avatar URL. */
  avatarUrl?: string;
  /** Extra search terms matched when filtering. */
  keywords?: readonly string[];
  /** Optional host metadata preserved on selection & click events. */
  metadata?: Readonly<Record<string, unknown>>;
}>;

/** Only autocomplete searches. Rendering existing mentions never initiates a provider search. */
export type MentionProvider = Readonly<{
  /** Return ranked candidates. The picker limits the result count without re-filtering. */
  search(query: string, signal: AbortSignal): readonly MentionItem[] | Promise<readonly MentionItem[]>;
  /** Synchronous metadata lookup for existing handles, e.g. from a local cache. */
  resolve?(handle: string): MentionItem | null;
  emptyMessage?: string | null;
  errorMessage?: string;
}>;

export type MentionSource =
  | MentionProvider
  | readonly MentionItem[]
  | ((query: string) => readonly MentionItem[] | Promise<readonly MentionItem[]>);

export type MentionRange = Readonly<{
  from: number;
  to: number;
}>;

export type MentionCoords = Readonly<{
  left: number;
  top: number;
  bottom: number;
  right: number;
}>;

export type MentionActiveState = Readonly<{
  trigger: string;
  query: string;
  range: MentionRange;
  items: readonly MentionItem[];
  loading: boolean;
  /** Status text for an empty result or failed search. */
  message?: string;
  activeIndex: number;
  coords: MentionCoords;
}>;

export type MentionMenuRenderer = (
  props: Readonly<{
    state: MentionActiveState | null;
    select: (item: MentionItem) => void;
    setActiveIndex: (index: number) => void;
    close: () => void;
  }>,
) => void | (() => void);

export type MentionClickEvent = Readonly<{
  id: string;
  handle: string;
  label: string;
  item: MentionItem | null;
  nativeEvent: MouseEvent;
}>;

export type DocumentMention = Readonly<{
  id: string;
  handle: string;
  label: string;
  from: number;
  to: number;
}>;

export type MentionsExtensionOptions = Readonly<{
  /** Static items, a search function, or an abortable provider. */
  items: MentionSource;
  /** Trigger character. Default: `"@"`. */
  trigger?: string;
  /** Maximum results shown in the floating menu. Default: `8`. */
  maxResults?: number;
  /** Insert a trailing space after inserting a mention. Default: `true`. */
  insertSpace?: boolean;
  /** Text shown when no candidates match. Pass `null` (default) to hide the menu when empty. */
  emptyMessage?: string | null;
  /** Portal container for the floating menu. Defaults to ShadowRoot or `document.body`. */
  portalRoot?: HTMLElement | ShadowRoot;
  /** Headless hook to render custom floating mention picker UI. */
  renderMenu?: MentionMenuRenderer;
  /** Initial enabled state. Default: `true`. */
  enabled?: boolean;
  /** Accessible listbox label. Default: `"Mentions"`. */
  ariaLabel?: string;
  onSelect?: (item: MentionItem, context: Readonly<{ editor: MarkdownEditor }>) => void;
  onMentionClick?: (event: MentionClickEvent) => void;
  onOpen?: (state: MentionActiveState) => void;
  onClose?: () => void;
}>;

export type MentionsCommands = Readonly<{
  /** Replace the mention candidate source dynamically at runtime. */
  setItems(source: MentionSource): boolean;
  /** Programmatically insert a mention node at the current selection. */
  insertMention(item: MentionItem): boolean;
  /** Dismiss any currently open mention autocomplete menu. */
  close(): boolean;
  /** Enable or disable `@` mention autocomplete without recreating the editor. */
  setEnabled(enabled: boolean): boolean;
}>;

export type MentionsState = Readonly<{
  isOpen(): boolean;
  isEnabled(): boolean;
  getActiveState(): MentionActiveState | null;
  getMentionsInDoc(): readonly DocumentMention[];
}>;

export type MentionQueryMatch = Readonly<{
  query: string;
  triggerLength: number;
}>;

export const DEFAULT_MENTION_TRIGGER = "@";

const SAFE_COLOR_RE =
  /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*(?:\d+(?:\.\d+)?%?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%?)(?:\s*(?:,|\/)\s*(?:\d+(?:\.\d+)?%?|\.\d+))?\s*\)|hsla?\(\s*(?:\d+(?:\.\d+)?(?:deg)?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%)(?:\s*(?:,|\/)\s*(?:\d+(?:\.\d+)?%?|\.\d+))?\s*\))$/i;

export function sanitizeMentionColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : null;
}

export function sanitizeMentionAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

/** Normalize a mention item into a clean `@handle` token (alphanumeric, `_`, `-`, `.`). */
export function resolveMentionHandle(item: Pick<MentionItem, "id" | "handle" | "label">): string {
  const candidate = (item.handle ?? item.id ?? item.label ?? "").trim().replace(/^@+/, "");
  const cleaned = candidate
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .replace(/^[._-]+/g, "")
    .slice(0, 64)
    .replace(/\.+$/g, "");
  return cleaned || "user";
}

/** Keep Markdown, rich comment bodies and text extraction on the same token grammar. */
const MENTION_HANDLE = /[a-zA-Z0-9](?:[a-zA-Z0-9._-]{0,62}[a-zA-Z0-9_-])?/;
export const MENTION_HANDLE_START = new RegExp("^(" + MENTION_HANDLE.source + ")");
export const MENTION_BEFORE = /[\s([{"'*_~\u2014\u2013\u201c\u2018\uff08\uff0c\u3002\u3001:,;]/u;
export const MENTION_AFTER = /[\s)\]}"'*_~.,;:!?\u2014\u2013\u201d\u2019\uff09\uff0c\u3002\u3001\uff1a\uff1b\uff01\uff1f]/u;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
}

/**
 * Detect an active `@query` mention trigger immediately before the caret.
 * Requires start-of-string, whitespace, or opening punctuation before the
 * trigger so email addresses (`me@ke.wang`) never accidentally trigger.
 */
export function detectMentionQuery(
  textBeforeCaret: string,
  trigger = DEFAULT_MENTION_TRIGGER,
): MentionQueryMatch | null {
  if (!trigger) return null;
  const escaped = escapeRegex(trigger);
  const pattern = new RegExp(
    `(?:^|${MENTION_BEFORE.source})(${escaped}([\\p{L}\\p{M}\\p{N}._-]{0,64}))$`,
    "u",
  );
  const match = pattern.exec(textBeforeCaret);
  if (!match) return null;
  return {
    query: match[2] ?? "",
    triggerLength: match[1]!.length,
  };
}

/**
 * Extract unique mentioned handles from arbitrary text (such as a comment body).
 * Strips inline code spans first so `` `@ada` `` never falsely notifies, and
 * never matches email addresses (`user@example.com`) or scoped packages (`@scope/pkg`).
 */
export function extractMentionsFromText(
  text: string,
  trigger = DEFAULT_MENTION_TRIGGER,
): readonly string[] {
  if (!text || !trigger) return Object.freeze([]);
  // Ignore inline code spans so literal code examples like `` `@ada` `` don't trigger notifications.
  const withoutCode = text.replace(/`[^`\n]+`/g, " ");
  const escaped = escapeRegex(trigger);
  const regex = new RegExp(
    `(?:^|${MENTION_BEFORE.source})(${escaped}(${MENTION_HANDLE.source}))(?=$|${MENTION_AFTER.source})`,
    "gu",
  );
  const seen = new Set<string>();
  const handles: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(withoutCode)) !== null) {
    const handle = match[2];
    if (!handle) continue;
    const key = handle.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      handles.push(handle);
    }
  }
  return Object.freeze(handles);
}

/** Filter and rank mention items by handle, label, id, keywords, and description. */
export function filterMentions(
  query: string,
  items: readonly MentionItem[],
  maxResults = 8,
): readonly MentionItem[] {
  const limit = Math.max(1, maxResults);
  const q = query.trim().toLowerCase();
  if (!q) {
    return Object.freeze(items.slice(0, limit));
  }

  const scored: Array<{ item: MentionItem; score: number; index: number }> = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    const handle = resolveMentionHandle(item).toLowerCase();
    const label = item.label.toLowerCase();
    const id = item.id.toLowerCase();
    const desc = (item.description ?? "").toLowerCase();
    const keywords = (item.keywords ?? []).join(" ").toLowerCase();

    let score = 0;
    if (handle === q || id === q || label === q) score = 120;
    else if (handle.startsWith(q)) score = 105;
    else if (label.startsWith(q)) score = 95;
    else if (label.split(/\s+/u).some((w) => w.startsWith(q))) score = 85;
    else if (keywords.split(/\s+/u).some((w) => w.startsWith(q))) score = 75;
    else if (handle.includes(q)) score = 60;
    else if (label.includes(q)) score = 50;
    else if (desc.includes(q)) score = 25;

    if (score > 0) {
      scored.push({ item, score, index });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return Object.freeze(scored.slice(0, limit).map((s) => s.item));
}

/** Resolve a mention item by handle from a static array or synchronous resolver (case-insensitive). */
export function findMentionByHandle(
  items: MentionSource | undefined,
  handle: string,
): MentionItem | null {
  if (!items || !handle) return null;
  const target = handle.trim().replace(/^@+/, "").toLowerCase();
  let list: readonly MentionItem[] | null = null;
  if (Array.isArray(items)) {
    list = items;
  } else if ("search" in items) {
    return items.resolve?.(target) ?? null;
  } else if (typeof items === "function") {
    try {
      const res = items(target);
      if (Array.isArray(res)) {
        list = res;
      } else {
        // An asynchronous search cannot provide a synchronous match.
        void Promise.resolve(res).catch(() => {});
      }
    } catch {
      return null;
    }
  }
  if (!list) return null;
  for (const item of list) {
    if (resolveMentionHandle(item).toLowerCase() === target || item.id.toLowerCase() === target) {
      return item;
    }
  }
  return null;
}
