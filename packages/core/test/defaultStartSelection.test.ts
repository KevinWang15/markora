import { afterEach, describe, expect, it } from "vitest";
import { NodeSelection, TextSelection } from "prosemirror-state";
import { createEditor as createRootEditor, type MarkdownEditor } from "../src/index";
import { createEditor as createMinimalEditor } from "../src/minimal";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = (() => [] as unknown as DOMRectList);
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = (() => new DOMRect()) as () => DOMRect;
}

const entries = [
  ["root", createRootEditor],
  ["minimal", createMinimalEditor],
] as const;

const editors: MarkdownEditor[] = [];

function createHost() {
  const element = document.createElement("div");
  document.body.append(element);
  return element;
}

function track(editor: MarkdownEditor) {
  editors.push(editor);
  return editor;
}

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }
  document.body.replaceChildren();
});

describe.each(entries)("%s default start selection", (_label, createEditor) => {
  it("places a collapsed text caret at the first textblock instead of selecting a leading block atom", () => {
    const editor = track(createEditor({
      element: createHost(),
      markdown: "---\n\n# Heading\n\nBody text",
    }));

    expect(editor.view.state.doc.firstChild?.type.name).toBe("horizontal_rule");
    expect(editor.view.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.view.state.selection.empty).toBe(true);
    expect(editor.view.state.selection.$from.parent.type.name).toBe("heading");
    expect(editor.view.state.selection.from).toBe(editor.view.state.doc.firstChild!.nodeSize + 1);

    editor.commands.resetMarkdown("---\n\n---\n\nFirst paragraph");
    expect(editor.view.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.view.state.selection.empty).toBe(true);
    expect(editor.view.state.selection.$from.parent.textContent).toBe("First paragraph");

    editor.focus("end");
    editor.focus("start");
    expect(editor.view.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.view.state.selection.empty).toBe(true);
    expect(editor.view.state.selection.$from.parent.textContent).toBe("First paragraph");
  });

  it("falls back cleanly when a document has only block atoms and no textblocks", () => {
    const editor = track(createEditor({
      element: createHost(),
      markdown: "---",
    }));

    expect(editor.view.state.doc.childCount).toBe(1);
    expect(editor.view.state.selection).toBeInstanceOf(NodeSelection);
    expect(editor.view.state.selection.from).toBe(0);
  });
});
