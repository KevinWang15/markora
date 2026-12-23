import { useEffect, useRef, useState } from "react";
import Check from "@lucide/icons/icons/check";
import CircleAlert from "@lucide/icons/icons/circle-alert";
import Download from "@lucide/icons/icons/download";
import ExternalLink from "@lucide/icons/icons/external-link";
import FolderOpen from "@lucide/icons/icons/folder-open";
import ImagePlus from "@lucide/icons/icons/image-plus";
import Minus from "@lucide/icons/icons/minus";
import Package from "@lucide/icons/icons/package";
import Plus from "@lucide/icons/icons/plus";
import RefreshCw from "@lucide/icons/icons/refresh-cw";
import Settings from "@lucide/icons/icons/settings";
import SlidersHorizontal from "@lucide/icons/icons/sliders-horizontal";
import X from "@lucide/icons/icons/x";
import type {
  FileAssociationStatus,
  NativeTestUploaderResult,
  PandocDetectResult,
  UpdateCheckResult,
  UserThemeDefinition,
} from "./desktop";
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

export type PreferencesTab = "editor" | "images" | "export";

const TAB_ORDER: readonly PreferencesTab[] = ["editor", "images", "export"];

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
  appVersion = "0.0.0",
  themeId,
  userThemes = [],
  userThemesDir = "",
  onOpenThemesFolder,
  onReloadUserThemes,
  onSelectTheme,
  initialTab = "editor",
  focusToken = 0,
  onChange,
  onTestUploader,
  onDetectPandoc,
  onOpenExternal,
  onListDictionaryWords,
  onAddDictionaryWord,
  onRemoveDictionaryWord,
  onSubscribeDictionary,
  updateResult,
  checkingUpdates = false,
  onCheckUpdates,
  fileAssociationStatus,
  onRegisterFileAssociations,
  onUnregisterFileAssociations,
  onClose,
}: Readonly<{
  preferences: AppPreferences;
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  onZoomStep?: (direction: 1 | -1) => void;
  onZoomReset?: () => void;
  isNative: boolean;
  appVersion?: string;
  themeId: string;
  userThemes?: readonly UserThemeDefinition[];
  userThemesDir?: string;
  onOpenThemesFolder?: () => void;
  onReloadUserThemes?: () => void;
  onSelectTheme?: (id: string) => void;
  initialTab?: PreferencesTab;
  focusToken?: number;
  onChange: (next: AppPreferences) => void;
  onTestUploader?: (commandTemplate: string) => Promise<NativeTestUploaderResult>;
  onDetectPandoc?: (customPath?: string) => Promise<PandocDetectResult>;
  onOpenExternal?: (url: string) => void;
  onListDictionaryWords?: () => Promise<string[]>;
  onAddDictionaryWord?: (word: string) => Promise<string[]>;
  onRemoveDictionaryWord?: (word: string) => Promise<string[]>;
  onSubscribeDictionary?: (listener: (words: string[]) => void) => () => void;
  updateResult?: UpdateCheckResult | null;
  checkingUpdates?: boolean;
  onCheckUpdates?: () => void;
  fileAssociationStatus?: FileAssociationStatus | null;
  onRegisterFileAssociations?: () => Promise<void>;
  onUnregisterFileAssociations?: () => Promise<void>;
  onClose: () => void;
}>) {
  const [activeTab, setActiveTab] = useState<PreferencesTab>(initialTab);
  const [testingUploader, setTestingUploader] = useState(false);
  const [uploaderTest, setUploaderTest] = useState<NativeTestUploaderResult | null>(null);
  const [detectingPandoc, setDetectingPandoc] = useState(false);
  const [pandocStatus, setPandocStatus] = useState<PandocDetectResult | null>(null);
  const [updatingAssoc, setUpdatingAssoc] = useState(false);
  const [dictWords, setDictWords] = useState<string[]>([]);
  const [dictLoading, setDictLoading] = useState(false);
  const [dictInput, setDictInput] = useState("");
  const [dictBusy, setDictBusy] = useState(false);
  const commandInputRef = useRef<HTMLInputElement>(null);
  const pandocInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, focusToken]);

  const listDictRef = useRef(onListDictionaryWords);
  listDictRef.current = onListDictionaryWords;
  const subscribeDictRef = useRef(onSubscribeDictionary);
  subscribeDictRef.current = onSubscribeDictionary;
  const hasDictionaryApi = Boolean(onListDictionaryWords);

  useEffect(() => {
    if (!isNative || !preferences.spellcheck || !hasDictionaryApi) return;
    let cancelled = false;
    setDictLoading(true);
    void listDictRef.current?.()
      .then(words => { if (!cancelled) setDictWords(words); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setDictLoading(false); });
    const unsubscribe = subscribeDictRef.current?.((words) => {
      if (!cancelled) setDictWords(words);
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [isNative, preferences.spellcheck, focusToken, hasDictionaryApi]);

  useEffect(() => {
    if (activeTab === "images" && preferences.imageMode === "custom-cli" && initialTab === "images") {
      commandInputRef.current?.focus();
    }
  }, [activeTab, initialTab, focusToken, preferences.imageMode]);

  useEffect(() => {
    if (activeTab !== "export" || !isNative || !onDetectPandoc) return;
    let cancelled = false;
    setDetectingPandoc(true);
    void onDetectPandoc(preferences.pandocPath || undefined)
      .then(result => { if (!cancelled) setPandocStatus(result); })
      .catch(cause => {
        if (!cancelled) {
          setPandocStatus({ available: false, error: cause instanceof Error ? cause.message : String(cause) });
        }
      })
      .finally(() => { if (!cancelled) setDetectingPandoc(false); });
    return () => { cancelled = true; };
  }, [activeTab, isNative, onDetectPandoc]);

  const update = <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) => {
    if (key === "imageMode" || key === "imageUploaderCommand") setUploaderTest(null);
    if (key === "pandocPath") setPandocStatus(null);
    onChange({ ...preferences, [key]: value });
  };
  const hasChanges = zoom !== 1 || (Object.keys(DEFAULT_PREFERENCES) as (keyof AppPreferences)[])
    .some(key => preferences[key] !== DEFAULT_PREFERENCES[key]);

  const trimmedDictWord = dictInput.trim();
  const canAddDictWord = Boolean(trimmedDictWord) && !/\s/u.test(trimmedDictWord) && !dictBusy;

  const handleAddDictionaryWord = async () => {
    if (!onAddDictionaryWord || !canAddDictWord) return;
    setDictBusy(true);
    try {
      const next = await onAddDictionaryWord(trimmedDictWord);
      setDictWords(next);
      setDictInput("");
    } finally {
      setDictBusy(false);
    }
  };

  const handleRemoveDictionaryWord = async (word: string) => {
    if (!onRemoveDictionaryWord || dictBusy) return;
    setDictBusy(true);
    try {
      const next = await onRemoveDictionaryWord(word);
      setDictWords(next);
    } finally {
      setDictBusy(false);
    }
  };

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

  const handleDetectPandoc = async () => {
    if (!onDetectPandoc || detectingPandoc) return;
    setDetectingPandoc(true);
    try {
      setPandocStatus(await onDetectPandoc(preferences.pandocPath || undefined));
    } catch (cause) {
      setPandocStatus({ available: false, error: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setDetectingPandoc(false);
    }
  };

  const handleAssocAction = async (fn?: () => Promise<void>) => {
    if (!fn || updatingAssoc) return;
    setUpdatingAssoc(true);
    try {
      await fn();
    } finally {
      setUpdatingAssoc(false);
    }
  };

  return <WindowDialog
    windowName="markora-window:preferences"
    windowTitle="Preferences — Markora"
    themeId={themeId}
    focusToken={focusToken}
    initialFocus={initialTab === "images" ? commandInputRef : initialTab === "export" ? pandocInputRef : undefined}
    title="Preferences"
    message="Customize typography, custom CSS themes, images, Pandoc export, and updates."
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
            const delta = event.key === "ArrowRight" ? 1 : -1;
            setActiveTab(tab => TAB_ORDER[(TAB_ORDER.indexOf(tab) + delta + TAB_ORDER.length) % TAB_ORDER.length]);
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
        <button
          aria-selected={activeTab === "export"}
          className="app-pref-tab"
          onClick={() => setActiveTab("export")}
          role="tab"
          type="button"
        >
          <Icon icon={Package} size={14} /> Export &amp; App
        </button>
      </div>

      {activeTab === "editor" && (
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

          {isNative && (
            <section aria-label="Custom CSS themes">
              <h3>Custom CSS Themes</h3>
              <div className="app-pref-card">
                <div className="app-pref-action-row">
                  <span className="app-pref-copy">
                    <strong>Drop-in theme stylesheets</strong>
                    <span>
                      {userThemes.length > 0
                        ? `${userThemes.length} custom ${userThemes.length === 1 ? "theme" : "themes"} loaded — edits hot-reload automatically.`
                        : "Place any .css file in your Themes folder to add custom themes with live reload."}
                    </span>
                    {userThemesDir && <code className="app-pref-path">{userThemesDir}</code>}
                  </span>
                  <div className="app-pref-actions">
                    {onReloadUserThemes && (
                      <button
                        aria-label="Reload custom themes"
                        className="markora-dialog-button"
                        onClick={onReloadUserThemes}
                        title="Reload custom themes"
                        type="button"
                      >
                        <Icon icon={RefreshCw} size={13} />
                      </button>
                    )}
                    {onOpenThemesFolder && (
                      <button
                        className="markora-dialog-button"
                        onClick={onOpenThemesFolder}
                        type="button"
                      >
                        <Icon icon={FolderOpen} size={13} /> Open Folder
                      </button>
                    )}
                  </div>
                </div>
                {userThemes.length > 0 && onSelectTheme && (
                  <div className="app-pref-theme-chips" role="list" aria-label="Installed custom themes">
                    {userThemes.map(userTheme => (
                      <button
                        aria-pressed={themeId === userTheme.id}
                        className="app-pref-theme-chip"
                        key={userTheme.id}
                        onClick={() => onSelectTheme(userTheme.id)}
                        title={userTheme.description}
                        type="button"
                      >
                        <span
                          className="app-pref-theme-dot"
                          style={{ backgroundColor: userTheme.swatch }}
                          aria-hidden="true"
                        />
                        <span>{userTheme.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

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
                label="Slash commands (/)"
                description="Type / at the start of a line to insert lists, code blocks, callouts, tables, and diagrams."
                checked={preferences.slashCommands}
                onChange={value => update("slashCommands", value)}
              />
              <ToggleRow
                label="GitHub callout blocks"
                description="Render > [!NOTE], [!TIP], [!IMPORTANT], [!WARNING], and [!CAUTION] blockquotes as styled callouts."
                checked={preferences.callouts}
                onChange={value => update("callouts", value)}
              />
              <ToggleRow
                label="Spell check"
                description="Highlight misspelled words while editing rich Markdown."
                checked={preferences.spellcheck}
                onChange={value => update("spellcheck", value)}
              />
              {isNative && preferences.spellcheck && onListDictionaryWords && (
                <div className="app-pref-dict" aria-label="Custom dictionary">
                  <div className="app-pref-dict-head">
                    <span className="app-pref-copy">
                      <strong>Custom dictionary</strong>
                      <span>Shared across all Markora windows. Right-click a highlighted word to add it here.</span>
                    </span>
                    {dictWords.length > 0 && (
                      <span className="app-pref-dict-count">
                        {dictWords.length} {dictWords.length === 1 ? "word" : "words"}
                      </span>
                    )}
                  </div>
                  <div className="app-control-row">
                    <input
                      aria-label="Add word to custom dictionary"
                      autoComplete="off"
                      className="app-input"
                      onChange={event => setDictInput(event.target.value)}
                      onKeyDown={event => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void handleAddDictionaryWord();
                        }
                      }}
                      placeholder="Add a word (e.g. Markora)"
                      spellCheck={false}
                      type="text"
                      value={dictInput}
                    />
                    <button
                      className="markora-dialog-button"
                      disabled={!canAddDictWord}
                      onClick={() => { void handleAddDictionaryWord(); }}
                      type="button"
                    >
                      Add
                    </button>
                  </div>
                  {dictWords.length > 0 ? (
                    <div className="app-pref-dict-list" role="list" aria-label="Saved dictionary words">
                      {dictWords.map(word => (
                        <span className="app-pref-dict-chip" key={word} role="listitem">
                          <span className="app-pref-dict-word">{word}</span>
                          <button
                            aria-label={`Remove "${word}" from dictionary`}
                            className="app-pref-dict-remove"
                            disabled={dictBusy}
                            onClick={() => { void handleRemoveDictionaryWord(word); }}
                            title={`Remove "${word}" from dictionary`}
                            type="button"
                          >
                            <Icon icon={X} size={12} />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="app-pref-dict-empty">
                      {dictLoading ? "Loading custom dictionary…" : "No custom words added yet."}
                    </p>
                  )}
                </div>
              )}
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
              <ToggleRow
                label="Reopen last workspace on launch"
                description={isNative
                  ? "Automatically restore your open folder, tabs, and split panes next time you open Markora."
                  : "Available in the desktop app."}
                checked={preferences.restoreSession}
                onChange={value => update("restoreSession", value)}
              />
            </div>
          </section>
        </div>
      )}

      {activeTab === "images" && (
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

      {activeTab === "export" && (
        <div className="app-pref-panel" role="tabpanel" aria-label="Export and app preferences">
          <section aria-label="Pandoc export">
            <h3>Pandoc Export (Word, EPUB, LaTeX)</h3>
            <div className="app-pref-uploader">
              <div className="app-field">
                <label className="app-field-label" htmlFor="app-pref-pandoc-path">
                  Pandoc executable path
                </label>
                <div className="app-control-row">
                  <input
                    ref={pandocInputRef}
                    aria-label="Pandoc executable path"
                    autoComplete="off"
                    className="app-input app-input-mono"
                    id="app-pref-pandoc-path"
                    onChange={event => update("pandocPath", event.target.value)}
                    onKeyDown={event => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleDetectPandoc();
                      }
                    }}
                    placeholder="Auto-detect pandoc on PATH"
                    spellCheck={false}
                    type="text"
                    value={preferences.pandocPath}
                  />
                  {onDetectPandoc && (
                    <button
                      className="markora-dialog-button"
                      disabled={!isNative || detectingPandoc}
                      onClick={() => { void handleDetectPandoc(); }}
                      type="button"
                    >
                      {detectingPandoc ? "Checking…" : "Detect"}
                    </button>
                  )}
                </div>
              </div>

              {pandocStatus && (
                <div className="app-pref-test-status" data-state={pandocStatus.available ? "ok" : "error"} role="status">
                  <Icon icon={pandocStatus.available ? Check : CircleAlert} size={15} />
                  <span>
                    {pandocStatus.available
                      ? `Pandoc ${pandocStatus.version} detected (${pandocStatus.path})`
                      : pandocStatus.error}
                  </span>
                  {!pandocStatus.available && onOpenExternal && (
                    <button
                      className="app-pref-link-button"
                      onClick={() => onOpenExternal("https://pandoc.org/installing.html")}
                      type="button"
                    >
                      Install Pandoc <Icon icon={ExternalLink} size={12} />
                    </button>
                  )}
                </div>
              )}

              <div className="app-field">
                <label className="app-field-label" htmlFor="app-pref-pandoc-args">
                  Extra Pandoc arguments (optional)
                </label>
                <input
                  aria-label="Extra Pandoc arguments"
                  autoComplete="off"
                  className="app-input app-input-mono"
                  id="app-pref-pandoc-args"
                  onChange={event => update("pandocExtraArgs", event.target.value)}
                  placeholder="e.g. --toc --number-sections"
                  spellCheck={false}
                  type="text"
                  value={preferences.pandocExtraArgs}
                />
              </div>
            </div>
          </section>

          <section aria-label="File associations">
            <h3>Markdown File Associations</h3>
            <div className="app-pref-card">
              <div className="app-pref-action-row">
                <span className="app-pref-copy">
                  <strong>Open .md files with Markora</strong>
                  <span>
                    {fileAssociationStatus?.detail
                      ?? (isNative
                        ? "Manage .md, .markdown, .mdown, and .mkd file associations."
                        : "Available in the desktop app.")}
                  </span>
                </span>
                {isNative && fileAssociationStatus?.supported && (
                  <div className="app-pref-actions">
                    {fileAssociationStatus.registered ? (
                      <button
                        className="markora-dialog-button"
                        disabled={updatingAssoc}
                        onClick={() => { void handleAssocAction(onUnregisterFileAssociations); }}
                        type="button"
                      >
                        {updatingAssoc ? "Updating…" : "Unregister"}
                      </button>
                    ) : (
                      <button
                        className="markora-dialog-button"
                        disabled={updatingAssoc}
                        onClick={() => { void handleAssocAction(onRegisterFileAssociations); }}
                        type="button"
                      >
                        {updatingAssoc ? "Registering…" : "Register .md"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          <section aria-label="Updates">
            <h3>Updates</h3>
            <div className="app-pref-card">
              <ToggleRow
                label="Check for updates automatically"
                description="Notify quietly when a newer Markora desktop release is published on GitHub."
                checked={preferences.checkUpdatesOnStartup}
                onChange={value => update("checkUpdatesOnStartup", value)}
              />
              <div className="app-pref-action-row">
                <span className="app-pref-copy">
                  <strong>Markora Desktop {isNative ? `v${appVersion}` : "(Web Preview)"}</strong>
                  <span>
                    {checkingUpdates
                      ? "Checking GitHub Releases…"
                      : updateResult?.status === "available"
                        ? `Markora v${updateResult.latestVersion} is available.`
                        : updateResult?.status === "up-to-date"
                          ? `You’re up to date (v${updateResult.currentVersion}).`
                          : updateResult?.status === "error"
                            ? updateResult.error
                            : "Check GitHub Releases for newer desktop builds."}
                  </span>
                </span>
                <div className="app-pref-actions">
                  {updateResult?.status === "available" && onOpenExternal && (
                    <button
                      className="markora-dialog-button markora-dialog-button-primary"
                      onClick={() => onOpenExternal(updateResult.downloadUrl)}
                      type="button"
                    >
                      <Icon icon={Download} size={13} /> Download v{updateResult.latestVersion}
                    </button>
                  )}
                  {isNative && onCheckUpdates && (
                    <button
                      className="markora-dialog-button"
                      disabled={checkingUpdates}
                      onClick={onCheckUpdates}
                      type="button"
                    >
                      {checkingUpdates ? "Checking…" : "Check now"}
                    </button>
                  )}
                </div>
              </div>
            </div>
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
          setPandocStatus(null);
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
