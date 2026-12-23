import { TextSelection } from "prosemirror-state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEditor, type MarkdownEditor } from "../src";
import {
  createSlashCommandsExtension,
  detectSlashQuery,
  filterSlashCommands,
  type SlashCommandActiveState,
  type SlashCommandItem,
} from "../src/slash";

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

function typeInEditor(editor: MarkdownEditor, text: string) {
  const { from, to } = editor.view.state.selection;
  editor.view.dispatch(editor.view.state.tr.insertText(text, from, to));
}

function pressKey(editor: MarkdownEditor, key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  editor.view.dom.dispatchEvent(event);
  return event;
}

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }
  document.body.replaceChildren();
});

describe("markora/slash extensible slash commands", () => {
  it("detects slash queries cleanly at paragraph start and optionally inline", () => {
    expect(detectSlashQuery("/")).toEqual({ query: "", triggerLength: 1 });
    expect(detectSlashQuery("/div")).toEqual({ query: "div", triggerLength: 4 });
    expect(detectSlashQuery("hello /div")).toBeNull();
    expect(detectSlashQuery("https://example.com")).toBeNull();
    expect(detectSlashQuery("/two words")).toBeNull();

    expect(detectSlashQuery("hello /div", { allowInline: true })).toEqual({
      query: "div",
      triggerLength: 4,
    });
    expect(detectSlashQuery("and/or", { allowInline: true })).toBeNull();
    expect(detectSlashQuery(":code", { trigger: ":" })).toEqual({
      query: "code",
      triggerLength: 5,
    });
  });

  it("shows inline 'Type a keyword' placeholder on / and removes it when typing or pressing Escape", () => {
    const editor = track(createEditor({
      element: createHost(),
      slashCommands: true,
    }));

    typeInEditor(editor, "/");

    const placeholder = editor.view.dom.querySelector(".mdw-slash-placeholder");
    expect(placeholder?.textContent).toBe("Type a keyword");
    expect(editor.getMarkdown()).toBe("/");

    const menu = document.querySelector(".mdw-slash-menu");
    expect(menu).not.toBeNull();
    const groups = [...document.querySelectorAll(".mdw-slash-group-label")].map((el) => el.textContent);
    expect(groups).toContain("Common");
    expect(groups).toContain("Callouts");

    // Typing a keyword hides the placeholder and filters items.
    typeInEditor(editor, "div");
    expect(editor.view.dom.querySelector(".mdw-slash-placeholder")).toBeNull();
    const visibleItems = [...document.querySelectorAll<HTMLButtonElement>(".mdw-slash-item")];
    expect(visibleItems).toHaveLength(1);
    expect(visibleItems[0]?.dataset.slashId).toBe("divider");

    // Pressing Escape dismisses menu without deleting the text.
    pressKey(editor, "Escape");
    expect(document.querySelector(".mdw-slash-menu")).toBeNull();
    expect(editor.getMarkdown()).toBe("/div");
  });

  it("navigates with ArrowDown/ArrowUp and executes active command on Enter while removing /query", () => {
    const editor = track(createEditor({
      element: createHost(),
      slashCommands: true,
    }));

    typeInEditor(editor, "/");
    // Primary items start with ordered-list (0), bullet-list (1), code-block (2), quote (3), divider (4).
    pressKey(editor, "ArrowDown"); // 1: bullet-list
    pressKey(editor, "ArrowDown"); // 2: code-block
    pressKey(editor, "ArrowDown"); // 3: quote
    pressKey(editor, "ArrowDown"); // 4: divider

    const active = document.querySelector<HTMLButtonElement>('.mdw-slash-item[data-active="true"]');
    expect(active?.dataset.slashId).toBe("divider");

    pressKey(editor, "Enter");
    expect(document.querySelector(".mdw-slash-menu")).toBeNull();
    expect(editor.getMarkdown()).toContain("---");
    expect(editor.getMarkdown()).not.toContain("/");
  });

  it("hides Callout slash items automatically when callouts: false", () => {
    const editor = track(createEditor({
      element: createHost(),
      callouts: false,
      slashCommands: true,
    }));

    typeInEditor(editor, "/");
    const ids = [...document.querySelectorAll<HTMLButtonElement>(".mdw-slash-item")]
      .map((el) => el.dataset.slashId);
    expect(ids).not.toContain("callout-note");
    expect(ids).not.toContain("callout-tip");
    expect(ids).toContain("quote");
    expect(ids).toContain("divider");
  });

  it("supports extraItems, built-in overrides, exclusions, and runtime registerItem/unregisterItem/setEnabled", () => {
    const customRun = vi.fn(({ view }) => {
      view.dispatch(view.state.tr.insertText("CUSTOM_OK"));
      return true;
    });
    const customItem: SlashCommandItem = {
      id: "ai-draft",
      label: "Ask AI",
      group: "AI",
      icon: "sparkles",
      tone: "purple",
      keywords: "assistant magic",
      run: customRun,
    };

    const slashExt = createSlashCommandsExtension({
      extraItems: [
        customItem,
        {
          id: "divider",
          label: "Section break",
          group: "",
          order: 50,
          icon: "divider",
          tone: "orange",
          run: ({ editor }) => editor.commands.insertHorizontalRule(),
        },
      ],
      exclude: ["link"],
    });

    const editor = track(createEditor({
      element: createHost(),
      extensions: [slashExt],
    }));
    const handle = editor.extensions.get(slashExt);

    typeInEditor(editor, "/");
    const ids = [...document.querySelectorAll<HTMLButtonElement>(".mdw-slash-item")]
      .map((el) => el.dataset.slashId);
    expect(ids).not.toContain("link");
    expect(ids).toContain("ai-draft");
    expect(document.querySelector('[data-slash-id="divider"] .mdw-slash-label')?.textContent).toBe("Section break");

    // Register a new item dynamically at runtime.
    handle.commands.registerItem({
      id: "runtime-badge",
      label: "Runtime badge",
      group: "Dynamic",
      run: ({ view }) => {
        view.dispatch(view.state.tr.insertText("[RUNTIME]"));
      },
    });
    expect(handle.state.getItems().some((item) => item.id === "runtime-badge")).toBe(true);

    // Filter and run custom item.
    typeInEditor(editor, "ask");
    pressKey(editor, "Enter");
    expect(customRun).toHaveBeenCalledTimes(1);
    expect(editor.getMarkdown()).toBe("CUSTOM_OK");

    // Disable at runtime -> typing `/` does not open menu.
    handle.commands.setEnabled(false);
    editor.commands.resetMarkdown("");
    typeInEditor(editor, "/");
    expect(handle.state.isOpen()).toBe(false);
    expect(document.querySelector(".mdw-slash-menu")).toBeNull();

    // Unregister dynamic item.
    expect(handle.commands.unregisterItem("runtime-badge")).toBe(true);
    expect(handle.state.getItems().some((item) => item.id === "runtime-badge")).toBe(false);
  });

  it("supports headless custom UI rendering via renderMenu", () => {
    const snapshots: Array<SlashCommandActiveState | null> = [];
    const editor = track(createEditor({
      element: createHost(),
      slashCommands: {
        renderMenu: ({ state }) => {
          snapshots.push(state);
        },
      },
    }));

    typeInEditor(editor, "/task");
    expect(document.querySelector(".mdw-slash-menu")).toBeNull();
    const last = snapshots[snapshots.length - 1];
    expect(last?.query).toBe("task");
    expect(last?.items[0]?.id).toBe("task-list");
  });

  it("ranks exact/prefix label matches ahead of keyword and description matches", () => {
    const items: SlashCommandItem[] = [
      { id: "a", label: "Code block", description: "Insert note", run: () => {} },
      { id: "b", label: "Note callout", keywords: "alert info", run: () => {} },
      { id: "c", label: "Sticky note", keywords: "memo", run: () => {} },
    ];
    expect(filterSlashCommands("note", items).map((i) => i.id)).toEqual(["b", "c", "a"]);
  });

  it("preserves menu item DOM nodes on arrow navigation, skips disabled items, and supports open() + registerItems()", () => {
    const ran: string[] = [];
    const slashExt = createSlashCommandsExtension({
      items: [
        { id: "first", label: "First disabled", isEnabled: () => false, run: () => { ran.push("first"); } },
        { id: "second", label: "Second enabled", run: () => { ran.push("second"); } },
        { id: "third", label: "Third disabled", isEnabled: () => false, run: () => { ran.push("third"); } },
      ],
    });
    const editor = track(createEditor({
      element: createHost(),
      extensions: [slashExt],
    }));
    const handle = editor.extensions.get(slashExt);

    expect(handle.commands.registerItems([
      { id: "fourth", label: "Fourth enabled", run: () => { ran.push("fourth"); } },
    ])).toBe(true);

    // Programmatic open() inserts trigger and lands on the first enabled item ("second").
    expect(handle.commands.open()).toBe(true);
    expect(handle.state.isOpen()).toBe(true);

    const buttonsBefore = [...document.querySelectorAll<HTMLButtonElement>(".mdw-slash-item")];
    expect(buttonsBefore).toHaveLength(4);
    expect(document.querySelector<HTMLButtonElement>('.mdw-slash-item[data-active="true"]')?.dataset.slashId)
      .toBe("second");

    // ArrowDown skips disabled "third" and lands on "fourth" without rebuilding DOM buttons.
    pressKey(editor, "ArrowDown");
    const buttonsAfter = [...document.querySelectorAll<HTMLButtonElement>(".mdw-slash-item")];
    expect(buttonsAfter[0]).toBe(buttonsBefore[0]);
    expect(buttonsAfter[3]).toBe(buttonsBefore[3]);
    expect(document.querySelector<HTMLButtonElement>('.mdw-slash-item[data-active="true"]')?.dataset.slashId)
      .toBe("fourth");

    pressKey(editor, "Enter");
    expect(ran).toEqual(["fourth"]);
    expect(handle.state.isOpen()).toBe(false);
  });

  it("handles ArrowDown, ArrowUp, Escape, and Enter when adjacent to managed blocks or inside a callout", () => {
    const replaceRangeWithSlash = (editor: MarkdownEditor, from: number, to: number) => {
      const tr = editor.view.state.tr.insertText("/", from, to);
      tr.setSelection(TextSelection.create(tr.doc, from + 1));
      editor.view.dispatch(tr);
    };

    // 1) Paragraph directly ABOVE a fenced code block: ArrowDown must navigate the menu, not jump into the code block.
    const aboveCode = track(createEditor({
      element: createHost(),
      markdown: "placeholder\n\n```ts\nconst x = 1;\n```",
      slashCommands: true,
    }));
    replaceRangeWithSlash(aboveCode, 1, 1 + "placeholder".length);
    expect(document.querySelector(".mdw-slash-menu")).not.toBeNull();
    expect(document.querySelector<HTMLButtonElement>('.mdw-slash-item[data-active="true"]')?.dataset.slashId)
      .toBe("ordered-list");

    pressKey(aboveCode, "ArrowDown");
    expect(document.querySelector(".mdw-slash-menu")).not.toBeNull();
    expect(document.querySelector<HTMLButtonElement>('.mdw-slash-item[data-active="true"]')?.dataset.slashId)
      .toBe("bullet-list");

    pressKey(aboveCode, "ArrowDown");
    pressKey(aboveCode, "ArrowUp");
    expect(document.querySelector<HTMLButtonElement>('.mdw-slash-item[data-active="true"]')?.dataset.slashId)
      .toBe("bullet-list");

    pressKey(aboveCode, "Enter");
    expect(document.querySelector(".mdw-slash-menu")).toBeNull();
    expect(aboveCode.getMarkdown()).toMatch(/^[*+-] /m);
    expect(aboveCode.getMarkdown()).toContain("```ts");
    aboveCode.destroy();

    // 2) Paragraph directly BELOW a horizontal rule: ArrowUp must wrap inside the menu, not jump onto the HR.
    const belowHr = track(createEditor({
      element: createHost(),
      markdown: "---\n\nplaceholder",
      slashCommands: true,
    }));
    const endPos = belowHr.view.state.doc.content.size - 1;
    replaceRangeWithSlash(belowHr, endPos - "placeholder".length, endPos);
    expect(document.querySelector(".mdw-slash-menu")).not.toBeNull();
    pressKey(belowHr, "ArrowUp");
    expect(document.querySelector(".mdw-slash-menu")).not.toBeNull();
    const wrappedActive = document.querySelector<HTMLButtonElement>('.mdw-slash-item[data-active="true"]');
    expect(wrappedActive?.dataset.slashId).toBe("callout-caution");
    pressKey(belowHr, "ArrowDown");
    expect(document.querySelector<HTMLButtonElement>('.mdw-slash-item[data-active="true"]')?.dataset.slashId)
      .toBe("ordered-list");
    belowHr.destroy();

    // 3) Paragraph INSIDE a callout: ArrowDown/ArrowUp/Escape must operate on the menu, not leave or select the callout.
    const insideCallout = track(createEditor({
      element: createHost(),
      markdown: "> [!NOTE]\n> placeholder",
      slashCommands: true,
    }));
    const calloutTextEnd = insideCallout.view.state.doc.content.size - 2;
    replaceRangeWithSlash(insideCallout, calloutTextEnd - "placeholder".length, calloutTextEnd);
    expect(document.querySelector(".mdw-slash-menu")).not.toBeNull();
    pressKey(insideCallout, "ArrowDown");
    expect(document.querySelector(".mdw-slash-menu")).not.toBeNull();
    expect(document.querySelector<HTMLButtonElement>('.mdw-slash-item[data-active="true"]')?.dataset.slashId)
      .toBe("bullet-list");
    pressKey(insideCallout, "Escape");
    expect(document.querySelector(".mdw-slash-menu")).toBeNull();
    // Caret should still be a text selection inside the callout, not a NodeSelection of the callout.
    expect(insideCallout.view.state.selection.empty).toBe(true);
    expect(insideCallout.getMarkdown()).toContain("> /");
  });

  it("executes built-in /link, /image, and /callout-tip (including switching kind inside an alert) and keeps light mode on transparent hosts", () => {
    // 1) Transparent host in light mode must NOT force dark appearance on slash menu.
    const host = createHost();
    host.style.backgroundColor = "rgba(0, 0, 0, 0)";
    const editor = track(createEditor({
      element: host,
      slashCommands: true,
    }));
    typeInEditor(editor, "/");
    const menu = document.querySelector<HTMLElement>(".mdw-slash-menu");
    expect(menu).not.toBeNull();
    expect(menu?.dataset.mdwAppearance).toBeUndefined();

    // 2) Built-in /link inserts a valid link (normalized through resource policy).
    typeInEditor(editor, "link");
    pressKey(editor, "Enter");
    expect(editor.getMarkdown()).toBe("[Link](https://example.com/)");

    // 3) Built-in /image inserts a valid image.
    editor.commands.resetMarkdown("");
    typeInEditor(editor, "/image");
    pressKey(editor, "Enter");
    expect(editor.getMarkdown()).toContain("![Image](https://example.com/image.png)");

    // 4) Built-in /callout-tip inside an existing Note callout switches its kind to tip.
    editor.commands.resetMarkdown("> [!NOTE]\n> placeholder");
    const end = editor.view.state.doc.content.size - 2;
    const tr = editor.view.state.tr.insertText("/tip", end - "placeholder".length, end);
    tr.setSelection(TextSelection.create(tr.doc, end - "placeholder".length + 4));
    editor.view.dispatch(tr);
    pressKey(editor, "Enter");
    expect(editor.getMarkdown()).toContain("> [!TIP]");
  });
});
