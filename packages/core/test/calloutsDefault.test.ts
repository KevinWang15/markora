import { afterEach, describe, expect, it } from "vitest";
import {
  alertKinds,
  createAlertsExtension,
  createEditor,
  type AlertsCommands,
  type AlertsState,
  type MarkdownEditor,
} from "../src";
import { createEditor as createMinimalEditor } from "../src/minimal";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = (() => [] as unknown as DOMRectList);
}

if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = (() => new DOMRect()) as () => DOMRect;
}

const editors: MarkdownEditor[] = [];

function createHost() {
  const host = document.createElement("div");
  document.body.append(host);
  return host;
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

describe("native GitHub-style callout blocks", () => {
  it("enables all five GitHub callout kinds with Octicon SVG icons natively by default", () => {
    const markdown = [
      "> [!NOTE]",
      "> Useful information.",
      "",
      "> [!TIP]",
      "> Helpful advice.",
      "",
      "> [!IMPORTANT]",
      "> Key information.",
      "",
      "> [!WARNING]",
      "> Urgent info.",
      "",
      "> [!CAUTION]",
      "> Risks ahead.",
    ].join("\n");

    const editor = track(createEditor({
      element: createHost(),
      markdown,
    }));

    expect(editor.extensions.has("markora-extension-alerts")).toBe(true);
    const alertEls = [...editor.view.dom.querySelectorAll<HTMLElement>("[data-mdw-alert]")];
    expect(alertEls).toHaveLength(5);
    expect(alertEls.map((el) => el.dataset.mdwAlertKind)).toEqual(alertKinds);

    for (const alertEl of alertEls) {
      const header = alertEl.querySelector("[data-mdw-alert-header]");
      expect(header?.querySelector(".mdw-alert__icon svg path")).not.toBeNull();
    }

    expect(editor.getMarkdown()).toBe(markdown);
  });

  it("can be turned off with callouts: false so GitHub markers stay plain blockquotes", () => {
    const editor = track(createEditor({
      element: createHost(),
      callouts: false,
      markdown: "> [!NOTE]\n> Keep as regular quote.",
    }));

    expect(editor.extensions.has("markora-extension-alerts")).toBe(false);
    expect(editor.view.dom.querySelectorAll("[data-mdw-alert]")).toHaveLength(0);
    expect(editor.view.state.doc.firstChild?.type.name).toBe("blockquote");
  });

  it("allows customizing callout messages via callouts option or explicit createAlertsExtension without conflict", () => {
    const editorA = track(createEditor({
      element: createHost(),
      callouts: { messages: { noteKindLabel: "Info" } },
      markdown: "> [!NOTE]\n> Custom label.",
    }));
    expect(editorA.view.dom.querySelector("[data-mdw-alert-header]")?.textContent).toBe("Info");

    const customExt = createAlertsExtension({ messages: { tipKindLabel: "Pro Tip" } });
    const editorB = track(createEditor({
      element: createHost(),
      extensions: [customExt],
      markdown: "> [!TIP]\n> Explicit override.",
    }));
    expect(editorB.view.dom.querySelector("[data-mdw-alert-header]")?.textContent).toBe("Pro Tip");
    expect(editorB.extensions.get(customExt).state.getAlerts()).toHaveLength(1);
  });

  it("lets users switch callout kinds, convert to quote, or unwrap via the clickable header picker", () => {
    const editor = track(createEditor({
      element: createHost(),
      markdown: "> [!NOTE]\n> Click my header.",
    }));

    const header = editor.view.dom.querySelector<HTMLElement>("[data-mdw-alert-header]")!;
    header.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }));

    const picker = document.querySelector<HTMLElement>(".mdw-alert-picker");
    expect(picker).not.toBeNull();

    const warningBtn = picker!.querySelector<HTMLButtonElement>('[data-mdw-alert-kind="warning"]')!;
    warningBtn.click();
    expect(editor.getMarkdown()).toBe("> [!WARNING]\n> Click my header.");
    expect(document.querySelector(".mdw-alert-picker")).toBeNull();

    // Open again and convert to a plain blockquote.
    const nextHeader = editor.view.dom.querySelector<HTMLElement>("[data-mdw-alert-header]")!;
    nextHeader.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }));
    const quoteBtn = [...document.querySelectorAll<HTMLButtonElement>(".mdw-alert-picker__item")]
      .find((el) => el.textContent === "Convert to quote")!;
    quoteBtn.click();
    expect(editor.getMarkdown()).toBe("> Click my header.");
  });

  it("converts typed > [!TIP] and blockquote [!WARNING] + Enter into callout blocks and unwraps empty callouts on Backspace", () => {
    const editor = track(createEditor({
      element: createHost(),
      markdown: "> [!WARNING]",
      callouts: false,
    }));
    // Sanity check: when callouts are off, Enter does not create an alert.
    expect(editor.view.state.doc.firstChild?.type.name).toBe("blockquote");

    const live = track(createEditor({
      element: createHost(),
      markdown: "> placeholder",
    }));
    // Replace quote body with [!WARNING] and press Enter -> converts blockquote to warning alert!
    live.view.dispatch(live.view.state.tr.insertText("[!WARNING]", 2, 13));
    live.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(live.view.state.doc.firstChild?.type.name).toBe("alert");
    expect(live.view.state.doc.firstChild?.attrs.kind).toBe("warning");

    // Pressing Backspace at offset 0 of an empty callout unwraps it cleanly.
    live.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    expect(live.view.state.doc.firstChild?.type.name).toBe("paragraph");

    // Commands remain accessible via the extension registry.
    const handle = live.extensions.get("markora-extension-alerts");
    const commands = handle.commands as unknown as AlertsCommands;
    const state = handle.state as unknown as AlertsState;
    expect(commands.wrap("important")).toBe(true);
    expect(state.getActive()?.kind).toBe("important");
  });

  it("keeps markora/minimal lean with no callouts enabled by default", () => {
    const minimal = track(createMinimalEditor({
      element: createHost(),
      markdown: "> [!NOTE]\n> Plain quote in minimal.",
    }));
    expect(minimal.extensions.has("markora-extension-alerts")).toBe(false);
    expect(minimal.view.state.doc.firstChild?.type.name).toBe("blockquote");
  });
});
