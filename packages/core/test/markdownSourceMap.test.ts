import { afterEach, describe, expect, it } from "vitest";
import { createEditor as createRootEditor, mapMarkdownOffsetBetweenSources, type MarkdownEditor } from "../src/index";
import { createEditor as createMinimalEditor } from "../src/minimal";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = (() => [] as unknown as DOMRectList);
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = (() => new DOMRect()) as () => DOMRect;
}

const editors: MarkdownEditor[] = [];

function createHost() {
  const el = document.createElement("div");
  document.body.append(el);
  return el;
}

function track(editor: MarkdownEditor) {
  editors.push(editor);
  return editor;
}

function findTextPos(editor: MarkdownEditor, needle: string, innerOffset = 0): number {
  let found = -1;
  editor.view.state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isText && node.text) {
      const idx = node.text.indexOf(needle);
      if (idx >= 0) {
        found = pos + idx + innerOffset;
        return false;
      }
    }
    return true;
  });
  if (found < 0) throw new Error(`Text "${needle}" not found in document`);
  return found;
}

afterEach(() => {
  while (editors.length > 0) editors.pop()?.destroy();
  document.body.replaceChildren();
});

describe.each([
  ["root", createRootEditor],
  ["minimal", createMinimalEditor],
] as const)("%s markdown source map", (_label, createEditor) => {
  it("preserves exact Markdown output and maps positions character-for-character across rich blocks", () => {
    const sample = [
      "# Main Heading",
      "",
      "Plain **bold** and *italic* and `inlineCode` and [a link](https://example.com).",
      "",
      "> Quoted line inside blockquote",
      "",
      "- First list item",
      "- Second list item",
      "",
      "```ts",
      "const alpha = 1;",
      "const beta = alpha + 2;",
      "```",
      "",
      "---",
      "",
      "Trailing paragraph.",
    ].join("\n");

    const editor = track(createEditor({ element: createHost(), markdown: sample }));
    const plain = editor.getMarkdown();
    const map = editor.getMarkdownWithSourceMap();

    expect(map.markdown).toBe(plain);

    const probes = [
      { needle: "Heading", delta: 3 },
      { needle: "bold", delta: 2 },
      { needle: "italic", delta: 3 },
      { needle: "inlineCode", delta: 6 },
      { needle: "a link", delta: 2 },
      { needle: "Quoted line", delta: 4 },
      { needle: "Second list", delta: 5 },
      { needle: "beta = alpha", delta: 5 },
      { needle: "Trailing", delta: 4 },
    ];

    for (const { needle, delta } of probes) {
      const pmPos = findTextPos(editor, needle, delta);
      const mdOffset = map.posToMarkdownOffset(pmPos);
      const expectedMdOffset = map.markdown.indexOf(needle) + delta;
      expect(mdOffset, `pm -> md for "${needle}"`).toBe(expectedMdOffset);

      const roundTripped = map.markdownOffsetToPos(mdOffset);
      expect(roundTripped, `md -> pm for "${needle}"`).toBe(pmPos);
    }

    // Cursor inside `# ` heading prefix snaps to start of heading text, not before doc.
    const headingStartPm = findTextPos(editor, "Main Heading", 0);
    expect(map.markdownOffsetToPos(0)).toBe(headingStartPm);
    expect(map.markdownOffsetToPos(1)).toBe(headingStartPm);

    // Cursor inside `**` bold markers snaps cleanly to bold text boundaries.
    const boldStartMd = map.markdown.indexOf("**bold**");
    expect(map.markdownOffsetToPos(boldStartMd)).toBe(findTextPos(editor, "bold", 0));
    expect(map.markdownOffsetToPos(boldStartMd + "**bold**".length)).toBe(findTextPos(editor, "bold", 4));
  });
});

it("maps table cell positions accurately in root editor", () => {
  const sample = [
    "| Name | Value |",
    "| --- | --- |",
    "| Alpha | 12345 |",
    "| Gamma | 67890 |",
  ].join("\n");

  const editor = track(createRootEditor({ element: createHost(), markdown: sample }));
  const map = editor.getMarkdownWithSourceMap();
  expect(map.markdown).toBe(editor.getMarkdown());

  const gammaPm = findTextPos(editor, "Gamma", 2);
  const gammaMd = map.posToMarkdownOffset(gammaPm);
  expect(gammaMd).toBe(map.markdown.indexOf("Gamma") + 2);
  expect(map.markdownOffsetToPos(gammaMd)).toBe(gammaPm);

  const numPm = findTextPos(editor, "67890", 3);
  const numMd = map.posToMarkdownOffset(numPm);
  expect(numMd).toBe(map.markdown.indexOf("67890") + 3);
  expect(map.markdownOffsetToPos(numMd)).toBe(numPm);
});

it("maps offsets across non-canonical Markdown (CRLF, alternate list markers, extra blank lines)", () => {
  const nonCanonical = "# Title\r\n\r\n\r\n* alpha item\r\n* beta target here\r\n";
  const canonical = "# Title\n\n- alpha item\n- beta target here";
  const needle = "target";
  const fromOffset = nonCanonical.indexOf(needle) + 3;
  const mapped = mapMarkdownOffsetBetweenSources(nonCanonical, canonical, fromOffset);
  expect(mapped).toBe(canonical.indexOf(needle) + 3);
});
