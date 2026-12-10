import ChevronDown from "@lucide/icons/icons/chevron-down";
import ChevronRight from "@lucide/icons/icons/chevron-right";
import ChevronsDownUp from "@lucide/icons/icons/chevrons-down-up";
import ChevronsUpDown from "@lucide/icons/icons/chevrons-up-down";
import ListTree from "@lucide/icons/icons/list-tree";
import Search from "@lucide/icons/icons/search";
import X from "@lucide/icons/icons/x";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { DocumentOutlineItem } from "./document";
import { Icon } from "./Icon";
import { buildOutlineRows, listCollapsibleOutlineIds } from "./outlineTree";

export function OutlinePanel({
  documentKey,
  items,
  activeHeadingId,
  stale = false,
  onSelectHeading,
}: Readonly<{
  documentKey: string;
  items: readonly DocumentOutlineItem[];
  activeHeadingId: string | null;
  stale?: boolean;
  onSelectHeading: (item: DocumentOutlineItem, index: number) => void;
}>) {
  const [filter, setFilter] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set());

  // Reset collapse/filter when switching to a different document tab.
  useEffect(() => {
    setFilter("");
    setCollapsedIds(new Set());
  }, [documentKey]);

  const collapsibleIds = useMemo(() => listCollapsibleOutlineIds(items), [items]);
  const allCollapsed = collapsibleIds.length > 0 && collapsibleIds.every((id) => collapsedIds.has(id));
  const rows = useMemo(() => buildOutlineRows(items, collapsedIds, filter), [items, collapsedIds, filter]);

  const toggleSection = (id: string) => {
    setCollapsedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (allCollapsed) setCollapsedIds(new Set());
    else setCollapsedIds(new Set(collapsibleIds));
  };

  if (!items.length) {
    return (
      <nav className="app-outline" aria-label="Document outline" aria-busy={stale}>
        <div className="app-sidebar-empty">
          <span className="app-sidebar-empty-icon"><Icon icon={ListTree} size={20} /></span>
          <strong>No headings yet</strong>
          <span>Start a line with <code>#</code> or type <code>/</code> to add a section.</span>
        </div>
      </nav>
    );
  }

  return (
    <div className="app-outline-panel">
      <div className="app-outline-controls">
        <div className="app-outline-filter">
          <Icon icon={Search} size={13} />
          <input
            aria-label="Filter outline"
            autoComplete="off"
            placeholder="Filter headings…"
            spellCheck={false}
            type="text"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && filter) {
                event.stopPropagation();
                setFilter("");
              }
            }}
          />
          {filter && (
            <button
              aria-label="Clear outline filter"
              className="app-outline-clear"
              onClick={() => setFilter("")}
              type="button"
            >
              <Icon icon={X} size={12} />
            </button>
          )}
        </div>
        {collapsibleIds.length > 0 && !filter.trim() && (
          <button
            aria-label={allCollapsed ? "Expand all outline sections" : "Collapse all outline sections"}
            className="app-outline-fold-all"
            onClick={toggleAll}
            title={allCollapsed ? "Expand all sections" : "Collapse all sections"}
            type="button"
          >
            <Icon icon={allCollapsed ? ChevronsUpDown : ChevronsDownUp} size={14} />
          </button>
        )}
      </div>

      <nav className="app-outline" aria-label="Document outline" aria-busy={stale}>
        {rows.length ? rows.map((row) => (
          <div
            className="app-outline-row"
            data-active={row.item.id === activeHeadingId || undefined}
            data-level={row.item.level}
            key={row.item.id}
            style={{ "--outline-depth": row.depth } as CSSProperties}
          >
            {row.hasChildren && !filter.trim() ? (
              <button
                aria-expanded={!row.collapsed}
                aria-label={`${row.collapsed ? "Expand" : "Collapse"} ${row.item.text || "section"}`}
                className="app-outline-chevron"
                onClick={() => toggleSection(row.item.id)}
                type="button"
              >
                <Icon icon={row.collapsed ? ChevronRight : ChevronDown} size={12} />
              </button>
            ) : (
              <span className="app-outline-chevron-spacer" aria-hidden="true" />
            )}
            <button
              className="app-outline-item"
              data-active={row.item.id === activeHeadingId || undefined}
              data-level={row.item.level}
              disabled={stale}
              onClick={() => onSelectHeading(row.item, row.index)}
              title={row.item.text}
              type="button"
            >
              {row.item.text || <span className="app-outline-untitled">Untitled section</span>}
            </button>
          </div>
        )) : (
          <div className="app-outline-no-match">
            No headings match “{filter.trim()}”.
          </div>
        )}
      </nav>
    </div>
  );
}
