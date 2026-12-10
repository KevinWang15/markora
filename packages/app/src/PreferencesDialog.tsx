import Settings from "@lucide/icons/icons/settings";
import { Dialog } from "./Dialog";
import {
  DEFAULT_PREFERENCES,
  type AppPreferences,
  type EditorFontPreference,
  type EditorLineHeightPreference,
  type EditorWidthPreference,
} from "./preferences";

function ToggleRow({
  checked,
  description,
  label,
  onChange,
}: Readonly<{
  checked: boolean;
  description: string;
  label: string;
  onChange: (checked: boolean) => void;
}>) {
  return <label className="app-pref-toggle">
    <span className="app-pref-copy">
      <strong>{label}</strong>
      <span>{description}</span>
    </span>
    <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />
  </label>;
}

function SegmentedRow<T extends string>({
  label,
  options,
  value,
  onChange,
}: Readonly<{
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
}>) {
  return <div className="app-pref-group">
    <span className="app-pref-label">{label}</span>
    <div className="app-pref-segmented" role="radiogroup" aria-label={label}>
      {options.map(([optionValue, optionLabel]) => (
        <button
          aria-checked={value === optionValue}
          className="app-pref-segment"
          key={optionValue}
          onClick={() => onChange(optionValue)}
          role="radio"
          type="button"
        >
          {optionLabel}
        </button>
      ))}
    </div>
  </div>;
}

export function PreferencesDialog({
  preferences,
  isNative,
  onChange,
  onClose,
}: Readonly<{
  preferences: AppPreferences;
  isNative: boolean;
  onChange: (next: AppPreferences) => void;
  onClose: () => void;
}>) {
  const update = <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) => {
    onChange({ ...preferences, [key]: value });
  };
  const hasChanges = (Object.keys(DEFAULT_PREFERENCES) as (keyof AppPreferences)[])
    .some(key => preferences[key] !== DEFAULT_PREFERENCES[key]);

  return <Dialog
    title="Preferences"
    message="Customize typography, writing aids, and document saving."
    variant="editor"
    icon={Settings}
    onCancel={onClose}
    content={<div className="app-preferences">
      <section aria-label="Appearance and layout">
        <h3>Typography &amp; Layout</h3>
        <SegmentedRow<EditorFontPreference>
          label="Font family"
          value={preferences.font}
          onChange={value => update("font", value)}
          options={[["theme", "Theme"], ["serif", "Serif"], ["sans", "Sans"], ["mono", "Mono"]]}
        />
        <SegmentedRow<EditorWidthPreference>
          label="Page width"
          value={preferences.width}
          onChange={value => update("width", value)}
          options={[["narrow", "Narrow"], ["balanced", "Balanced"], ["wide", "Wide"], ["full", "Full"]]}
        />
        <SegmentedRow<EditorLineHeightPreference>
          label="Line height"
          value={preferences.lineHeight}
          onChange={value => update("lineHeight", value)}
          options={[["compact", "Compact"], ["comfortable", "Comfortable"], ["relaxed", "Relaxed"]]}
        />
      </section>

      <section aria-label="Writing">
        <h3>Writing</h3>
        <ToggleRow
          label="Auto-pair brackets and Markdown"
          description="Automatically close (), [], {}, quotes, **bold**, and ~~strike~~, and wrap selections."
          checked={preferences.autoPairs}
          onChange={value => update("autoPairs", value)}
        />
        <ToggleRow
          label="Spell check"
          description="Highlight misspelled words while editing rich Markdown."
          checked={preferences.spellcheck}
          onChange={value => update("spellcheck", value)}
        />
        <ToggleRow
          label="Typewriter mode"
          description="Keep the active line centered vertically as you write."
          checked={preferences.typewriterMode}
          onChange={value => update("typewriterMode", value)}
        />
        <ToggleRow
          label="Dim other paragraphs in Focus mode"
          description="Keep only the current paragraph at full contrast while in Focus mode."
          checked={preferences.focusDim}
          onChange={value => update("focusDim", value)}
        />
      </section>

      <section aria-label="Files">
        <h3>Files</h3>
        <ToggleRow
          label="Auto-save"
          description={isNative
            ? "Save changes automatically after a brief pause when a file has a disk location."
            : "Available in the desktop app once a document is saved on disk."}
          checked={preferences.autoSave}
          onChange={value => update("autoSave", value)}
        />
      </section>
    </div>}
  >
    {hasChanges && (
      <button
        className="markora-dialog-button app-pref-reset"
        type="button"
        onClick={() => onChange(DEFAULT_PREFERENCES)}
      >
        Reset defaults
      </button>
    )}
    <button autoFocus className="markora-dialog-button markora-dialog-button-primary" type="button" onClick={onClose}>
      Done
    </button>
  </Dialog>;
}
