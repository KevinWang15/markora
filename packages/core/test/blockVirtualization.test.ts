import { afterEach, describe, expect, it } from "vitest";
import { createEditor, type MarkdownEditor } from "../src";

const editors: MarkdownEditor[] = [];

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = (() => [] as unknown as DOMRectList);
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = (() => new DOMRect()) as () => DOMRect;
}

function createHost() {
  const host = document.createElement("div");
  document.body.append(host);
  return host;
}

function track(editor: MarkdownEditor) {
  editors.push(editor);
  return editor;
}

function createLongMarkdown(sectionCount: number) {
  const chunks: string[] = ["# Long Virtualized Document"];
  for (let i = 1; i <= sectionCount; i += 1) {
    chunks.push(
      `## Section ${i}`,
      `Paragraph ${i} with **bold**, _italic_, \`code\`, and a [link](https://example.com/${i}).`,
      `- Item ${i}.1\n- Item ${i}.2`,
      `| Col A | Col B |\n| --- | --- |\n| row-${i} | val-${i} |`,
      "```text\n" + `const line_${i} = ${i};\n` + "```",
    );
  }
  return chunks.join("\n\n");
}

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  document.body.replaceChildren();
});

describe("top-level block virtualization", () => {
  it("stays inactive for short documents below minBlocks", () => {
    const editor = track(createEditor({
      element: createHost(),
      markdown: "# Short\n\nJust two paragraphs.\n\nNothing virtualized.",
      virtualization: { minBlocks: 50 },
    }));

    expect(editor.view.dom.getAttribute("data-mdw-virtualized")).toBeNull();
    expect(editor.view.dom.querySelectorAll(".mdw-vblock").length).toBe(0);
    expect(editor.view.dom.querySelectorAll("p").length).toBe(2);
  });

  it("mounts only the active window and renders off-screen blocks as hollow placeholders", () => {
    const markdown = createLongMarkdown(50); // 1 + 50*5 = 251 top-level blocks
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      virtualization: { minBlocks: 40, overscanPx: 400 },
    }));

    expect(editor.view.dom.getAttribute("data-mdw-virtualized")).toBe("true");
    const vblocks = editor.view.dom.querySelectorAll(".mdw-vblock");
    expect(vblocks.length).toBeGreaterThan(100);
    expect(vblocks.length).toBeLessThan(editor.view.state.doc.childCount);
    // Initial heading and early blocks are materialized as real DOM.
    expect(editor.view.dom.querySelector("h1")?.textContent).toContain("Long Virtualized Document");
    expect(editor.view.dom.querySelectorAll("table").length).toBeLessThan(50);
    // Full Markdown model remains completely intact.
    expect(editor.getMarkdown()).toContain("## Section 50");
    expect(editor.getMarkdown()).toContain("const line_50 = 50;");
  });

  it("synchronously materializes far-away blocks when selection jumps to the end", () => {
    const markdown = createLongMarkdown(50);
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      virtualization: { minBlocks: 40, overscanPx: 400 },
    }));

    // Locate the last heading ("Section 50") in the ProseMirror document.
    let targetPos = -1;
    editor.view.state.doc.descendants((node, pos) => {
      if (node.type.name === "heading" && node.textContent === "Section 50") {
        targetPos = pos;
        return false;
      }
      return true;
    });
    expect(targetPos).toBeGreaterThan(0);

    // Before jumping, Section 50 should be a hollow placeholder.
    const beforeDom = editor.view.nodeDOM(targetPos);
    expect(beforeDom).toBeInstanceOf(HTMLElement);
    expect((beforeDom as HTMLElement).classList.contains("mdw-vblock")).toBe(true);

    // Jump selection into Section 50 -> synchronously materializes as a real <h2>!
    editor.focus({ anchor: targetPos + 1 });
    const afterDom = editor.view.nodeDOM(targetPos);
    expect(afterDom).toBeInstanceOf(HTMLHeadingElement);
    expect(afterDom?.textContent).toContain("Section 50");

    // Edit text in the newly materialized block and verify full round-trip + undo.
    const tr = editor.view.state.tr.insertText(" (Edited)", targetPos + 1 + "Section 50".length);
    editor.view.dispatch(tr);
    expect(editor.getMarkdown()).toContain("## Section 50 (Edited)");
    expect(editor.getMarkdown()).toContain("# Long Virtualized Document");

    editor.commands.undo();
    expect(editor.getMarkdown()).not.toContain("(Edited)");
    expect(editor.getMarkdown()).toContain("## Section 50");
  });

  it("supports AllSelection without materializing the entire document and captures full clipboard content", () => {
    const markdown = createLongMarkdown(40); // 201 blocks
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      virtualization: { minBlocks: 40, overscanPx: 300 },
    }));

    editor.focus("all");
    // Still keeps the middle of the document virtualized.
    expect(editor.view.dom.querySelectorAll(".mdw-vblock").length).toBeGreaterThan(50);

    const captured = editor.clipboard.captureSelection();
    expect(captured?.content.markdown).toContain("# Long Virtualized Document");
    expect(captured?.content.markdown).toContain("## Section 40");
  });

  it("cleanly materializes all blocks when shrinking below minBlocks or printing", () => {
    const markdown = createLongMarkdown(30); // 151 blocks
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      virtualization: { minBlocks: 40, overscanPx: 300 },
    }));

    expect(editor.view.dom.querySelectorAll(".mdw-vblock").length).toBeGreaterThan(40);

    // beforeprint materializes every block; afterprint restores virtualization.
    window.dispatchEvent(new Event("beforeprint"));
    expect(editor.view.dom.querySelectorAll(".mdw-vblock").length).toBe(0);
    expect(editor.view.dom.querySelectorAll("table").length).toBe(30);

    window.dispatchEvent(new Event("afterprint"));
    expect(editor.view.dom.querySelectorAll(".mdw-vblock").length).toBeGreaterThan(40);

    // Deleting down to 2 blocks leaves zero hollow blocks.
    const firstChildSize = editor.view.state.doc.child(0).nodeSize;
    editor.view.dispatch(editor.view.state.tr.delete(firstChildSize, editor.view.state.doc.content.size));
    expect(editor.view.dom.querySelectorAll(".mdw-vblock").length).toBe(0);
  });

  it("validates virtualization options and cleans up on destroy", () => {
    expect(() => createEditor({
      element: createHost(),
      markdown: "hello",
      virtualization: { minBlocks: 0 },
    })).toThrow(RangeError);

    expect(() => createEditor({
      element: createHost(),
      markdown: "hello",
      virtualization: { overscanPx: -10 },
    })).toThrow(RangeError);

    const host = createHost();
    const editor = createEditor({
      element: host,
      markdown: createLongMarkdown(30),
      virtualization: { minBlocks: 40 },
    });
    editor.destroy();
    expect(host.childNodes.length).toBe(0);
  });

  it("gates large-document content-visibility class at 120 top-level blocks", () => {
    const editor = track(createEditor({
      element: createHost(),
      markdown: "# Short\n\nJust two paragraphs.",
    }));

    expect(editor.view.dom.classList.contains("mdw-large-doc")).toBe(false);

    editor.commands.resetMarkdown(createLongMarkdown(30)); // 151 blocks
    expect(editor.view.dom.classList.contains("mdw-large-doc")).toBe(true);

    editor.commands.resetMarkdown("# Back to short");
    expect(editor.view.dom.classList.contains("mdw-large-doc")).toBe(false);
  });

  it("preserves untouched live block DOM nodes across structural edits and large window transitions", async () => {
    const markdown = createLongMarkdown(50); // 251 top-level blocks
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      virtualization: { minBlocks: 40, overscanPx: 400 },
    }));

    // Jump selection to the last section (Section 50) so blocks near the end materialize
    // while initial blocks at the top become eligible to unmount.
    let targetHeadingPos = -1;
    let targetParagraphPos = -1;
    let nextBlockPos = -1;
    editor.view.state.doc.descendants((node, pos) => {
      if (node.type.name === "heading" && node.textContent === "Section 50") {
        targetHeadingPos = pos;
        return false;
      }
      if (targetHeadingPos > 0 && targetParagraphPos < 0 && node.type.name === "paragraph") {
        targetParagraphPos = pos;
        return false;
      }
      if (targetParagraphPos > 0 && nextBlockPos < 0 && pos > targetParagraphPos && node.isBlock) {
        nextBlockPos = pos;
        return false;
      }
      return true;
    });
    expect(targetParagraphPos).toBeGreaterThan(0);

    editor.focus({ anchor: targetParagraphPos + 1 });
    await Promise.resolve(); // flush pass 2 microtask

    const untouchedHeadingDom = editor.view.nodeDOM(targetHeadingPos);
    const untouchedParagraphDom = editor.view.nodeDOM(targetParagraphPos);
    expect(untouchedHeadingDom).toBeInstanceOf(HTMLHeadingElement);
    expect(untouchedParagraphDom).toBeInstanceOf(HTMLParagraphElement);

    // Perform structural edits (insert new block, undo) right after the untouched paragraph.
    const insertPos = editor.view.state.doc.content.size;
    const pNode = editor.view.state.schema.nodes.paragraph!.create(
      null,
      editor.view.state.schema.text("Appended paragraph"),
    );
    editor.view.dispatch(editor.view.state.tr.insert(insertPos, pNode));
    await Promise.resolve();

    // Untouched sibling DOM nodes MUST keep exact DOM identity (no flash/recreation)!
    expect(editor.view.nodeDOM(targetHeadingPos)).toBe(untouchedHeadingDom);
    expect(editor.view.nodeDOM(targetParagraphPos)).toBe(untouchedParagraphDom);

    editor.commands.undo();
    await Promise.resolve();

    expect(editor.view.nodeDOM(targetHeadingPos)).toBe(untouchedHeadingDom);
    expect(editor.view.nodeDOM(targetParagraphPos)).toBe(untouchedParagraphDom);
  });

  it("does not emit external state invalidation events during internal virtualization updates", async () => {
    const markdown = createLongMarkdown(50);
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      virtualization: { minBlocks: 40, overscanPx: 300 },
    }));

    const externalEvents: string[] = [];
    const unsubscribe = editor.subscribe("state", (event) => {
      if (event.origin === "external" || event.origin === "reset") {
        externalEvents.push(event.origin);
      }
    });

    try {
      window.dispatchEvent(new Event("beforeprint"));
      window.dispatchEvent(new Event("afterprint"));
      await Promise.resolve();
      expect(externalEvents).toEqual([]);
    } finally {
      unsubscribe();
    }
  });
});
