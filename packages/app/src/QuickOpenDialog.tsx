import Clock3 from "@lucide/icons/icons/clock-3";
import CommandIcon from "@lucide/icons/icons/command";
import FileText from "@lucide/icons/icons/file-text";
import FolderOpen from "@lucide/icons/icons/folder-open";
import Search from "@lucide/icons/icons/search";
import { useEffect, useMemo, useRef, useState } from "react";
import { filterPaletteCommands, type PaletteCommand } from "./commandPalette";
import { Icon } from "./Icon";
import { filterQuickOpenItems, type QuickOpenItem } from "./workspace";

export type QuickOpenMode = "files" | "commands";

export function QuickOpenDialog({
  items,
  commands = [],
  initialMode = "files",
  currentPath,
  hasFolder,
  onSelect,
  onOpenFolder,
  onClose,
}: Readonly<{
  items: readonly QuickOpenItem[];
  commands?: readonly PaletteCommand[];
  initialMode?: QuickOpenMode;
  currentPath: string | null;
  hasFolder: boolean;
  onSelect: (path: string) => void;
  onOpenFolder: () => void;
  onClose: () => void;
}>) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<QuickOpenMode>(initialMode);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  // Typing ">" in Files mode seamlessly switches to Actions (familiar to keyboard users,
  // while the visible Files / Actions toggle makes both discoverable for everyone).
  const isCommandMode = mode === "commands" || (commands.length > 0 && query.startsWith(">"));
  const commandQuery = mode === "commands" ? query.replace(/^>\s*/u, "") : query.slice(1);

  const fileMatches = useMemo(
    () => (isCommandMode ? [] : filterQuickOpenItems(items, query)),
    [isCommandMode, items, query],
  );
  const commandMatches = useMemo(
    () => (isCommandMode ? filterPaletteCommands(commands, commandQuery) : []),
    [isCommandMode, commands, commandQuery],
  );
  const matchCount = isCommandMode ? commandMatches.length : fileMatches.length;
  const clampedIndex = matchCount ? Math.min(activeIndex, matchCount - 1) : -1;

  useEffect(() => {
    const dialog = dialogRef.current!;
    const previous = document.activeElement;
    dialog.showModal();
    inputRef.current?.focus();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected && !document.querySelector("dialog[open]")) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, mode]);

  const choose = (index: number) => {
    if (isCommandMode) {
      const cmd = commandMatches[index];
      if (!cmd) return;
      // Close the modal and let React commit quickOpenOpen=false + restore editor focus
      // before invoking the action, so dialog-gated and editor-insert actions run cleanly.
      dialogRef.current?.close();
      onClose();
      window.setTimeout(() => { cmd.run(); }, 0);
      return;
    }
    const target = fileMatches[index];
    if (!target) return;
    dialogRef.current?.close();
    onClose();
    onSelect(target.path);
  };

  const switchMode = (nextMode: QuickOpenMode) => {
    setMode(nextMode);
    if (nextMode === "files" && query.startsWith(">")) {
      setQuery(query.replace(/^>\s*/u, ""));
    }
    inputRef.current?.focus();
  };

  return <dialog
    ref={dialogRef}
    aria-label={isCommandMode ? "Quick actions" : "Quick open"}
    aria-modal="true"
    className="app-quick-open"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === dialogRef.current) onClose(); }}
  >
    <div className="app-quick-open-input-row">
      <Icon icon={isCommandMode ? CommandIcon : Search} size={16} />
      <input
        ref={inputRef}
        aria-label={isCommandMode ? "Search actions" : "Search files"}
        autoComplete="off"
        placeholder={
          isCommandMode
            ? "Search actions, themes, export, view…"
            : hasFolder
              ? "Jump to a file, or type > for actions…"
              : "Jump to a recent file, or type > for actions…"
        }
        spellCheck={false}
        type="text"
        value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            if (matchCount) setActiveIndex(i => (i + 1) % matchCount);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            if (matchCount) setActiveIndex(i => (i - 1 + matchCount) % matchCount);
          } else if (event.key === "Enter" && clampedIndex >= 0) {
            event.preventDefault();
            choose(clampedIndex);
          }
        }}
      />
      {commands.length > 0 && (
        <div className="app-quick-open-modes" role="tablist" aria-label="Search mode">
          <button
            aria-selected={!isCommandMode}
            className="app-quick-open-mode"
            onClick={() => switchMode("files")}
            role="tab"
            type="button"
          >
            Files
          </button>
          <button
            aria-selected={isCommandMode}
            className="app-quick-open-mode"
            onClick={() => switchMode("commands")}
            role="tab"
            type="button"
          >
            Actions
          </button>
        </div>
      )}
      <kbd className="app-quick-open-hint">Esc</kbd>
    </div>

    <div
      className="app-quick-open-list"
      role="listbox"
      aria-label={isCommandMode ? "Matching actions" : "Matching files"}
    >
      {isCommandMode ? (
        commandMatches.length ? commandMatches.map((cmd, index) => (
          <button
            aria-selected={index === clampedIndex}
            className="app-quick-open-item"
            data-active={index === clampedIndex || undefined}
            key={cmd.id}
            onClick={() => choose(index)}
            onMouseEnter={() => setActiveIndex(index)}
            role="option"
            type="button"
          >
            <span className="app-quick-open-category">{cmd.category}</span>
            <span className="app-quick-open-copy">
              <span className="app-quick-open-name">{cmd.title}</span>
            </span>
            {cmd.shortcut && <kbd className="app-quick-open-shortcut">{cmd.shortcut}</kbd>}
          </button>
        )) : (
          <div className="app-quick-open-empty">
            <span>No matching actions.</span>
          </div>
        )
      ) : fileMatches.length ? fileMatches.map((item, index) => (
        <button
          aria-selected={index === clampedIndex}
          className="app-quick-open-item"
          data-active={index === clampedIndex || undefined}
          data-current={item.path === currentPath || undefined}
          key={item.path}
          onClick={() => choose(index)}
          onMouseEnter={() => setActiveIndex(index)}
          role="option"
          type="button"
        >
          <Icon icon={item.source === "recent" ? Clock3 : FileText} size={16} />
          <span className="app-quick-open-copy">
            <span className="app-quick-open-name">{item.name}</span>
            <span className="app-quick-open-sub">{item.subtitle}</span>
          </span>
          {item.path === currentPath && <span className="app-quick-open-badge">Open</span>}
        </button>
      )) : (
        <div className="app-quick-open-empty">
          <span>{items.length ? "No matching Markdown files." : "Open a folder to browse and jump between files."}</span>
          {!hasFolder && (
            <button
              className="markora-dialog-button markora-dialog-button-primary"
              onClick={() => { onClose(); onOpenFolder(); }}
              type="button"
            >
              <Icon icon={FolderOpen} size={15} /> Open folder…
            </button>
          )}
        </div>
      )}
    </div>
  </dialog>;
}
