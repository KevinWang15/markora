import { describe, expect, it } from "vitest";
import { formatFindCount } from "../src/FindBar";
import { normalizeLinkUrl } from "../src/LinkDialog";
import { shortcutGroups } from "../src/ShortcutsDialog";
import { formatReadingTime, readStoredZoom, stepZoom, storeZoom, ZOOM_KEY, ZOOM_LEVELS } from "../src/zoom";

describe("editor zoom", () => {
  it("steps through presets and clamps at both ends", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(ZOOM_LEVELS[ZOOM_LEVELS.length - 1], 1)).toBe(ZOOM_LEVELS[ZOOM_LEVELS.length - 1]);
    expect(stepZoom(ZOOM_LEVELS[0], -1)).toBe(ZOOM_LEVELS[0]);
    expect(stepZoom(1.33, 1)).toBe(1.1);
  });

  it("persists only non-default zoom and tolerates bad or blocked storage", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
    storeZoom(1.25, storage);
    expect(readStoredZoom(storage)).toBe(1.25);
    storeZoom(1, storage);
    expect(values.has(ZOOM_KEY)).toBe(false);
    values.set(ZOOM_KEY, "7");
    expect(readStoredZoom(storage)).toBe(1);
    expect(readStoredZoom({ getItem: () => { throw new DOMException("Denied", "SecurityError"); } })).toBe(1);
    expect(() => storeZoom(1.1, { setItem: () => { throw new Error("full"); }, removeItem: () => {} })).not.toThrow();
  });

  it("formats reading time for prose", () => {
    expect(formatReadingTime(0)).toBe("");
    expect(formatReadingTime(40)).toBe("1 min read");
    expect(formatReadingTime(1150)).toBe("5 min read");
  });
});

describe("find count", () => {
  const results = (count: number, truncated = false) => ({ matches: Array.from({ length: count }, (_, from) => ({ from, to: from + 1 })), truncated });
  it("describes empty, missing, current and truncated results", () => {
    expect(formatFindCount("", results(0), -1)).toBe("");
    expect(formatFindCount("cat", results(0), -1)).toBe("No results");
    expect(formatFindCount("cat", results(2), -1)).toBe("2 matches");
    expect(formatFindCount("cat", results(1), -1)).toBe("1 match");
    expect(formatFindCount("cat", results(2), 1)).toBe("2 of 2");
    expect(formatFindCount("c", results(5000, true), 3)).toBe("5000+ matches");
  });
});

describe("link URLs", () => {
  it("completes common shorthand without rewriting explicit targets", () => {
    expect(normalizeLinkUrl("  example.com/docs ")).toBe("https://example.com/docs");
    expect(normalizeLinkUrl("www.example.com")).toBe("https://www.example.com");
    expect(normalizeLinkUrl("hello@example.com")).toBe("mailto:hello@example.com");
    expect(normalizeLinkUrl("https://example.com")).toBe("https://example.com");
    expect(normalizeLinkUrl("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(normalizeLinkUrl("#intro")).toBe("#intro");
    expect(normalizeLinkUrl("./notes/other.md")).toBe("./notes/other.md");
    expect(normalizeLinkUrl("   ")).toBe("");
  });
});

describe("shortcut reference", () => {
  it("uses platform modifier notation", () => {
    const windows = shortcutGroups(false).flatMap(([, items]) => items);
    const mac = shortcutGroups(true).flatMap(([, items]) => items);
    expect(windows.find(([label]) => label === "Save as…")?.[1]).toBe("Ctrl+Shift+S");
    expect(mac.find(([label]) => label === "Save as…")?.[1]).toBe("⌘⇧S");
  });
});
