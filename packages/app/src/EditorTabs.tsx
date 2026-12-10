import FileText from "@lucide/icons/icons/file-text";
import Plus from "@lucide/icons/icons/plus";
import X from "@lucide/icons/icons/x";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Icon } from "./Icon";

export type EditorTabView = Readonly<{
  id: string;
  label: string;
  /** Disambiguating folder name when several open files share a name. */
  description?: string;
  /** Tooltip: the full path, or a hint for unsaved documents. */
  title: string;
  dirty: boolean;
  active: boolean;
}>;

const TAB_MIME = "application/x-markora-tab";

/** VS Code–style document tabs: unsaved dot that turns into a close button on hover,
 * middle-click to close, drag to reorder, native context menu, and roving keyboard focus. */
export function EditorTabs({
  tabs,
  onActivate,
  onClose,
  onNew,
  onReorder,
  onContextMenu,
}: Readonly<{
  tabs: readonly EditorTabView[];
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  onReorder: (id: string, targetId: string, before: boolean) => void;
  onContextMenu: (id: string, x: number, y: number) => void;
}>) {
  const listRef = useRef<HTMLDivElement>(null);
  const [dropHint, setDropHint] = useState<Readonly<{ id: string; before: boolean }> | null>(null);
  const draggingRef = useRef<string | null>(null);
  const activeId = tabs.find(tab => tab.active)?.id;

  useEffect(() => {
    if (!activeId) return;
    const element = listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeId)}"]`);
    element?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  const focusTab = (index: number) => {
    const elements = listRef.current?.querySelectorAll<HTMLElement>(".app-tab");
    elements?.[(index + tabs.length) % tabs.length]?.focus();
  };

  const dropPosition = (event: DragEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientX < box.left + box.width / 2;
  };

  return <div className="app-tabs" onDoubleClick={event => { if (event.target === event.currentTarget) onNew(); }}>
    <div
      className="app-tabs-list"
      ref={listRef}
      role="tablist"
      aria-label="Open documents"
      onWheel={event => {
        if (!listRef.current || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        listRef.current.scrollLeft += event.deltaY;
      }}
      onDoubleClick={event => { if (event.target === event.currentTarget) onNew(); }}
    >
      {tabs.map((tab, index) => (
        <div
          aria-selected={tab.active}
          className="app-tab"
          data-active={tab.active || undefined}
          data-dirty={tab.dirty || undefined}
          data-drop={dropHint?.id === tab.id ? (dropHint.before ? "before" : "after") : undefined}
          data-tab-id={tab.id}
          draggable
          key={tab.id}
          onAuxClick={event => {
            if (event.button === 1) { event.preventDefault(); onClose(tab.id); }
          }}
          onClick={() => onActivate(tab.id)}
          onContextMenu={event => {
            event.preventDefault();
            onContextMenu(tab.id, event.clientX, event.clientY);
          }}
          onDragEnd={() => { draggingRef.current = null; setDropHint(null); }}
          onDragLeave={() => setDropHint(hint => (hint?.id === tab.id ? null : hint))}
          onDragOver={event => {
            if (!draggingRef.current || draggingRef.current === tab.id) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            const before = dropPosition(event);
            setDropHint(hint => (hint?.id === tab.id && hint.before === before ? hint : { id: tab.id, before }));
          }}
          onDragStart={event => {
            draggingRef.current = tab.id;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData(TAB_MIME, tab.id);
          }}
          onDrop={event => {
            const source = draggingRef.current;
            if (!source || source === tab.id) return;
            event.preventDefault();
            onReorder(source, tab.id, dropPosition(event));
            draggingRef.current = null;
            setDropHint(null);
          }}
          onKeyDown={event => {
            if (event.key === "ArrowRight") { event.preventDefault(); focusTab(index + 1); }
            else if (event.key === "ArrowLeft") { event.preventDefault(); focusTab(index - 1); }
            else if (event.key === "Home") { event.preventDefault(); focusTab(0); }
            else if (event.key === "End") { event.preventDefault(); focusTab(tabs.length - 1); }
            else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onActivate(tab.id); }
            else if (event.key === "Delete") { event.preventDefault(); onClose(tab.id); }
          }}
          role="tab"
          tabIndex={tab.active ? 0 : -1}
          title={tab.title}
        >
          <Icon icon={FileText} size={14} />
          <span className="app-tab-label">{tab.label}</span>
          {tab.description && <span className="app-tab-description">{tab.description}</span>}
          <button
            aria-label={tab.dirty ? `Close ${tab.label} (unsaved changes)` : `Close ${tab.label}`}
            className="app-tab-close"
            onClick={event => { event.stopPropagation(); onClose(tab.id); }}
            onMouseDown={event => event.stopPropagation()}
            tabIndex={-1}
            title={tab.dirty ? "Unsaved changes \u00b7 Close (Ctrl+W)" : "Close (Ctrl+W)"}
            type="button"
          >
            <span className="app-tab-dirty-dot" aria-hidden="true" />
            <Icon icon={X} size={14} />
          </button>
        </div>
      ))}
    </div>
    <button aria-label="New tab" className="app-tabs-new" onClick={onNew} title="New document (Ctrl+N)" type="button">
      <Icon icon={Plus} size={15} />
    </button>
  </div>;
}
