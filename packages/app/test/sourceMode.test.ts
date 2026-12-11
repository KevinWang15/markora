import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createEditor, type MarkdownEditor } from "markora";
import { TextSelection } from "markora/extension-api";
import { DocumentController } from "../src/DocumentController";
import type { SourceEditorHandle } from "../src/SourceEditor";
import { useSourceMode } from "../src/useSourceMode";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = (() => [] as unknown as DOMRectList);
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = (() => new DOMRect()) as () => DOMRect;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function setup() {
  const controller = new DocumentController("original");
  const reconcile = vi.fn();
  const focus = vi.fn();
  const issues = vi.fn((): Array<{ message: string }> => []);
  const editor = { view: { composing: false }, commands: { reconcileMarkdown: reconcile },
    state: { tableIssues: issues }, focus, flushChange: vi.fn() } as unknown as MarkdownEditor;
  const onError = vi.fn();
  const options = { controller, editorRef: { current: editor }, sourceEditorRef: { current: null },
    viewportRef: { current: null }, finishEditing: () => true,
    onSourceEntry: (markdown: string) => controller.edit(markdown), onError };
  return { ...renderHook(() => useSourceMode(options)), controller, reconcile, focus, issues, onError };
}

it("keeps source editing active when reconciliation fails and allows retry", () => {
  const { result, controller, reconcile, onError } = setup();
  act(() => result.current.toggleSourceMode());
  controller.edit("changed");
  reconcile.mockImplementationOnce(() => { throw new Error("cannot parse"); });
  act(() => result.current.toggleSourceMode());
  expect(result.current.sourceMode).toBe(true);
  expect(result.current.sourceModeRef.current).toBe(true);
  expect(controller.markdown).toBe("changed");
  expect(onError).toHaveBeenCalledOnce();
  act(() => result.current.toggleSourceMode());
  expect(result.current.sourceMode).toBe(false);
  expect(reconcile).toHaveBeenLastCalledWith("changed");
});

it("requires conversion review before entering source with lossy table structure", () => {
  const { result, issues } = setup();
  issues.mockReturnValue([{ message: "Merged cells" }]);
  act(() => result.current.toggleSourceMode());
  expect(result.current.sourceMode).toBe(false);
  expect(result.current.warning).toBe("Merged cells");
  act(() => { result.current.dismissWarning(); result.current.toggleSourceMode(true); });
  expect(result.current.sourceMode).toBe(true);
  expect(result.current.warning).toBeNull();
});

it("does not let a deferred rich-view focus steal focus after reentering source", () => {
  let frame!: FrameRequestCallback;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frame = callback; return 1; });
  const { result, focus } = setup();
  act(() => result.current.toggleSourceMode());
  act(() => result.current.toggleSourceMode());
  act(() => result.current.toggleSourceMode());
  act(() => frame(0));
  expect(result.current.sourceMode).toBe(true);
  expect(focus).not.toHaveBeenCalled();
});

it("syncs cursor positions bidirectionally between Rich and Source mode", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const initialMarkdown = "# Heading\n\nHello **world** and `code` here.";
  const editor = createEditor({ element: host, markdown: initialMarkdown });
  try {
    const controller = new DocumentController(editor.getMarkdown());
    // Place rich cursor right inside "world" (between "wo" and "rld").
    let worldPos = -1;
    editor.view.state.doc.descendants((node, pos) => {
      if (worldPos >= 0) return false;
      if (node.isText && node.text?.includes("world")) {
        worldPos = pos + node.text.indexOf("world") + 2;
        return false;
      }
      return true;
    });
    expect(worldPos).toBeGreaterThan(0);
    editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, worldPos)));

    let capturedOffset = 0;
    const sourceHandle = {
      isComposing: () => false,
      captureView: () => ({
        markdown: controller.markdown,
        selection: { anchor: capturedOffset, head: capturedOffset },
        scroll: {} as never,
      }),
    } as unknown as SourceEditorHandle;

    const { result } = renderHook(() => useSourceMode({
      controller,
      editorRef: { current: editor },
      sourceEditorRef: { current: sourceHandle },
      viewportRef: { current: null },
      finishEditing: () => true,
      onSourceEntry: (md) => controller.edit(md),
      onError: vi.fn(),
    }));

    // Rich -> Source: expects exact offset inside **wo|rld**
    act(() => result.current.toggleSourceMode());
    expect(result.current.sourceMode).toBe(true);
    expect(result.current.syncTarget?.selection).toEqual({
      anchor: controller.markdown.indexOf("world") + 2,
      head: controller.markdown.indexOf("world") + 2,
    });

    // Move source cursor inside `co|de` and toggle Source -> Rich
    capturedOffset = controller.markdown.indexOf("code") + 2;
    act(() => result.current.toggleSourceMode());
    expect(result.current.sourceMode).toBe(false);

    let expectedCodePos = -1;
    editor.view.state.doc.descendants((node, pos) => {
      if (expectedCodePos >= 0) return false;
      if (node.isText && node.text?.includes("code")) {
        expectedCodePos = pos + node.text.indexOf("code") + 2;
        return false;
      }
      return true;
    });
    expect(editor.view.state.selection.head).toBe(expectedCodePos);
  } finally {
    editor.destroy();
    host.remove();
  }
});
