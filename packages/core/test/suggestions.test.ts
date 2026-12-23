import { TextSelection } from "prosemirror-state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Awareness, Y, createCollabExtension } from "../src/collab";
import { createEditor } from "../src/index";
import { createEditor as createMinimalEditor } from "../src/minimal";
import {
  createSuggestionsExtension,
  createSuggestionsPanel,
} from "../src/suggestions";

const mounted: Array<{ destroy(): void }> = [];

function track<T extends { destroy(): void }>(item: T): T {
  mounted.push(item);
  return item;
}

function createHost(): HTMLDivElement {
  const el = document.createElement("div");
  document.body.append(el);
  return el;
}

function findTextRange(editor: ReturnType<typeof createEditor>, needle: string) {
  let found: { from: number; to: number } | null = null;
  editor.view.state.doc.descendants((node, pos) => {
    if (found || !node.isText || !node.text) return;
    const idx = node.text.indexOf(needle);
    if (idx >= 0) {
      found = { from: pos + idx, to: pos + idx + needle.length };
    }
  });
  if (!found) throw new Error(`Could not find "${needle}" in document.`);
  return found as { from: number; to: number };
}

function simulateTextInput(editor: ReturnType<typeof createEditor>, from: number, to: number, text: string) {
  editor.view.someProp("handleTextInput", (fn) => fn(editor.view, from, to, text));
}

function simulateKey(editor: ReturnType<typeof createEditor>, key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  editor.view.someProp("handleKeyDown", (fn) => fn(editor.view, event));
  return event;
}

afterEach(() => {
  while (mounted.length > 0) {
    mounted.pop()?.destroy();
  }
  document.body.innerHTML = "";
});

