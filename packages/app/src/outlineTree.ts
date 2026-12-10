import type { DocumentOutlineItem } from "./document";

export type OutlineTreeRow = Readonly<{
  item: DocumentOutlineItem;
  index: number;
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
  matchedByFilter: boolean;
}>;

/**
 * Build visible rows for a collapsible & filterable heading outline.
 * - A heading owns subsequent headings of strictly deeper level until the next
 *   heading of equal or shallower level.
 * - When `filter` is non-empty, matching headings AND their ancestor headings
 *   stay visible so section context is preserved.
 */
export function buildOutlineRows(
  items: readonly DocumentOutlineItem[],
  collapsedIds: ReadonlySet<string>,
  rawFilter: string,
): readonly OutlineTreeRow[] {
  if (!items.length) return [];

  const parentIndices: number[] = new Array(items.length).fill(-1);
  const hasChildren: boolean[] = new Array(items.length).fill(false);
  const stack: { index: number; level: number }[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const level = items[i].level;
    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }
    if (stack.length > 0) {
      const parent = stack[stack.length - 1].index;
      parentIndices[i] = parent;
      hasChildren[parent] = true;
    }
    stack.push({ index: i, level });
  }

  const filter = rawFilter.trim().toLowerCase();
  if (filter) {
    const visible = new Set<number>();
    const directMatch = new Set<number>();
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].text.toLowerCase().includes(filter)) {
        directMatch.add(i);
        let cursor = i;
        while (cursor >= 0) {
          visible.add(cursor);
          cursor = parentIndices[cursor];
        }
      }
    }
    const rows: OutlineTreeRow[] = [];
    for (let i = 0; i < items.length; i += 1) {
      if (!visible.has(i)) continue;
      rows.push({
        item: items[i],
        index: i,
        depth: Math.min(items[i].level - 1, 4),
        hasChildren: hasChildren[i],
        collapsed: false,
        matchedByFilter: directMatch.has(i),
      });
    }
    return rows;
  }

  const rows: OutlineTreeRow[] = [];
  for (let i = 0; i < items.length; i += 1) {
    let hidden = false;
    let ancestor = parentIndices[i];
    while (ancestor >= 0) {
      if (collapsedIds.has(items[ancestor].id)) {
        hidden = true;
        break;
      }
      ancestor = parentIndices[ancestor];
    }
    if (hidden) continue;
    rows.push({
      item: items[i],
      index: i,
      depth: Math.min(items[i].level - 1, 4),
      hasChildren: hasChildren[i],
      collapsed: hasChildren[i] && collapsedIds.has(items[i].id),
      matchedByFilter: false,
    });
  }
  return rows;
}

/** Collect IDs of all headings that have nested child headings (for Collapse/Expand All). */
export function listCollapsibleOutlineIds(items: readonly DocumentOutlineItem[]): readonly string[] {
  const result: string[] = [];
  for (let i = 0; i < items.length - 1; i += 1) {
    if (items[i + 1].level > items[i].level) {
      result.push(items[i].id);
    }
  }
  return result;
}
