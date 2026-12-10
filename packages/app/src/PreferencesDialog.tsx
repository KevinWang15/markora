import { useEffect, useRef, useState } from "react";
import Check from "@lucide/icons/icons/check";
import CircleAlert from "@lucide/icons/icons/circle-alert";
import ImagePlus from "@lucide/icons/icons/image-plus";
import Minus from "@lucide/icons/icons/minus";
import Plus from "@lucide/icons/icons/plus";
import Settings from "@lucide/icons/icons/settings";
import SlidersHorizontal from "@lucide/icons/icons/sliders-horizontal";
import type { NativeTestUploaderResult } from "./desktop";
import { Icon } from "./Icon";
import { WindowDialog } from "./WindowDialog";
import {
  DEFAULT_PREFERENCES,
  type AppPreferences,
  type EditorFontPreference,
  type EditorLineHeightPreference,
  type EditorWidthPreference,
  type ImageInsertMode,
} from "./preferences";

export type PreferencesTab = "editor" | "images";

type ImageModeOption = Readonly<{
  value: ImageInsertMode;
  title: string;
  badge?: string;
  description: string;
}>;

const IMAGE_MODE_OPTIONS: readonly ImageModeOption[] = Object.freeze([
  {
    value: "path",
    title: "Local path",
    badge: "Default",
    description: "Relative paths inside the document folder, or file:// URLs. Never base64.",
  },
  {
    value: "copy-assets",
    title: "Copy to .assets",
    description: "Copy images into <document>.assets/ beside the saved Markdown file.",
  },
  {
    value: "custom-cli",
    title: "Custom CLI",
    description: "Upload in the background with a live preview overlay and JSONL status.",
  },
]);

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
    <input
      className="app-switch"
      type="checkbox"
      checked={checked}
      onChange={event => onChange(event.target.checked)}
    />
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
  zoom = 1,
  minZoom = 0.6,
  maxZoom = 2,
  onZoomStep,
  onZoomReset,
  isNative,
  themeId,
  initialTab = "editor",
  focusToken = 0,
  onChange,
  onTestUploader,
  onClose,
}: Readonly<{
  preferences: AppPreferences;
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  onZoomStep?: (direction: 1 | -1) => void;
  onZoomReset?: () => void;
  isNative: boolean;
  themeId: string;
  initialTab?: PreferencesTab;
  focusToken?: number;
  onChange: (next: AppPreferences) => void;
  onTestUploader?: (commandTemplate: string) => Promise<NativeTestUploaderResult>;
  onClose: () => void;
}>) {
  const [activeTab, setActiveTab] = useState<PreferencesTab>(initialTab);
  const [testingUploader, setTestingUploader] = useState(false);
  const [uploaderTest, setUploaderTest] = useState<NativeTestUploaderResult | null>(null);
  const commandInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, focusToken]);

  useEffect(() => {
    if (activeTab === "images" && preferences.imageMode === "custom-cli" && initialTab === "images") {
      commandInputRef.current?.focus();
    }
  }, [activeTab, initialTab, focusToken, preferences.imageMode]);

  const update = <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) => {
    if (key === "imageMode" || key === "imageUploaderCommand") setUploaderTest(null);
    onChange({ ...preferences, [key]: value });
  };
  const hasChanges = zoom !== 1 || (Object.keys(DEFAULT_PREFERENCES) as (keyof AppPreferences)[])
    .some(key => preferences[key] !== DEFAULT_PREFERENCES[key]);

  const handleTestUploader = async () => {
    if (!onTestUploader || testingUploader || !preferences.imageUploaderCommand.trim()) return;
    setTestingUploader(true);
    setUploaderTest(null);
    try {
      setUploaderTest(await onTestUploader(preferences.imageUploaderCommand));
    } catch (cause) {
      setUploaderTest({ ok: false, error: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setTestingUploader(false);
    }
  };

  return <WindowDialog
    windowName="markora-window:preferences"
    windowTitle="Preferences — Markora"
    themeId={themeId}
    focusToken={focusToken}
    initialFocus={initialTab === "images" ? commandInputRef : undefined}
    title="Preferences"
    message="Customize typography, writing aids, image handling, and document saving."
    icon={Settings}
    onCancel={onClose}
    content={<div className="app-preferences">
      <div
        className="app-pref-tabs"
        role="tablist"
        aria-label="Preference categories"
        onKeyDown={event => {
          if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            event.preventDefault();
            setActiveTab(tab => (tab === "editor" ? "images" : "editor"));
          }
        }}
      >
        <button
          aria-selected={activeTab === "editor"}
          className="app-pref-tab"
          onClick={() => setActiveTab("editor")}
          role="tab"
          type="button"
        >
          <Icon icon={SlidersHorizontal} size={14} /> Editor &amp; Files
        </button>
        <button
          aria-selected={activeTab === "images"}
          className="app-pref-tab"
          onClick={() => setActiveTab("images")}
          role="tab"
          type="button"
        >
          <Icon icon={ImagePlus} size={14} /> Images
        </button>
      </div>

      {activeTab === "editor" ? (
        <div className="app-pref-panel" role="tabpanel" aria-label="Editor and files preferences">
          <section aria-label="Appearance and layout">
            <h3>Typography &amp; Layout</h3>
            <div className="app-pref-card">
              <SegmentedRow<EditorFontPreference>
                label="Font family"
                value={preferences.font}
                onChange={value => update("font", value)}
                options={[["theme", "Theme"], ["serif", "Serif"], ["sans", "Sans"], ["mono", "Mono"]]}
              />
              {onZoomStep && (
                <div className="app-pref-group">
                  <span className="app-pref-label">Font size</span>
                  <div className="app-pref-stepper" role="group" aria-label="Font size">
                    <button
                      aria-label="Decrease font size"
                      className="app-pref-step-button"
                      disabled={zoom <= minZoom + 0.001}
                      onClick={() => onZoomStep(-1)}
                      title="Decrease font size"
                      type="button"
                    >
                      <Icon icon={Minus} size={13} />
                    </button>
                    <button
                      aria-label="Reset font size"
                      className="app-pref-step-value"
                      disabled={Math.abs(zoom - 1) < 0.001}
                      onClick={() => onZoomReset?.()}
                      title="Click to reset to 100%"
                      type="button"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      aria-label="Increase font size"
                      className="app-pref-step-button"
                      disabled={zoom >= maxZoom - 0.001}
                      onClick={() => onZoomStep(1)}
                      title="Increase font size"
                      type="button"
                    >
                      <Icon icon={Plus} size={13} />
                    </button>
                  </div>
                </div>
              )}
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
            </div>
          </section>

          <section aria-label="Writing">
            <h3>Writing</h3>
            <div className="app-pref-card">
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
            </div>
          </section>

          <section aria-label="Files">
            <h3>Files</h3>
            <div className="app-pref-card">
              <ToggleRow
                label="Auto-save"
                description={isNative
                  ? "Save changes automatically after a brief pause when a file has a disk location."
                  : "Available in the desktop app once a document is saved on disk."}
                checked={preferences.autoSave}
                onChange={value => update("autoSave", value)}
              />
            </div>
          </section>
        </div>
      ) : (
        <div className="app-pref-panel" role="tabpanel" aria-label="Image preferences">
          <section aria-label="Images">
            <h3>When inserting or pasting images</h3>
            <div className="app-pref-mode-list" role="radiogroup" aria-label="Insert images as">
              {IMAGE_MODE_OPTIONS.map(option => (
                <button
                  aria-checked={preferences.imageMode === option.value}
                  className="app-pref-mode-card"
                  key={option.value}
                  onClick={() => update("imageMode", option.value)}
                  role="radio"
                  type="button"
                >
                  <span className="app-pref-mode-head">
                    <span className="app-pref-mode-dot" aria-hidden="true" />
                    <span className="app-pref-mode-title">{option.title}</span>
                    {option.badge && <span className="app-pref-mode-badge">{option.badge}</span>}
                  </span>
                  <span className="app-pref-mode-desc">{option.description}</span>
                </button>
              ))}
            </div>

            {preferences.imageMode !== "custom-cli" && (
              <p className="app-pref-mode-note">
                Clipboard screenshots (which have no original path on disk) are saved as PNG files in{" "}
                <code>{"<document>.assets/"}</code> for saved documents or Markora’s app data folder when unsaved.
              </p>
            )}

            {preferences.imageMode === "custom-cli" && (
              <div className="app-pref-uploader">
                <div className="app-field">
                  <label className="app-field-label" htmlFor="app-pref-uploader-command">
                    Uploader command
                  </label>
                  <div className="app-control-row">
                    <input
                      ref={commandInputRef}
                      aria-label="Image uploader command"
                      autoComplete="off"
                      className="app-input app-input-mono"
                      id="app-pref-uploader-command"
                      onChange={event => update("imageUploaderCommand", event.target.value)}
                      onKeyDown={event => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void handleTestUploader();
                        }
                      }}
                      placeholder="e.g. my-uploader --file {file}"
                      spellCheck={false}
                      type="text"
                      value={preferences.imageUploaderCommand}
                    />
                    {onTestUploader && (
                      <button
                        className="markora-dialog-button"
                        disabled={!isNative || testingUploader || !preferences.imageUploaderCommand.trim()}
                        onClick={() => { void handleTestUploader(); }}
                        type="button"
                      >
                        {testingUploader ? "Testing…" : "Test"}
                      </button>
                    )}
                  </div>
                </div>

                {uploaderTest && (
                  <p className="app-pref-test-status" data-state={uploaderTest.ok ? "ok" : "error"} role="status">
                    <Icon icon={uploaderTest.ok ? Check : CircleAlert} size={15} />
                    <span>
                      {uploaderTest.ok
                        ? `Uploaded → ${uploaderTest.url}${uploaderTest.progressSteps > 0 ? ` (${uploaderTest.progressSteps} progress ${uploaderTest.progressSteps === 1 ? "update" : "updates"})` : ""}`
                        : uploaderTest.error}
                    </span>
                  </p>
                )}

                <div className="app-pref-protocol">
                  <p className="app-pref-protocol-summary">
                    Pass <code>{"{file}"}</code> where the image path belongs (otherwise appended last).
                    Env vars: <code>MARKORA_IMAGE_PATH</code>, <code>MARKORA_FILE_NAME</code>, <code>MARKORA_DOCUMENT_PATH</code>.
                  </p>
                  <dl className="app-pref-protocol-list">
                    <div>
                      <dt>Progress</dt>
                      <dd><code>{'{"type":"progress","progress":0.45}'}</code></dd>
                    </div>
                    <div>
                      <dt>Result</dt>
                      <dd><code>{'{"type":"result","url":"https://cdn.example.com/pic.png"}'}</code></dd>
                    </div>
                    <div>
                      <dt>Error</dt>
                      <dd><code>{'{"type":"error","message":"Upload failed"}'}</code></dd>
                    </div>
                  </dl>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>}
  >
    {hasChanges && (
      <button
        className="markora-dialog-button app-pref-reset"
        type="button"
        onClick={() => {
          setUploaderTest(null);
          onChange(DEFAULT_PREFERENCES);
          onZoomReset?.();
        }}
      >
        Reset defaults
      </button>
    )}
    <button autoFocus={!isNative && initialTab !== "images"} className="markora-dialog-button markora-dialog-button-primary" type="button" onClick={onClose}>
      Done
    </button>
  </WindowDialog>;
}
