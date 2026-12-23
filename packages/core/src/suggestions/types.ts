import type { MarkdownEditor } from "../editorApi";

export type SuggestionAuthor = Readonly<{
  id?: string;
  name: string;
  color?: string;
}>;

export type SuggestionMode = "editing" | "suggesting";

export type SuggestionKind = "insert" | "delete" | "replace";

export type SuggestionMarkdownMode = "original" | "accepted";

export type SuggestionSpan = Readonly<{
  from: number;
  to: number;
  kind: "insert" | "delete";
  text: string;
}>;

export type SuggestionRecord = Readonly<{
  id: string;
  kind: SuggestionKind;
  author: SuggestionAuthor;
  createdAt: number;
  insertedText: string;
  deletedText: string;
  from: number;
  to: number;
  spans: readonly SuggestionSpan[];
}>;

export type SuggestionsStateSnapshot = Readonly<{
  mode: SuggestionMode;
  suggestions: readonly SuggestionRecord[];
  activeSuggestionId: string | null;
  hoveredSuggestionId: string | null;
}>;

export type SuggestionPopoverRect = Readonly<{
  left: number;
  top: number;
  right: number;
  bottom: number;
}>;

export type SuggestionsPopoverRenderer = (
  props: Readonly<{
    suggestion: SuggestionRecord | null;
    rect: SuggestionPopoverRect | null;
    editor: MarkdownEditor;
    editable: boolean;
    accept: (id: string) => boolean;
    reject: (id: string) => boolean;
    dismiss: () => void;
  }>,
) => void | (() => void);

export type SuggestionsExtensionOptions = Readonly<{
  /** Initial editing/suggesting mode. Default: `"editing"`. */
  initialMode?: SuggestionMode;
  /** Author stamped on newly created insertions/deletions. */
  currentUser?: SuggestionAuthor | (() => SuggestionAuthor);
  /**
   * How `editor.getMarkdown()` serializes unaccepted suggestions:
   * - `"original"` (default): strips unaccepted insertions and keeps deleted text
   *   so canonical Markdown stays completely clean until changes are accepted.
   * - `"accepted"`: previews Markdown with all pending suggestions applied.
   */
  markdownMode?: SuggestionMarkdownMode;
  /** Show the built-in floating Accept/Reject popover when clicking a suggestion. Default: `true`. */
  popover?: boolean;
  /** Custom headless renderer for the click-to-inspect suggestion popover. */
  renderPopover?: SuggestionsPopoverRenderer;
  /** Portal container for floating popovers. Defaults to ShadowRoot or `document.body`. */
  portalRoot?: HTMLElement | ShadowRoot;
  onModeChange?: (mode: SuggestionMode) => void;
  onSuggestionsChange?: (suggestions: readonly SuggestionRecord[]) => void;
  onSuggestionAccept?: (suggestion: SuggestionRecord) => void;
  onSuggestionReject?: (suggestion: SuggestionRecord) => void;
}>;

export type SuggestEditOptions = Readonly<{
  id?: string;
  author?: SuggestionAuthor;
  createdAt?: number;
}>;

export type SuggestionsCommands = Readonly<{
  setMode(mode: SuggestionMode): boolean;
  toggleMode(): boolean;
  suggestInsert(
    text: string,
    options?: SuggestEditOptions & Readonly<{ pos?: number }>,
  ): boolean;
  suggestDelete(from: number, to: number, options?: SuggestEditOptions): boolean;
  suggestReplace(
    from: number,
    to: number,
    text: string,
    options?: SuggestEditOptions,
  ): boolean;
  acceptSuggestion(id: string): boolean;
  rejectSuggestion(id: string): boolean;
  acceptAll(): boolean;
  rejectAll(): boolean;
  setActiveSuggestion(id: string | null): boolean;
  setHoveredSuggestion(id: string | null): boolean;
  scrollToSuggestion(id: string): boolean;
}>;

export type SuggestionsState = Readonly<{
  getMode(): SuggestionMode;
  isSuggesting(): boolean;
  getSuggestions(): readonly SuggestionRecord[];
  getSuggestion(id: string): SuggestionRecord | null;
  getActiveSuggestionId(): string | null;
  getHoveredSuggestionId(): string | null;
  getMarkdown(mode?: SuggestionMarkdownMode): string;
  subscribe(listener: (snapshot: SuggestionsStateSnapshot) => void): () => void;
}>;

const SAFE_COLOR_RE =
  /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*(?:\d+(?:\.\d+)?%?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%?)(?:\s*(?:,|\/)\s*(?:\d+(?:\.\d+)?%?|\.\d+))?\s*\)|hsla?\(\s*(?:\d+(?:\.\d+)?(?:deg)?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%)(?:\s*(?:,|\/)\s*(?:\d+(?:\.\d+)?%?|\.\d+))?\s*\))$/i;

export function sanitizeSuggestionColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : null;
}

export function normalizeSuggestionAuthor(
  raw: SuggestionAuthor | undefined,
  fallback: SuggestionAuthor,
): SuggestionAuthor {
  const name = typeof raw?.name === "string" && raw.name.trim()
    ? raw.name.trim()
    : fallback.name;
  const id = typeof raw?.id === "string" && raw.id.trim() ? raw.id.trim() : fallback.id;
  const color = sanitizeSuggestionColor(raw?.color) ?? sanitizeSuggestionColor(fallback.color) ?? undefined;
  return Object.freeze({
    ...(id ? { id } : {}),
    name,
    ...(color ? { color } : {}),
  });
}

let suggestionIdSeq = 0;

export function createSuggestionId(prefix = "sug"): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return `${prefix}_${cryptoObj.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }
  suggestionIdSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${suggestionIdSeq.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
