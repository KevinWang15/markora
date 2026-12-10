import { describe, expect, it } from "vitest";
import {
  classifyMarkdownLink,
  findHeadingByFragment,
  resolveRelativeFilePath,
  slugifyHeading,
  starterMarkdownForFile,
} from "../src/markdownLinks";

describe("local Markdown link & heading navigation", () => {
  it("slugifies headings and finds exact or duplicate heading fragments", () => {
    expect(slugifyHeading("Start Writing!")).toBe("start-writing");
    expect(slugifyHeading("A — Useful  Table")).toBe("a-useful-table");

    const outline = [
      { id: "h1", level: 1, text: "Overview", offset: 0, position: 0 },
      { id: "h2", level: 2, text: "Notes", offset: 20, position: 20 },
      { id: "h3", level: 2, text: "Notes", offset: 40, position: 40 },
    ];
    expect(findHeadingByFragment(outline, "#overview")?.item.id).toBe("h1");
    expect(findHeadingByFragment(outline, "notes")?.item.id).toBe("h2");
    expect(findHeadingByFragment(outline, "#notes-1")?.item.id).toBe("h3");
    expect(findHeadingByFragment(outline, "#missing")).toBeNull();
  });

  it("classifies heading anchors, relative POSIX/Windows Markdown links, file:// links, and external URLs", () => {
    expect(classifyMarkdownLink("#intro", "#intro", "/docs/readme.md", "/docs")).toEqual({
      kind: "heading",
      fragment: "intro",
    });

    expect(classifyMarkdownLink("./guides/setup.md#step-1", "markora-file://local/docs/guides/setup.md#step-1", "/docs/readme.md", "/docs")).toEqual({
      kind: "localMarkdown",
      filePath: "/docs/guides/setup.md",
      fragment: "step-1",
      displayName: "setup.md",
    });

    expect(classifyMarkdownLink("../README.md", "", "C:\\Users\\ada\\notes\\sub\\plan.md", "C:\\Users\\ada\\notes")).toEqual({
      kind: "localMarkdown",
      filePath: "C:\\Users\\ada\\notes\\README.md",
      fragment: null,
      displayName: "README.md",
    });

    expect(classifyMarkdownLink("file:///home/ada/doc.md#top", "file:///home/ada/doc.md#top", null, null)).toEqual({
      kind: "localMarkdown",
      filePath: "/home/ada/doc.md",
      fragment: "top",
      displayName: "doc.md",
    });

    expect(classifyMarkdownLink("https://example.com/guide.md", "https://example.com/guide.md", "/docs/a.md", "/docs")).toEqual({
      kind: "external",
      url: "https://example.com/guide.md",
    });
  });

  it("resolves relative paths and formats starter Markdown titles cleanly", () => {
    expect(resolveRelativeFilePath("/a/b", "../c/my%20note.md")).toBe("/a/c/my note.md");
    expect(starterMarkdownForFile("/docs/meeting-notes.md")).toBe("# Meeting Notes\n\n");
  });
});
