import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import * as fsPromises from "node:fs/promises";
import * as nodePath from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { buildSearchPattern, searchFiles, searchText } from "../src/folderSearch";
import {
  applyMoves,
  basenameOf,
  dirnameOf,
  isSameOrInside,
  relativeToRoot,
  remapMovedPath,
  topLevelPaths,
  validateEntryName,
} from "../src/pathOperations";
import { scanWorkspaceFolder } from "../src/workspace";

describe("path operations", () => {
  it("validates names typed into rename/new prompts", () => {
    expect(validateEntryName("  notes.md ")).toBe("notes.md");
    expect(validateEntryName("draft")).toBe("draft");
    for (const bad of ["", "  ", ".", "..", "a/b", "a\\b", "x:y", "con", "LPT1.txt", "trailing.", "what?"]) {
      expect(validateEntryName(bad)).toBeNull();
    }
  });

  it("remaps paths through file and folder moves on POSIX and Windows", () => {
    expect(remapMovedPath("/w/docs/a.md", "/w/docs/a.md", "/w/b.md")).toBe("/w/b.md");
    expect(remapMovedPath("/w/docs/sub/a.md", "/w/docs", "/w/archive/docs")).toBe("/w/archive/docs/sub/a.md");
    expect(remapMovedPath("/w/docs-old/a.md", "/w/docs", "/w/x")).toBeNull();
    expect(remapMovedPath("C:\\w\\docs\\a.md", "C:\\w\\docs", "C:\\w\\notes")).toBe("C:\\w\\notes\\a.md");
    expect(applyMoves("/w/a/b.md", [{ from: "/w/z", to: "/w/y" }, { from: "/w/a", to: "/w/c" }])).toBe("/w/c/b.md");
    expect(isSameOrInside("/w/a", "/w/a")).toBe(true);
    expect(isSameOrInside("/w/a", "/w/ab")).toBe(false);
  });

  it("collapses selections to top-level entries and splits names", () => {
    expect(topLevelPaths(["/w/a/x.md", "/w/a", "/w/b.md", "/w/a/y/z.md"]).sort()).toEqual(["/w/a", "/w/b.md"]);
    expect(basenameOf("/w/a/notes.md")).toBe("notes.md");
    expect(basenameOf("C:\\w\\a\\")).toBe("a");
    expect(dirnameOf("/w/a/notes.md")).toBe("/w/a");
    expect(dirnameOf("C:\\notes.md")).toBe("C:\\");
    expect(relativeToRoot("C:\\w", "C:\\w\\a\\b.md")).toBe("a/b.md");
  });
});

describe("folder search", () => {
  it("finds literal, case-insensitive matches with line numbers and occurrence indexes", () => {
    const pattern = buildSearchPattern({ query: "item" })!;
    const { lines, count } = searchText("# List\n- Item one\n- other\n- item two item", pattern);
    expect(count).toBe(3);
    expect(lines.map(line => [line.line, line.occurrence, line.ranges.length])).toEqual([[2, 0, 1], [4, 1, 2]]);
    expect(lines[0].text.slice(lines[0].ranges[0][0], lines[0].ranges[0][1])).toBe("Item");
  });

  it("honors case-sensitivity, whole words, regex metacharacters, and long-line cropping", () => {
    expect(searchText("Cat cat", buildSearchPattern({ query: "cat", caseSensitive: true })!).count).toBe(1);
    expect(searchText("cat category cat.", buildSearchPattern({ query: "cat", wholeWord: true })!).count).toBe(2);
    expect(searchText("a (b) [c] a.b", buildSearchPattern({ query: "(b)" })!).count).toBe(1);
    expect(buildSearchPattern({ query: "   " })).toBeNull();
    const long = `${"x".repeat(400)} needle ${"y".repeat(400)}`;
    const { lines } = searchText(long, buildSearchPattern({ query: "needle" })!);
    const [[start, end]] = lines[0].ranges;
    expect(lines[0].text.length).toBeLessThan(170);
    expect(lines[0].text.slice(start, end)).toBe("needle");
  });

  it("searches files, skips unreadable ones, and caps result lines", async () => {
    const files = [
      { path: "/a.md", relativePath: "a.md", name: "a.md" },
      { path: "/b.md", relativePath: "b.md", name: "b.md" },
      { path: "/c.md", relativePath: "c.md", name: "c.md" },
    ];
    const content: Record<string, string | null> = { "/a.md": "hit\nhit", "/b.md": null, "/c.md": "miss\nhit" };
    const result = await searchFiles(files, async path => content[path], { query: "hit" });
    expect(result.files.map(file => [file.name, file.matchCount])).toEqual([["a.md", 2], ["c.md", 1]]);
    expect(result.totalMatches).toBe(3);
    expect(result.searchedFiles).toBe(2);
    const capped = await searchFiles(files, async path => content[path], { query: "hit", maxLines: 1 });
    expect(capped.truncated).toBe(true);
    expect(capped.files.flatMap(file => file.lines)).toHaveLength(1);
  });
});

describe("workspace scan keeps empty folders as targets", () => {
  it("shows a newly created empty folder but hides folders with only non-Markdown files", async () => {
    const root = await mkdtemp(nodePath.join(tmpdir(), "markora-empty-"));
    try {
      await mkdir(nodePath.join(root, "New Folder"));
      await mkdir(nodePath.join(root, "images"));
      await writeFile(nodePath.join(root, "images", "a.png"), "x");
      await writeFile(nodePath.join(root, "README.md"), "# r");
      const tree = await scanWorkspaceFolder(fsPromises, nodePath, root);
      expect(tree.nodes.map(node => `${node.kind}:${node.name}`)).toEqual(["folder:New Folder", "file:README.md"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
