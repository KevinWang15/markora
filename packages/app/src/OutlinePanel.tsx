import ChevronDown from "@lucide/icons/icons/chevron-down";
import ChevronRight from "@lucide/icons/icons/chevron-right";
import ChevronsDownUp from "@lucide/icons/icons/chevrons-down-up";
import ChevronsUpDown from "@lucide/icons/icons/chevrons-up-down";
import ListTree from "@lucide/icons/icons/list-tree";
import Search from "@lucide/icons/icons/search";
import X from "@lucide/icons/icons/x";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { DocumentOutlineItem } from "./document";
import { Icon } from "./Icon";
import { buildOutlineRows, listCollapsibleOutlineIds } from "./outlineTree";

export interface ActiveHeadingStore {
  get(): string | null;
  set(id: string | null): void;
  subscribe(listener: () => void): () => void;
}

export function createActiveHeadingStore(): ActiveHeadingStore {
  let value: string | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

const OUTLINE_VIRTUAL_THRESHOLD = 100;
const OUTLINE_ROW_HEIGHT = 28;
const OUTLINE_OVERSCAN_ROWS = 12;

export const OutlinePanel = memo(function OutlinePanel({
  documentKey,
  items,
  activeHeadingStore,
  stale = false,
  onSelectHeading,
}: Readonly<{
  documentKey: string;
  items: readonly DocumentOutlineItem[];
  activeHeadingStore: ActiveHeadingStore;
  stale?: boolean;
  onSelectHeading: (item: DocumentOutlineItem, index: number) => void;
}>) {
  const activeHeadingId = useSyncExternalStore(activeHeadingStore.subscribe, activeHeadingStore.get);
  const [filter, setFilter] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set());
  const navRef = useRef<HTMLElement>(null);
  const [scrollWindow, setScrollWindow] = useState<Readonly<{ top: number; height: number }>>({ top: 0, height: 600 });

  // Reset collapse/filter when switching to a different document tab.
  useEffect(() => {
    setFilter("");
    setCollapsedIds(new Set());
    if (navRef.current) navRef.current.scrollTop = 0;
    setScrollWindow((prev) => (prev.top === 0 ? prev : { top: 0, height: prev.height }));
  }, [documentKey]);

  const collapsibleIds = useMemo(() => listCollapsibleOutlineIds(items), [items]);
  const allCollapsed = collapsibleIds.length > 0 && collapsibleIds.every((id) => collapsedIds.has(id));
  const rows = useMemo(() => buildOutlineRows(items, collapsedIds, filter), [items, collapsedIds, filter]);
  const virtualized = rows.length > OUTLINE_VIRTUAL_THRESHOLD;

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || !virtualized) return;
    let raf = 0;
    const sync = () => {
      raf = 0;
      const top = nav.scrollTop;
      const height = nav.clientHeight || 600;
      setScrollWindow((prev) => (Math.abs(prev.top - top) < 14 && prev.height === height ? prev : { top, height }));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(sync); };
    sync();
    nav.addEventListener("scroll", onScroll, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(onScroll);
      ro.observe(nav);
    }
    return () => {
      nav.removeEventListener("scroll", onScroll);
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [virtualized]);

  useEffect(() => {
    if (!activeHeadingId || !navRef.current) return;
    const nav = navRef.current;
    if (virtualized) {
      const idx = rows.findIndex((row) => row.item.id === activeHeadingId);
      if (idx < 0) return;
      const rowTop = idx * OUTLINE_ROW_HEIGHT + 10;
      const rowBottom = rowTop + OUTLINE_ROW_HEIGHT;
      if (rowTop < nav.scrollTop) nav.scrollTop = Math.max(0, rowTop - 8);
      else if (rowBottom > nav.scrollTop + nav.clientHeight) {
        nav.scrollTop = rowBottom - nav.clientHeight + 8;
      }
      return;
    }
    const item = nav.querySelector<HTMLElement>(`.app-outline-item[data-active="true"]`);
    if (!item) return;
    const itemBox = item.getBoundingClientRect();
    const navBox = nav.getBoundingClientRect();
    if (itemBox.top < navBox.top) nav.scrollTop -= navBox.top - itemBox.top + 8;
    else if (itemBox.bottom > navBox.bottom) nav.scrollTop += itemBox.bottom - navBox.bottom + 8;
  }, [activeHeadingId, virtualized, rows]);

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

  let startIndex = 0;
  let endIndex = rows.length;
  let topPad = 0;
  let bottomPad = 0;
  if (virtualized) {
    startIndex = Math.max(0, Math.floor(scrollWindow.top / OUTLINE_ROW_HEIGHT) - OUTLINE_OVERSCAN_ROWS);
    endIndex = Math.min(
      rows.length,
      Math.ceil((scrollWindow.top + scrollWindow.height) / OUTLINE_ROW_HEIGHT) + OUTLINE_OVERSCAN_ROWS,
    );
    topPad = startIndex * OUTLINE_ROW_HEIGHT;
    bottomPad = Math.max(0, (rows.length - endIndex) * OUTLINE_ROW_HEIGHT);
  }
  const visibleRows = virtualized ? rows.slice(startIndex, endIndex) : rows;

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

      <nav className="app-outline" ref={navRef} aria-label="Document outline" aria-busy={stale}>
        {rows.length ? (
          <>
            {topPad > 0 && <div style={{ height: `${topPad}px` }} aria-hidden="true" />}
            {visibleRows.map((row) => (
              <div
                className="app-outline-row"
                data-active={row.item.id === activeHeadingId || undefined}
                data-level={row.item.level}
                key={row.item.id}
                style={{
                  "--outline-depth": row.depth,
                  ...(virtualized ? { height: `${OUTLINE_ROW_HEIGHT}px` } : {}),
                } as CSSProperties}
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
            ))}
            {bottomPad > 0 && <div style={{ height: `${bottomPad}px` }} aria-hidden="true" />}
          </>
        ) : (
          <div className="app-outline-no-match">
            No headings match “{filter.trim()}”.
          </div>
        )}
      </nav>
    </div>
  );
});
