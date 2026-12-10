import { describe, expect, it } from "vitest";
import { buildOutlineRows, listCollapsibleOutlineIds } from "../src/outlineTree";

const ITEMS = [
  { id: "h1", level: 1, text: "Chapter 1", offset: 0, position: 0 },
  { id: "h2a", level: 2, text: "Background", offset: 10, position: 10 },
  { id: "h3", level: 3, text: "History", offset: 20, position: 20 },
  { id: "h2b", level: 2, text: "Goals", offset: 30, position: 30 },
  { id: "h1b", level: 1, text: "Chapter 2", offset: 40, position: 40 },
];

describe("collapsible and filterable outline tree", () => {
  it("identifies collapsible parent headings and hides descendants when collapsed", () => {
    expect(listCollapsibleOutlineIds(ITEMS)).toEqual(["h1", "h2a"]);

    const collapsed = buildOutlineRows(ITEMS, new Set(["h1"]), "");
    expect(collapsed.map((r) => r.item.id)).toEqual(["h1", "h1b"]);
    expect(collapsed[0].hasChildren).toBe(true);
    expect(collapsed[0].collapsed).toBe(true);
    expect(collapsed[1].hasChildren).toBe(false);

    const subCollapsed = buildOutlineRows(ITEMS, new Set(["h2a"]), "");
    expect(subCollapsed.map((r) => r.item.id)).toEqual(["h1", "h2a", "h2b", "h1b"]);
  });

  it("reveals ancestor headings when filtering matches a deeply nested heading", () => {
    const filtered = buildOutlineRows(ITEMS, new Set(["h1", "h2a"]), "hist");
    expect(filtered.map((r) => [r.item.id, r.matchedByFilter])).toEqual([
      ["h1", false],
      ["h2a", false],
      ["h3", true],
    ]);
    expect(buildOutlineRows(ITEMS, new Set(), "missing")).toEqual([]);
  });
});
