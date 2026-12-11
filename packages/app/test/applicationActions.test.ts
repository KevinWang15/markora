import { describe, expect, it, vi } from "vitest";
import { createApplicationActions, matchApplicationShortcut, type ApplicationActionBindings } from "../src/applicationActions";

function bindings(undo: ApplicationActionBindings["undo"]): ApplicationActionBindings {
  const disabled = { enabled: () => false, run() {} };
  return {
    undo, redo: disabled, new: disabled, newWindow: disabled, open: disabled, openFolder: disabled, quickOpen: disabled, commandPalette: disabled,
    save: disabled, saveAs: disabled, exportHtml: disabled, exportPdf: disabled, math: disabled,
    search: disabled, source: disabled, sidebar: disabled, toolbar: disabled, focus: disabled, typewriter: disabled,
    splitRight: disabled, splitDown: disabled, toggleZoomPane: disabled, focusNextPane: disabled, focusPreviousPane: disabled,
    link: disabled, table: disabled, horizontalRule: disabled, paragraph: disabled,
    heading1: disabled, heading2: disabled, heading3: disabled, heading4: disabled, heading5: disabled, heading6: disabled,
    blockquote: disabled, codeBlock: disabled, bulletList: disabled, orderedList: disabled, taskList: disabled,
    copyMarkdown: disabled, preferences: disabled, shortcuts: disabled, zoomIn: disabled, zoomOut: disabled, zoomReset: disabled,
    closeTab: disabled, nextTab: disabled, previousTab: disabled, findInFolder: disabled,
  };
}

