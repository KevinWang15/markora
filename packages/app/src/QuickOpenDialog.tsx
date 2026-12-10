import Clock3 from "@lucide/icons/icons/clock-3";
import FileText from "@lucide/icons/icons/file-text";
import FolderOpen from "@lucide/icons/icons/folder-open";
import Search from "@lucide/icons/icons/search";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon";
import { filterQuickOpenItems, type QuickOpenItem } from "./workspace";

export function QuickOpenDialog({
  items,
  currentPath,
  hasFolder,
  onSelect,
  onOpenFolder,
  onClose,
}: Readonly<{
  items: readonly QuickOpenItem[];
  currentPath: string | null;
  hasFolder: boolean;
  onSelect: (path: string) => void;
  onOpenFolder: () => void;
  onClose: () => void;
}>) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const matches = useMemo(() => filterQuickOpenItems(items, query), [items, query]);
  const clampedIndex = matches.length ? Math.min(activeIndex, matches.length - 1) : -1;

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
  }, [query]);

  const choose = (index: number) => {
    const target = matches[index];
    if (!target) return;
    onClose();
    onSelect(target.path);
  };

  return <dialog
    ref={dialogRef}
    aria-label="Quick open"
    aria-modal="true"
    className="app-quick-open"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === dialogRef.current) onClose(); }}
  >
    <div className="app-quick-open-input-row">
      <Icon icon={Search} size={16} />
      <input
        ref={inputRef}
        aria-label="Search files"
        autoComplete="off"
        placeholder={hasFolder ? "Jump to a file in folder or recent…" : "Jump to a recent file…"}
        spellCheck={false}
        type="text"
        value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            if (matches.length) setActiveIndex(i => (i + 1) % matches.length);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            if (matches.length) setActiveIndex(i => (i - 1 + matches.length) % matches.length);
          } else if (event.key === "Enter" && clampedIndex >= 0) {
            event.preventDefault();
            choose(clampedIndex);
          }
        }}
      />
      <kbd className="app-quick-open-hint">Esc</kbd>
    </div>

    <div className="app-quick-open-list" role="listbox" aria-label="Matching files">
      {matches.length ? matches.map((item, index) => (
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
