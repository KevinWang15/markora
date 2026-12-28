import { afterEach, describe, expect, it, vi } from "vitest";
import { createEditor, type MarkdownEditor } from "../src";
import { createBlockHandlesExtension } from "../src/block-handles";
import { createSlashCommandsExtension } from "../src/slash";
import { createCommentsExtension } from "../src/comments";
import { createCollabExtension, Y } from "../src/collab";

Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const editors: MarkdownEditor[] = [];
function host() {
  const element = document.createElement("div");
  document.body.append(element);
  return element;
}
function setup(markdown = "First\n\nSecond", enabled = true) {
  const element = host();
  const handles = createBlockHandlesExtension({ enabled });
  const slash = createSlashCommandsExtension();
  const editor = createEditor({ element, markdown, extensions: [handles, slash] });
  editors.push(editor);
  return { element, editor, handles: editor.extensions.get(handles), slash: editor.extensions.get(slash) };
}
function key(target: HTMLElement, key: string) {
  const event = new KeyboardEvent("keydown", { key, altKey: key === "F10", bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}
function focusGrip(editor: MarkdownEditor) {
  key(editor.view.dom, "F10");
  const grip = editor.view.dom.parentElement!.querySelector<HTMLButtonElement>(".mdw-block-grip")!;
  grip.focus();
  return grip;
}
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

describe("opt-in block handles", () => {
  it("mounts only when enabled and editable, and removes everything on destroy", () => {
    const { element, editor, handles } = setup(undefined, false);
    const bar = () => element.querySelector<HTMLElement>(".mdw-block-handles");
    expect(bar()).toBeNull();
    handles.commands.setEnabled(true);
    expect(bar()?.hidden).toBe(true);
    expect(editor.view.dom.contains(bar())).toBe(false);
    editor.updateOptions({ editable: false });
    expect(bar()).toBeNull();
    editor.updateOptions({ editable: true });
    expect(bar()?.hidden).toBe(true);
    handles.commands.setEnabled(false);
    expect(bar()).toBeNull();
    handles.commands.setEnabled(true);
    editor.destroy();
    expect(element.hasAttribute("data-mdw-block-handles")).toBe(false);
    expect(element.childElementCount).toBe(0);
  });

  it("opens the same menu without editing, filters, handles zero results and cancels", () => {
    const { editor, element, slash } = setup();
    const before = editor.view.state;
    key(editor.view.dom, "F10");
    element.querySelector<HTMLButtonElement>(".mdw-block-add")!.click();
    expect(slash.state.getActiveState()?.blockPos).toBe(0);
    expect(element.querySelector(".mdw-slash-placeholder")).toBeNull();
    for (const char of "zzzz") key(editor.view.dom, char);
    expect(document.querySelector(".mdw-slash-empty")).toBeTruthy();
    expect(key(editor.view.dom, "Enter").defaultPrevented).toBe(true);
    key(editor.view.dom, "Backspace");
    expect(slash.state.getActiveState()?.query).toBe("zzz");
    key(editor.view.dom, "Escape");
    expect(slash.state.isOpen()).toBe(false);
    expect(editor.view.state.doc).toBe(before.doc);
    expect(editor.view.state.selection.eq(before.selection)).toBe(true);
    expect(editor.commands.undo()).toBe(false);
  });

  it("dismisses the insert menu on disable and hides the plus without slash commands", () => {
    const { editor, handles, slash, element } = setup();
    slash.commands.openAfterBlock(0);
    handles.commands.setEnabled(false);
    expect(slash.state.isOpen()).toBe(false);
    slash.commands.setEnabled(false);
    handles.commands.setEnabled(true);
    focusGrip(editor);
    expect(element.querySelector<HTMLButtonElement>(".mdw-block-add")?.hidden).toBe(true);
    expect(editor.getMarkdown()).toBe("First\n\nSecond");
  });

  it("uses runtime items at the chosen block, preserving the original text and neighbors", () => {
    const { editor, slash } = setup();
    const run = vi.fn(({ view, range, deleteTrigger }) => {
      deleteTrigger();
      view.dispatch(view.state.tr.insertText("Inserted", range.from, range.to));
    });
    slash.commands.registerItem({ id: "custom", label: "Custom", run });
    expect(slash.commands.openAfterBlock(1)).toBe(false);
    expect(slash.commands.openAfterBlock(0)).toBe(true);
    for (const char of "custom") key(editor.view.dom, char);
    key(editor.view.dom, "Enter");
    expect(run).toHaveBeenCalledOnce();
    expect(editor.getMarkdown()).toBe("First\n\nInserted\n\nSecond");
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getMarkdown()).toBe("First\n\nSecond");
  });

  it("reuses an empty paragraph and cancels stale anchors on edits", () => {
    const { editor, slash } = setup("");
    slash.commands.openAfterBlock(0);
    editor.view.dispatch(editor.view.state.tr.insertText("Change"));
    expect(slash.state.isOpen()).toBe(false);
    editor.view.dispatch(editor.view.state.tr.delete(1, 7));
    slash.commands.openAfterBlock(0);
    key(editor.view.dom, "Enter");
    expect(editor.view.state.doc.childCount).toBe(1);
    expect(editor.view.state.doc.firstChild?.type.name).toBe("ordered_list");
  });

  it("previews a drag without writing, ignores stale drops and commits once on release", () => {
    const { editor, element } = setup();
    const { view } = editor;
    const initial = view.state.doc;
    const grip = element.querySelector<HTMLButtonElement>(".mdw-block-grip")!;
    const line = element.querySelector<HTMLElement>(".mdw-block-drop")!;
    grip.setPointerCapture = vi.fn();
    grip.hasPointerCapture = () => false;
    element.getBoundingClientRect = () => new DOMRect(0, 0, 500, 200);
    [...view.dom.children].forEach((block, i) => {
      block.getBoundingClientRect = () => new DOMRect(50, i * 40, 450, 30);
    });
    const pointer = (target: HTMLElement, type: string, y: number) => {
      target.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, bubbles: true, button: 0, clientX: 60, clientY: y,
      }));
    };
    const drag = () => {
      pointer(element, "pointermove", 10);
      pointer(grip, "pointerdown", 10);
      pointer(grip, "pointermove", 68);
      expect(line.hidden).toBe(false);
    };
    drag();
    expect(view.state.doc).toBe(initial);
    key(view.dom, "Escape");
    pointer(grip, "pointerup", 68);
    expect(view.state.doc).toBe(initial);
    drag();
    view.dispatch(view.state.tr.insertText("!", 6));
    expect(line.hidden).toBe(true);
    pointer(grip, "pointerup", 68);
    expect(editor.getMarkdown()).toBe("First!\n\nSecond");
    drag();
    pointer(grip, "pointerup", 68);
    expect(editor.getMarkdown()).toBe("Second\n\nFirst!");
    editor.commands.undo();
    expect(editor.getMarkdown()).toBe("First!\n\nSecond");
  });

  it("moves a whole list with marks and preserves the node and a single undo step", () => {
    const { editor } = setup("- **One**\n- Two\n\nLast");
    const doc = editor.view.state.doc;
    const grip = focusGrip(editor);
    key(grip, "ArrowUp");
    expect(editor.view.state.doc).toBe(doc);
    key(grip, "ArrowDown");
    expect(editor.view.state.doc.lastChild).toBe(doc.firstChild);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.view.state.doc.eq(doc)).toBe(true);
    expect(editor.commands.redo()).toBe(true);
    expect(editor.view.state.doc.firstChild?.textContent).toBe("Last");
  });

  it("moves comments with the block and keeps them attached through undo", () => {
    const comments = createCommentsExtension({ selectionAction: false });
    const editor = createEditor({ element: host(), markdown: "Alpha\n\nBeta\n\nAlpha", extensions: [createBlockHandlesExtension(), comments] });
    editors.push(editor);
    const api = editor.extensions.get(comments);
    api.commands.createThread({ from: 1, to: 6, id: "t", body: "Check this" });
    key(focusGrip(editor), "ArrowDown");
    expect(api.state.getThread("t")).toMatchObject({ from: 7, to: 12, orphaned: false });
    editor.commands.undo();
    expect(api.state.getThread("t")).toMatchObject({ from: 1, to: 6, orphaned: false });
  });

  it("syncs one move and undo with another Yjs editor", () => {
    const doc = new Y.Doc();
    const first = createEditor({ element: host(), extensions: [
      createBlockHandlesExtension(), createCollabExtension({ doc, initialMarkdown: "A\n\nB" }),
    ] });
    const second = createEditor({ element: host(), extensions: [createCollabExtension({ doc })] });
    editors.push(first, second);
    key(focusGrip(first), "ArrowDown");
    expect(second.getMarkdown()).toBe("B\n\nA");
    expect(first.commands.undo()).toBe(true);
    expect(second.getMarkdown()).toBe("A\n\nB");
  });
});
