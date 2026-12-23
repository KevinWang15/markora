import type { MarkdownEditorAutoPair } from "markora";

export const PREFERENCES_KEY = "markora-app.preferences";

export type EditorFontPreference = "theme" | "serif" | "sans" | "mono";
export type EditorWidthPreference = "narrow" | "balanced" | "wide" | "full";
export type EditorLineHeightPreference = "compact" | "comfortable" | "relaxed";
export type ImageInsertMode = "path" | "copy-assets" | "custom-cli";

export type AppPreferences = Readonly<{
  font: EditorFontPreference;
  width: EditorWidthPreference;
  lineHeight: EditorLineHeightPreference;
  autoPairs: boolean;
  callouts: boolean;
  slashCommands: boolean;
  spellcheck: boolean;
  typewriterMode: boolean;
  focusDim: boolean;
  autoSave: boolean;
  restoreSession: boolean;
  imageMode: ImageInsertMode;
  imageUploaderCommand: string;
  pandocPath: string;
  pandocExtraArgs: string;
  checkUpdatesOnStartup: boolean;
}>;

export const DEFAULT_PREFERENCES: AppPreferences = Object.freeze({
  font: "theme",
  width: "balanced",
  lineHeight: "comfortable",
  autoPairs: true,
  callouts: true,
  slashCommands: true,
  spellcheck: true,
  typewriterMode: false,
  focusDim: true,
  autoSave: false,
  restoreSession: true,
  imageMode: "path",
  imageUploaderCommand: "",
  pandocPath: "",
  pandocExtraArgs: "",
  checkUpdatesOnStartup: true,
});

export const DEFAULT_AUTO_PAIRS: readonly MarkdownEditorAutoPair[] = Object.freeze([
  "parentheses",
  "square-brackets",
  "braces",
  "double-quotes",
  "single-quotes",
  "emphasis-asterisks",
  "strong-asterisks",
  "emphasis-underscores",
  "strong-underscores",
  "strikethrough",
]);

const VALID_FONTS = new Set<EditorFontPreference>(["theme", "serif", "sans", "mono"]);
const VALID_WIDTHS = new Set<EditorWidthPreference>(["narrow", "balanced", "wide", "full"]);
const VALID_LINE_HEIGHTS = new Set<EditorLineHeightPreference>(["compact", "comfortable", "relaxed"]);
const VALID_IMAGE_MODES = new Set<ImageInsertMode>(["path", "copy-assets", "custom-cli"]);

export function readStoredPreferences(storage: Pick<Storage, "getItem"> = localStorage): AppPreferences {
  try {
    const raw = storage.getItem(PREFERENCES_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<Record<keyof AppPreferences, unknown>>;
    if (!parsed || typeof parsed !== "object") return DEFAULT_PREFERENCES;
    return Object.freeze({
      font: VALID_FONTS.has(parsed.font as EditorFontPreference) ? (parsed.font as EditorFontPreference) : DEFAULT_PREFERENCES.font,
      width: VALID_WIDTHS.has(parsed.width as EditorWidthPreference) ? (parsed.width as EditorWidthPreference) : DEFAULT_PREFERENCES.width,
      lineHeight: VALID_LINE_HEIGHTS.has(parsed.lineHeight as EditorLineHeightPreference)
        ? (parsed.lineHeight as EditorLineHeightPreference) : DEFAULT_PREFERENCES.lineHeight,
      autoPairs: typeof parsed.autoPairs === "boolean" ? parsed.autoPairs : DEFAULT_PREFERENCES.autoPairs,
      callouts: typeof parsed.callouts === "boolean" ? parsed.callouts : DEFAULT_PREFERENCES.callouts,
      slashCommands: typeof parsed.slashCommands === "boolean" ? parsed.slashCommands : DEFAULT_PREFERENCES.slashCommands,
      spellcheck: typeof parsed.spellcheck === "boolean" ? parsed.spellcheck : DEFAULT_PREFERENCES.spellcheck,
      typewriterMode: typeof parsed.typewriterMode === "boolean" ? parsed.typewriterMode : DEFAULT_PREFERENCES.typewriterMode,
      focusDim: typeof parsed.focusDim === "boolean" ? parsed.focusDim : DEFAULT_PREFERENCES.focusDim,
      autoSave: typeof parsed.autoSave === "boolean" ? parsed.autoSave : DEFAULT_PREFERENCES.autoSave,
      restoreSession: typeof parsed.restoreSession === "boolean" ? parsed.restoreSession : DEFAULT_PREFERENCES.restoreSession,
      imageMode: VALID_IMAGE_MODES.has(parsed.imageMode as ImageInsertMode)
        ? (parsed.imageMode as ImageInsertMode) : DEFAULT_PREFERENCES.imageMode,
      imageUploaderCommand: typeof parsed.imageUploaderCommand === "string"
        ? parsed.imageUploaderCommand : DEFAULT_PREFERENCES.imageUploaderCommand,
      pandocPath: typeof parsed.pandocPath === "string"
        ? parsed.pandocPath : DEFAULT_PREFERENCES.pandocPath,
      pandocExtraArgs: typeof parsed.pandocExtraArgs === "string"
        ? parsed.pandocExtraArgs : DEFAULT_PREFERENCES.pandocExtraArgs,
      checkUpdatesOnStartup: typeof parsed.checkUpdatesOnStartup === "boolean"
        ? parsed.checkUpdatesOnStartup : DEFAULT_PREFERENCES.checkUpdatesOnStartup,
    });
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function storePreferences(
  preferences: AppPreferences,
  storage: Pick<Storage, "setItem" | "removeItem"> = localStorage,
) {
  try {
    const isDefault = (Object.keys(DEFAULT_PREFERENCES) as (keyof AppPreferences)[])
      .every(key => preferences[key] === DEFAULT_PREFERENCES[key]);
    if (isDefault) storage.removeItem(PREFERENCES_KEY);
    else storage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // Blocked storage keeps preferences for this session only.
  }
}

export const EDITOR_WIDTH_VALUES: Readonly<Record<EditorWidthPreference, string>> = Object.freeze({
  narrow: "680px",
  balanced: "800px",
  wide: "980px",
  full: "100%",
});

export const EDITOR_FONT_VALUES: Readonly<Record<Exclude<EditorFontPreference, "theme">, string>> = Object.freeze({
  serif: 'ui-serif, Georgia, Cambria, "Times New Roman", serif',
  sans: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: '"SFMono-Regular", Consolas, "Liberation Mono", ui-monospace, monospace',
});

export const EDITOR_LINE_HEIGHT_VALUES: Readonly<Record<EditorLineHeightPreference, string>> = Object.freeze({
  compact: "1.55",
  comfortable: "1.72",
  relaxed: "1.92",
});
