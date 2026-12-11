import { describe, expect, it } from "vitest";
import { createEditor } from "markora";
import { findTextMatches, findRichMatches } from "../src/search";
import { createSearchExtension } from "../src/searchExtension";
import { scrollRichMatchIntoView } from "../src/useDocumentSearch";
const options = { query: "cat", caseSensitive: false, wholeWord: false };

describe("document search", () => {
  it("matches literal punctuation, Unicode case, and whole words", () => {
    expect(findTextMatches("a.b axb a.b", { ...options, query: "a.b" }).matches).toEqual([{ from: 0, to: 3 }, { from: 8, to: 11 }]);
    expect(findTextMatches("café CAFÉ cafés", { ...options, query: "café", wholeWord: true }).matches).toHaveLength(2);
    expect(findTextMatches("cat catfish cat_ 🐈cat!", { ...options, wholeWord: true }).matches).toHaveLength(2);
    expect(findTextMatches("Cat cat", { ...options, caseSensitive: true }).matches).toHaveLength(1);
  });
  it("explicitly reports truncation instead of silently replacing only some matches", () => {
    expect(findTextMatches("a a a", { ...options, query: "a" }, 0, 2)).toEqual({ matches: [{ from: 0, to: 1 }, { from: 2, to: 3 }], truncated: true });
  });
  it("searches through formatting and replaces atomically without flattening unrelated marks", () => {
    const search = createSearchExtension();
    const editor = createEditor({ element: document.createElement("div"), markdown: "**cat** and ca*t*\n\nKeep **bold**.", extensions: [search] });
    try {
      expect(findRichMatches(editor.view.state.doc, options).matches).toHaveLength(2);
      const handle = editor.extensions.get(search);
      handle.commands.configure(options);
      expect(handle.commands.replace("dog")).toBe(true);
      expect(editor.getMarkdown()).toContain("**bold**");
      expect(editor.view.state.doc.textContent).toBe("dog and dogKeep bold.");
      editor.commands.undo();
      expect(editor.view.state.doc.textContent).toBe("cat and catKeep bold.");
    } finally { editor.destroy(); }
  });
  it("scrolls back to a single match even when focus stays outside the editor", () => {
    const search = createSearchExtension();
    const viewport = document.createElement("div");
    const host = document.createElement("div");
    viewport.append(host);
    document.body.append(viewport);
    const editor = createEditor({ element: host, markdown: "Intro paragraph\n\nNeedle match here\n\nOutro paragraph", extensions: [search] });
    try {
      const handle = editor.extensions.get(search);
      handle.commands.configure({ query: "Needle match", caseSensitive: false, wholeWord: false });
      const [match] = handle.state.getMatches().matches;
      expect(match).toBeDefined();
      expect(handle.commands.select(0)).toBe(true);

      const currentEl = editor.view.dom.querySelector<HTMLElement>(".app-search-current");
      expect(currentEl).not.toBeNull();
      Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 100_000 });
      Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 600 });
      viewport.scrollTop = 50_000;
      viewport.getBoundingClientRect = () => new DOMRect(0, 100, 900, 600);
      // Simulate the match being far above the scrolled-away viewport.
      currentEl!.getBoundingClientRect = () => new DOMRect(80, -12_000, 140, 24);

      scrollRichMatchIntoView(editor, viewport, match!);
      // Target midpoint (-11988) vs viewport midpoint (400) => delta = -12388 => scrollTop = 37612.
      expect(viewport.scrollTop).toBe(37_612);
    } finally {
      editor.destroy();
      viewport.remove();
    }
  });
});