describe("application command routing", () => {
  it("rechecks availability and uses current handlers for nested menu actions", () => {
    const old = vi.fn();
    const current = vi.fn();
    let enabled = true;
    let currentBindings = bindings({ enabled: () => enabled, run: old });
    const actions = createApplicationActions(() => currentBindings);
    const menu = actions.bindHistoryMenu([{ type: "submenu", id: "edit", label: "Edit", items: [{ type: "action", id: "history.undo", label: "Undo", run: vi.fn() }] }]);
    const submenu = menu[0];
    if (submenu.type !== "submenu" || submenu.items[0].type !== "action") throw Error("missing action");
    const invoke = () => submenu.items[0].type === "action" && submenu.items[0].run(null!);
    enabled = false;
    invoke();
    expect(old).not.toHaveBeenCalled();
    currentBindings = bindings({ enabled: () => true, run: current });
    invoke();
    expect(current).toHaveBeenCalledOnce();
    expect(old).not.toHaveBeenCalled();
  });

  it("keeps execution-only DOM guards out of presentation availability", () => {
    const run = vi.fn();
    const actions = createApplicationActions(() => bindings({ enabled: () => true, run }), () => false);
    expect(actions.can("undo")).toBe(true);
    expect(actions.run("undo")).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("leaves input history, composition and unsupported modifiers alone", () => {
    const event = { key: "z", code: "KeyZ", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, isComposing: false };
    expect(matchApplicationShortcut(event, false)).toBeNull();
    expect(matchApplicationShortcut(event, true)).toBe("undo");
    expect(matchApplicationShortcut({ ...event, shiftKey: true }, true)).toBe("redo");
    expect(matchApplicationShortcut({ ...event, isComposing: true }, true)).toBeNull();
    expect(matchApplicationShortcut({ ...event, altKey: true }, true)).toBeNull();
    expect(matchApplicationShortcut({ ...event, key: "s", shiftKey: true }, true)).toBe("saveAs");
    expect(matchApplicationShortcut({ ...event, key: "n", shiftKey: true }, true)).toBe("newWindow");
    expect(matchApplicationShortcut({ ...event, key: "x", altKey: true }, true)).toBeNull();
  });

  it("routes view, link and zoom shortcuts across keyboard layouts", () => {
    const event = { key: "f", code: "KeyF", ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, isComposing: false };
    expect(matchApplicationShortcut(event, true)).toBe("focus");
    expect(matchApplicationShortcut({ ...event, shiftKey: false }, true)).toBe("search");
    expect(matchApplicationShortcut({ ...event, key: "?", code: "Slash" }, true)).toBe("shortcuts");
    expect(matchApplicationShortcut({ ...event, key: "/", code: "Slash", shiftKey: false }, true)).toBe("source");
    expect(matchApplicationShortcut({ ...event, key: "|", code: "Backslash" }, true)).toBe("sidebar");
    expect(matchApplicationShortcut({ ...event, key: "B", code: "KeyB", shiftKey: true }, true)).toBe("sidebar");
    expect(matchApplicationShortcut({ ...event, key: "k", code: "KeyK", shiftKey: false }, true)).toBe("link");
    expect(matchApplicationShortcut({ ...event, key: "=", code: "Equal", shiftKey: false }, true)).toBe("zoomIn");
    expect(matchApplicationShortcut({ ...event, key: "+", code: "Equal" }, true)).toBe("zoomIn");
    expect(matchApplicationShortcut({ ...event, key: "+", code: "NumpadAdd", shiftKey: false }, true)).toBe("zoomIn");
    expect(matchApplicationShortcut({ ...event, key: "-", code: "Minus", shiftKey: false }, true)).toBe("zoomOut");
    expect(matchApplicationShortcut({ ...event, key: "_", code: "Minus", shiftKey: true }, true)).toBe("zoomOut");
    expect(matchApplicationShortcut({ ...event, key: "-", code: "NumpadSubtract", shiftKey: false }, true)).toBe("zoomOut");
    expect(matchApplicationShortcut({ ...event, key: "0", code: "Digit0", shiftKey: false }, true)).toBe("zoomReset");
    expect(matchApplicationShortcut({ ...event, key: "0", code: "Digit0", shiftKey: false }, false)).toBe("zoomReset");
    expect(matchApplicationShortcut({ ...event, key: "0", code: "Numpad0", shiftKey: false }, true)).toBe("zoomReset");
    expect(matchApplicationShortcut({ ...event, key: "0", code: "Digit0", shiftKey: true }, true)).toBe("zoomReset");
    expect(matchApplicationShortcut({ ...event, key: "0", code: "Digit0", altKey: true, shiftKey: false }, true)).toBe("paragraph");
    expect(matchApplicationShortcut({ ...event, key: "0", code: "Digit0", altKey: true, shiftKey: false }, false)).toBeNull();
    expect(matchApplicationShortcut({ ...event, key: "2", code: "Digit2", shiftKey: false }, true)).toBe("heading2");
    expect(matchApplicationShortcut({ ...event, key: "2", code: "Digit2", shiftKey: false }, false)).toBeNull();
    expect(matchApplicationShortcut({ ...event, key: "t", code: "KeyT", shiftKey: false }, true)).toBe("table");
    expect(matchApplicationShortcut({ ...event, key: "q", code: "KeyQ", shiftKey: true }, true)).toBe("blockquote");
    expect(matchApplicationShortcut({ ...event, key: "k", code: "KeyK", shiftKey: true }, true)).toBe("codeBlock");
    expect(matchApplicationShortcut({ ...event, key: "}", code: "BracketRight", shiftKey: true }, true)).toBe("bulletList");
    expect(matchApplicationShortcut({ ...event, key: "{", code: "BracketLeft", shiftKey: true }, true)).toBe("orderedList");
    expect(matchApplicationShortcut({ ...event, key: "l", code: "KeyL", shiftKey: true }, true)).toBe("taskList");
    expect(matchApplicationShortcut({ ...event, key: "c", code: "KeyC", shiftKey: true }, true)).toBe("copyMarkdown");
    expect(matchApplicationShortcut({ ...event, key: "p", code: "KeyP", shiftKey: false }, false)).toBe("quickOpen");
    expect(matchApplicationShortcut({ ...event, key: "o", code: "KeyO", shiftKey: true }, false)).toBe("openFolder");
    expect(matchApplicationShortcut({ ...event, key: ",", code: "Comma", shiftKey: false }, false)).toBe("preferences");
    expect(matchApplicationShortcut({ ...event, key: "k", metaKey: false, ctrlKey: false, shiftKey: false }, true)).toBeNull();
  });
});

describe("tab shortcuts", () => {
  const base = { key: "", code: "", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false };
  it("maps close, cycle and find-in-folder shortcuts", () => {
    expect(matchApplicationShortcut({ ...base, key: "w", code: "KeyW" }, false)).toBe("closeTab");
    expect(matchApplicationShortcut({ ...base, key: "Tab", code: "Tab" }, true)).toBe("nextTab");
    expect(matchApplicationShortcut({ ...base, key: "Tab", code: "Tab", shiftKey: true }, true)).toBe("previousTab");
    expect(matchApplicationShortcut({ ...base, key: "PageDown", code: "PageDown" }, false)).toBe("nextTab");
    expect(matchApplicationShortcut({ ...base, key: "PageUp", code: "PageUp" }, false)).toBe("previousTab");
    expect(matchApplicationShortcut({ ...base, key: "H", code: "KeyH", shiftKey: true }, false)).toBe("findInFolder");
    expect(matchApplicationShortcut({ ...base, key: "\\", code: "Backslash" }, false)).toBe("splitRight");
    expect(matchApplicationShortcut({ ...base, key: "\\", code: "Backslash", altKey: true }, false)).toBe("splitDown");
    expect(matchApplicationShortcut({ ...base, key: "Enter", code: "Enter", shiftKey: true }, false)).toBe("toggleZoomPane");
    expect(matchApplicationShortcut({ ...base, key: "ArrowRight", code: "ArrowRight", altKey: true }, false)).toBe("focusNextPane");
    expect(matchApplicationShortcut({ ...base, key: "ArrowLeft", code: "ArrowLeft", altKey: true }, false)).toBe("focusPreviousPane");
  });
});