describe("markora/suggestions — inline tracked changes", () => {
  it("keeps canonical Markdown clean while tracking insertions, deletions, and unified replacements", () => {
    const suggestions = createSuggestionsExtension({
      initialMode: "suggesting",
      currentUser: { id: "u-ada", name: "Ada Lovelace", color: "#2563eb" },
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Hello **world** today.",
      extensions: [suggestions],
    }));
    const api = editor.extensions.get(suggestions);

    expect(api.state.isSuggesting()).toBe(true);
    expect(editor.getMarkdown()).toBe("Hello **world** today.");

    // Select "world" and type "Markora" character by character -> ONE unified replacement!
    const range = findTextRange(editor, "world");
    simulateTextInput(editor, range.from, range.to, "M");
    const posAfterM = editor.view.state.selection.from;
    simulateTextInput(editor, posAfterM, posAfterM, "arkora");

    const list = api.state.getSuggestions();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      kind: "replace",
      deletedText: "world",
      insertedText: "Markora",
      author: { id: "u-ada", name: "Ada Lovelace", color: "#2563eb" },
    });

    // Canonical Markdown (default "original") MUST stay completely clean!
    expect(editor.getMarkdown()).toBe("Hello **world** today.");
    // Accepted preview shows what accepting all suggestions would yield (preserving bold!)
    expect(api.state.getMarkdown("accepted")).toBe("Hello **Markora** today.");
    // DOM renders semantic <del> and <ins> elements
    expect(editor.view.dom.querySelector("del.mdw-suggestion--delete")?.textContent).toBe("world");
    expect(editor.view.dom.querySelector("ins.mdw-suggestion--insert")?.textContent).toBe("Markora");

    // Accept applies the replacement cleanly and becomes undoable
    expect(api.commands.acceptSuggestion(list[0]!.id)).toBe(true);
    expect(api.state.getSuggestions()).toHaveLength(0);
    expect(editor.getMarkdown()).toBe("Hello **Markora** today.");

    // Native Undo restores the pending suggestion!
    expect(editor.commands.undo()).toBe(true);
    expect(api.state.getSuggestions()).toHaveLength(1);
    expect(editor.getMarkdown()).toBe("Hello **world** today.");

    // Reject restores original and drops inserted text
    expect(api.commands.rejectSuggestion(api.state.getSuggestions()[0]!.id)).toBe(true);
    expect(api.state.getSuggestions()).toHaveLength(0);
    expect(editor.getMarkdown()).toBe("Hello **world** today.");
  });

  it("handles Backspace/Delete on original text, own unaccepted insertions, and already-deleted spans", () => {
    const suggestions = createSuggestionsExtension({
      initialMode: "suggesting",
      currentUser: { name: "Grace" },
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Ship alpha soon.",
      extensions: [suggestions],
    }));
    const api = editor.extensions.get(suggestions);

    // Insert "beta " right after "alpha " then backspace twice -> edits own unaccepted insertion directly!
    const alpha = findTextRange(editor, "alpha");
    const insertAt = alpha.to;
    simulateTextInput(editor, insertAt, insertAt, "XY");
    expect(api.state.getSuggestions()[0]?.insertedText).toBe("XY");

    simulateKey(editor, "Backspace");
    expect(api.state.getSuggestions()[0]?.insertedText).toBe("X");
    simulateKey(editor, "Backspace");
    expect(api.state.getSuggestions()).toHaveLength(0);

    // Backspacing original text "a" marks it deleted instead of removing it
    simulateKey(editor, "Backspace");
    simulateKey(editor, "Backspace");
    const delList = api.state.getSuggestions();
    expect(delList).toHaveLength(1);
    expect(delList[0]).toMatchObject({ kind: "delete", deletedText: "ha" });
    expect(editor.getMarkdown()).toBe("Ship alpha soon.");
    expect(api.state.getMarkdown("accepted")).toBe("Ship alp soon.");

    // Switching back to editing mode allows normal edits while keeping pending suggestions intact
    expect(api.commands.setMode("editing")).toBe(true);
    expect(api.state.isSuggesting()).toBe(false);
    expect(api.state.getSuggestions()).toHaveLength(1);
  });

  it("supports acceptAll, rejectAll, sidebar panel, click popover, read-only inspection, and markora/minimal", () => {
    const accepted: string[] = [];
    const rejected: string[] = [];
    const suggestions = createSuggestionsExtension({
      currentUser: { name: "Linus" },
      onSuggestionAccept: (s) => accepted.push(s.id),
      onSuggestionReject: (s) => rejected.push(s.id),
    });
    const editor = track(createMinimalEditor({
      element: createHost(),
      markdown: "First line and second line.",
      extensions: [suggestions],
    }));
    const panelHost = createHost();
    track(createSuggestionsPanel({ editor, suggestions, container: panelHost }));
    const api = editor.extensions.get(suggestions);

    const first = findTextRange(editor as never, "First");
    const second = findTextRange(editor as never, "second");
    expect(api.commands.suggestReplace(first.from, first.to, "Primary", { id: "s1" })).toBe(true);
    expect(api.commands.suggestDelete(second.from, second.to, { id: "s2" })).toBe(true);

    expect(panelHost.querySelectorAll(".mdw-suggestion-card")).toHaveLength(2);
    expect(editor.getMarkdown()).toBe("First line and second line.");

    // Click inline suggestion span -> opens floating popover with Accept & Reject
    const insEl = editor.view.dom.querySelector<HTMLElement>('.mdw-suggestion[data-mdw-suggestion-id="s1"]')!;
    insEl.dispatchEvent(new MouseEvent("click", { button: 0, bubbles: true }));
    expect(document.querySelector('.mdw-suggestion-popover[data-mdw-suggestion-id="s1"]')).not.toBeNull();

    // Accept s1 via popover button
    document.querySelector<HTMLButtonElement>('.mdw-suggestion-popover button[data-mdw-suggestion-action="accept"]')!.click();
    expect(accepted).toEqual(["s1"]);
    expect(editor.getMarkdown()).toBe("Primary line and second line.");

    // Read-only mode blocks accept/reject but allows inspecting active suggestion
    editor.updateOptions({ editable: false });
    expect(api.commands.rejectAll()).toBe(false);
    expect(api.commands.setActiveSuggestion("s2")).toBe(true);
    expect(panelHost.querySelector('button[data-mdw-suggestion-action="reject-all"]')).toBeNull();

    // Re-enable editing and reject remaining
    editor.updateOptions({ editable: true });
    expect(api.commands.rejectAll()).toBe(true);
    expect(rejected).toEqual(["s2"]);
    expect(editor.getMarkdown()).toBe("Primary line and second line.");
    expect(api.state.getSuggestions()).toHaveLength(0);
  });

  it("syncs tracked-change marks natively across Yjs collaborative peers", () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const awA = new Awareness(docA);
    const awB = new Awareness(docB);

    const syncDocs = () => {
      const svA = Y.encodeStateVector(docA);
      const svB = Y.encodeStateVector(docB);
      Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA, svB));
      Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB, svA));
    };

    const sugA = createSuggestionsExtension({ initialMode: "suggesting", currentUser: { name: "Alice" } });
    const sugB = createSuggestionsExtension({ initialMode: "editing", currentUser: { name: "Bob" } });

    const editorA = track(createEditor({
      element: createHost(),
      markdown: "Shared spec draft.",
      extensions: [
        createCollabExtension({
          doc: docA,
          awareness: awA,
          user: { name: "Alice" },
          initialMarkdown: "Shared spec draft.",
        }),
        sugA,
      ],
    }));
    const editorB = track(createEditor({
      element: createHost(),
      markdown: "",
      extensions: [createCollabExtension({ doc: docB, awareness: awB, user: { name: "Bob" } }), sugB],
    }));

    syncDocs();
    expect(editorB.getMarkdown()).toBe("Shared spec draft.");

    // Alice suggests replacing "draft" with "v2"
    const draft = findTextRange(editorA, "draft");
    editorA.extensions.get(sugA).commands.suggestReplace(draft.from, draft.to, "v2", { id: "crdt-sug-1" });
    syncDocs();

    // Bob immediately sees Alice's tracked suggestion and clean canonical Markdown
    const bApi = editorB.extensions.get(sugB);
    expect(bApi.state.getSuggestions()).toHaveLength(1);
    expect(bApi.state.getSuggestions()[0]).toMatchObject({
      id: "crdt-sug-1",
      kind: "replace",
      deletedText: "draft",
      insertedText: "v2",
      author: { name: "Alice" },
    });
    expect(editorB.getMarkdown()).toBe("Shared spec draft.");

    // Bob accepts -> both peers converge to "Shared spec v2."
    expect(bApi.commands.acceptSuggestion("crdt-sug-1")).toBe(true);
    syncDocs();
    expect(editorA.getMarkdown()).toBe("Shared spec v2.");
    expect(editorB.getMarkdown()).toBe("Shared spec v2.");

    awA.destroy();
    awB.destroy();
    docA.destroy();
    docB.destroy();
  });

  it("handles audit edge cases: foreign insert safety, AllSelection/pos=0 no crash, reconcileMarkdown preservation, resetMarkdown mode persistence, editable toggle, and word delete", () => {
    let activeAuthor = { id: "u-alice", name: "Alice" };
    const suggestions = createSuggestionsExtension({
      initialMode: "suggesting",
      currentUser: () => activeAuthor,
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Original text here.\n\nSecond paragraph.",
      extensions: [suggestions],
    }));
    const panelHost = createHost();
    track(createSuggestionsPanel({ editor, suggestions, container: panelHost }));
    const api = editor.extensions.get(suggestions);

    // 1. Alice inserts unaccepted text -> Bob tries to delete over it -> MUST NOT leak Alice's unaccepted text into canonical Markdown!
    const textRange = findTextRange(editor, "text");
    expect(api.commands.suggestInsert("ADDED ", { pos: textRange.from, id: "alice-ins" })).toBe(true);
    expect(editor.getMarkdown()).toBe("Original text here.\n\nSecond paragraph.");

    activeAuthor = { id: "u-bob", name: "Bob" };
    const addedRange = findTextRange(editor, "ADDED ");
    expect(api.commands.suggestDelete(addedRange.from, addedRange.to + 4)).toBe(true);
    // Canonical Markdown MUST remain clean (never containing Alice's unaccepted "ADDED ")!
    expect(editor.getMarkdown()).toBe("Original text here.\n\nSecond paragraph.");
    expect(api.state.getSuggestion("alice-ins")?.insertedText).toBe("ADDED ");

    // 2. Ctrl+A (AllSelection: 0..doc.content.size) + typing and pos=0 suggestInsert MUST NOT throw RangeError!
    expect(() => simulateTextInput(editor, 0, editor.view.state.doc.content.size, "Safe")).not.toThrow();
    expect(() => api.commands.suggestInsert("X", { pos: 0 })).not.toThrow();
    expect(editor.getMarkdown()).toBe("Original text here.\n\nSecond paragraph.");

    // 3. reconcileMarkdown with unchanged canonical Markdown MUST preserve pending suggestions!
    expect(editor.commands.reconcileMarkdown(editor.getMarkdown())).toBe(false);
    expect(api.state.getSuggestions().length).toBeGreaterThan(0);

    // 4. resetMarkdown MUST preserve Suggesting mode!
    editor.commands.resetMarkdown("Fresh paragraph text.");
    expect(api.state.isSuggesting()).toBe(true);

    // 5. Ctrl+Backspace word deletion tracks deletion cleanly & multi-line input avoids raw \n
    const fresh = findTextRange(editor, "text");
    editor.view.dispatch(
      editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, fresh.to)),
    );
    const ctrlBs = new KeyboardEvent("keydown", { key: "Backspace", ctrlKey: true, bubbles: true, cancelable: true });
    editor.view.someProp("handleKeyDown", (fn) => fn(editor.view, ctrlBs));
    expect(api.state.getSuggestions()[0]?.deletedText).toBe("text");
    expect(editor.getMarkdown()).toBe("Fresh paragraph text.");

    // 6. Dynamic updateOptions({ editable: false }) immediately hides Accept/Reject controls in panel
    expect(panelHost.querySelector('button[data-mdw-suggestion-action="accept-all"]')).not.toBeNull();
    editor.updateOptions({ editable: false });
    expect(panelHost.querySelector('button[data-mdw-suggestion-action="accept-all"]')).toBeNull();
    editor.updateOptions({ editable: true });
    expect(panelHost.querySelector('button[data-mdw-suggestion-action="accept-all"]')).not.toBeNull();
  });

  it("reconciles CJK/IME compositions strictly post-compositionend (caret insert, range replace, bold, cross-block, inside <del>, Esc cancel, back-to-back, editing mode)", () => {
    vi.useFakeTimers();
    try {
      let activeAuthor = { id: "u-ada", name: "Ada" };
      const suggestions = createSuggestionsExtension({
        initialMode: "suggesting",
        currentUser: () => activeAuthor,
      });
      const editor = track(createEditor({
        element: createHost(),
        markdown: "Hello **Alpha** world.\n\nSecond paragraph.",
        extensions: [suggestions],
      }));
      const api = editor.extensions.get(suggestions);

      const fireCompositionStart = () => {
        editor.view.dom.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
      };
      const fireCompositionEnd = (data: string) => {
        editor.view.dom.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data }));
      };

      // 1. Range replacement over bold text: select "Alpha" -> Pinyin "ce" -> "ceshi" -> commit "测试"
      const alpha = findTextRange(editor, "Alpha");
      editor.view.dispatch(
        editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, alpha.from, alpha.to)),
      );
      fireCompositionStart();
      // Mid-composition: browser replaces "Alpha" with Pinyin "ce", then "ceshi" -> MUST stay unmarked!
      editor.view.dispatch(editor.view.state.tr.insertText("ce", alpha.from, alpha.to));
      expect(api.state.getSuggestions()).toHaveLength(0);
      editor.view.dispatch(editor.view.state.tr.insertText("ceshi", alpha.from, alpha.from + 2));
      expect(api.state.getSuggestions()).toHaveLength(0);
      // Commit "测试" + compositionend -> reconciled after 30ms settle window
      editor.view.dispatch(editor.view.state.tr.insertText("测试", alpha.from, alpha.from + 5));
      fireCompositionEnd("测试");
      vi.advanceTimersByTime(40);

      expect(api.state.getSuggestions()).toHaveLength(1);
      expect(api.state.getSuggestions()[0]).toMatchObject({
        kind: "replace",
        deletedText: "Alpha",
        insertedText: "测试",
      });
      // Canonical Markdown MUST stay untouched with bold intact; Accepted preview preserves bold!
      expect(editor.getMarkdown()).toBe("Hello **Alpha** world.\n\nSecond paragraph.");
      expect(api.state.getMarkdown("accepted")).toBe("Hello **测试** world.\n\nSecond paragraph.");

      // Reject to restore clean baseline
      expect(api.commands.rejectAll()).toBe(true);
      expect(editor.getMarkdown()).toBe("Hello **Alpha** world.\n\nSecond paragraph.");

      // 2. Caret insertion + rapid back-to-back compositions ("你" then "好" before 30ms timer)
      const world = findTextRange(editor, "world");
      editor.view.dispatch(
        editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, world.to)),
      );
      fireCompositionStart();
      editor.view.dispatch(editor.view.state.tr.insertText("你", world.to, world.to));
      fireCompositionEnd("你");
      // Start second composition immediately before the 30ms timer fires!
      fireCompositionStart();
      const posAfterNi = editor.view.state.selection.from;
      editor.view.dispatch(editor.view.state.tr.insertText("好", posAfterNi, posAfterNi));
      fireCompositionEnd("好");
      vi.advanceTimersByTime(40);

      expect(api.state.getSuggestions()).toHaveLength(1);
      expect(api.state.getSuggestions()[0]).toMatchObject({
        kind: "insert",
        insertedText: "你好",
      });
      expect(editor.getMarkdown()).toBe("Hello **Alpha** world.\n\nSecond paragraph.");
      expect(api.state.getMarkdown("accepted")).toBe("Hello **Alpha** world你好.\n\nSecond paragraph.");
      expect(api.commands.rejectAll()).toBe(true);

      // 3. Esc-canceled composition over a selection restores original text untouched
      const alpha2 = findTextRange(editor, "Alpha");
      editor.view.dispatch(
        editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, alpha2.from, alpha2.to)),
      );
      fireCompositionStart();
      editor.view.dispatch(editor.view.state.tr.insertText("ce", alpha2.from, alpha2.to));
      editor.view.dispatch(editor.view.state.tr.delete(alpha2.from, alpha2.from + 2));
      fireCompositionEnd("");
      vi.advanceTimersByTime(40);

      expect(api.state.getSuggestions()).toHaveLength(0);
      expect(editor.getMarkdown()).toBe("Hello **Alpha** world.\n\nSecond paragraph.");

      // 4. Cross-paragraph selection replaced via IME preserves BOTH paragraphs in canonical Markdown
      const world2 = findTextRange(editor, "world");
      const second = findTextRange(editor, "Second");
      editor.view.dispatch(
        editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, world2.from, second.to)),
      );
      fireCompositionStart();
      // ProseMirror's native compositionstart collapses cross-block selections before composition begins;
      // our handleDOMEvents.compositionstart already snapshotted both paragraphs beforehand!
      const crossSel = editor.view.state.selection;
      editor.view.dispatch(editor.view.state.tr.insertText("合并", crossSel.from, crossSel.to));
      fireCompositionEnd("合并");
      vi.advanceTimersByTime(40);

      expect(api.state.getSuggestions()).toHaveLength(1);
      expect(api.state.getSuggestions()[0]?.insertedText).toBe("合并");
      expect(editor.getMarkdown()).toBe("Hello **Alpha** world.\n\nSecond paragraph.");
      expect(api.commands.rejectAll()).toBe(true);

      // 5. Typing Chinese IME inside an existing <del> span MUST NOT leak new text into canonical Markdown
      const world3 = findTextRange(editor, "world");
      expect(api.commands.suggestDelete(world3.from, world3.to, { id: "del-world" })).toBe(true);
      const insideDel = world3.from + 2;
      editor.view.dispatch(
        editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, insideDel)),
      );
      fireCompositionStart();
      const delMark = editor.view.state.doc.resolve(insideDel).marks();
      editor.view.dispatch(
        editor.view.state.tr.insert(insideDel, editor.view.state.schema.text("新字", delMark)),
      );
      fireCompositionEnd("新字");
      vi.advanceTimersByTime(40);

      expect(editor.getMarkdown()).toBe("Hello **Alpha** world.\n\nSecond paragraph.");
      expect(api.state.getMarkdown("accepted")).toBe("Hello **Alpha** 新字.\n\nSecond paragraph.");
      expect(api.commands.rejectAll()).toBe(true);

      // 6. Foreign author's unaccepted insertion overwritten via IME never leaks into canonical Markdown
      const hello = findTextRange(editor, "Hello");
      expect(api.commands.suggestInsert("ALIEN ", { pos: hello.from, id: "ada-ins" })).toBe(true);
      activeAuthor = { id: "u-bob", name: "Bob" };
      const alien = findTextRange(editor, "ALIEN ");
      editor.view.dispatch(
        editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, alien.from, alien.to + 5)),
      );
      fireCompositionStart();
      editor.view.dispatch(editor.view.state.tr.insertText("替换", alien.from, alien.to + 5));
      fireCompositionEnd("替换");
      vi.advanceTimersByTime(40);

      expect(editor.getMarkdown()).toBe("Hello **Alpha** world.\n\nSecond paragraph.");
      expect(api.commands.rejectAll()).toBe(true);

      // 7. Editing mode: IME does not wrap anything in suggestion marks
      expect(api.commands.setMode("editing")).toBe(true);
      const endPos = findTextRange(editor, "paragraph").to;
      editor.view.dispatch(
        editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, endPos)),
      );
      fireCompositionStart();
      editor.view.dispatch(editor.view.state.tr.insertText("正常", endPos, endPos));
      fireCompositionEnd("正常");
      vi.advanceTimersByTime(40);

      expect(api.state.getSuggestions()).toHaveLength(0);
      expect(editor.getMarkdown()).toBe("Hello **Alpha** world.\n\nSecond paragraph正常.");
    } finally {
      vi.useRealTimers();
    }
  });
});
