// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { AllSelection, TextSelection } from "prosemirror-state";
import { createEditor } from "../src/index";
import { createEditor as createMinimalEditor } from "../src/minimal";
import {
  Awareness,
  Y,
  createBroadcastChannelSync,
  createCollabExtension,
  createYjsCommentsSync,
  encodeYjsRange,
  resolveYjsRange,
} from "../src/collab";
import {
  computeHighlightSegments,
  createCommentsExtension,
  createCommentsPanel,
  extractCommentQuote,
  reanchorQuoteInDoc,
  sanitizeHighlightColor,
  type CommentHighlightClickEvent,
  type CommentThread,
} from "../src/comments";
import { codeBlockHighlightsPluginKey } from "../src/codeBlockHighlights";

const mounted: Array<{ destroy(): void }> = [];

function track<T extends { destroy(): void }>(value: T): T {
  mounted.push(value);
  return value;
}

function createHost(): HTMLDivElement {
  const host = document.createElement("div");
  document.body.append(host);
  return host;
}

function findTextRange(editor: ReturnType<typeof createEditor>, needle: string): { from: number; to: number } {
  const match = reanchorQuoteInDoc(editor.view.state.doc, {
    text: needle,
    textBefore: "",
    textAfter: "",
  });
  if (!match) {
    throw new Error(`Text "${needle}" not found in document`);
  }
  return { from: match.from, to: match.to };
}

afterEach(() => {
  while (mounted.length > 0) {
    mounted.pop()?.destroy();
  }
  document.body.innerHTML = "";
});

describe("markora/comments — anchoring, overlaps, read-only, and Yjs sync", () => {

  it("defers controlled mutations to the host and retains refused drafts across refreshes", async () => {
    const comments = createCommentsExtension({ selectionAction: false });
    const editor = track(createEditor({ element: createHost(), markdown: "Alpha", extensions: [comments] }));
    const api = editor.extensions.get(comments);
    const container = createHost();
    let finish!: (ok: boolean) => void;
    const submit = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
    const panel = track(createCommentsPanel({
      editor, comments, container, onMutation: submit, markdown: { createEditor },
      canEditMessage: () => false, canDeleteMessage: () => true,
      canDeleteThread: () => false, canChangeThreadColor: () => false,
    }));
    api.commands.createThread({ ...findTextRange(editor, "Alpha"), id: "t", body: "First", activate: true });
    expect(container.querySelector('[aria-label="Delete thread"]')).toBeNull();
    expect(container.querySelector(".mdw-comment-card__color-bar")).toBeNull();
    expect(container.querySelector(".mdw-comment-msg__actions")?.textContent).toBe("Delete");
    const form = () => container.querySelector<HTMLFormElement>(".mdw-comment-card__reply")!;
    const field = panel.editorAt(form().querySelector(".ProseMirror")!)!;
    field.commands.pastePlainText("New");
    field.flushChange();
    form().requestSubmit();
    panel.refresh();
    form().requestSubmit();
    expect(submit).toHaveBeenCalledExactlyOnceWith({ type: "reply", threadId: "t", body: "New" });
    expect(container.querySelector('[aria-busy=true]')).toBeTruthy();
    finish(false);
    await Promise.resolve();
    expect(field.getMarkdown()).toBe("New");
    expect(container.querySelector('[aria-busy=true]')).toBeNull();
    form().requestSubmit();
    finish(true);
    await Promise.resolve();
    expect(field.isDestroyed).toBe(true);
    expect(api.state.getThread("t")?.comments).toHaveLength(1);
    container.querySelector<HTMLButtonElement>('[aria-label="Resolve thread"]')!.click();
    expect(submit).toHaveBeenLastCalledWith({ type: "setStatus", threadId: "t", status: "resolved" });
    expect(api.state.getThread("t")?.status).toBe("open");
    finish(true);
    await Promise.resolve();
  });

  it("uses a mounted panel's handler for floating comments, keeps refused drafts and suppresses duplicates", async () => {
    const comments = createCommentsExtension();
    const editor = track(createEditor({ element: createHost(), markdown: "Alpha", extensions: [comments] }));
    const api = editor.extensions.get(comments);
    const submit = vi.fn<() => Promise<boolean>>().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(true);
    const onError = vi.fn();
    const panel = track(createCommentsPanel({
      editor, comments, container: createHost(), onMutation: submit, onMutationError: onError,
    }));
    editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, 1, 6)));
    const button = () => document.querySelector<HTMLButtonElement>('[data-mdw-comment-action="comment"]');
    await vi.waitFor(() => expect(button()).toBeTruthy());
    button()!.click();
    const field = document.querySelector<HTMLTextAreaElement>(".mdw-comment-popover textarea")!;
    field.value = "Review this";
    field.dispatchEvent(new Event("input"));
    field.form!.requestSubmit();
    panel.refresh();
    field.form!.requestSubmit();
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      type: "createThread", selection: expect.objectContaining({ from: 1, to: 6 }), body: "Review this", color: "yellow",
    });
    expect(field.closest('[aria-busy="true"]')).toBeTruthy();
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe("Review this");
    field.form!.requestSubmit();
    await Promise.resolve();
    expect(field.isConnected).toBe(false);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(api.state.getThreads()).toHaveLength(0);
  });

  it("shares thread permissions and pending writes across the panel and floating controls", async () => {
    let replies = true;
    const submit = vi.fn(async () => false);
    const comments = createCommentsExtension({
      onMutation: submit, canReply: () => replies, canChangeThreadStatus: () => !replies,
      canChangeThreadColor: () => false, canDeleteThread: () => false,
    });
    const editor = track(createEditor({ element: createHost(), markdown: "Alpha", extensions: [comments] }));
    const api = editor.extensions.get(comments);
    const container = createHost();
    const panel = track(createCommentsPanel({ editor, comments, container }));
    api.commands.createThread({ from: 1, to: 6, id: "t", body: "First", activate: true });
    api.commands.setActiveThread("t");
    expect(container.querySelector('[aria-label="Resolve thread"]')).toBeNull();
    expect(document.querySelector('[data-mdw-comment-action="delete"]')).toBeNull();
    expect(document.querySelector(".mdw-comment-popover__swatch")).toBeNull();
    document.querySelector<HTMLButtonElement>('[data-mdw-comment-action="reply"]')!.click();
    expect(document.querySelector(".mdw-comment-popover__swatch")).toBeNull();
    const field = document.querySelector<HTMLTextAreaElement>(".mdw-comment-popover textarea")!;
    field.value = "Reply";
    field.dispatchEvent(new Event("input"));
    field.form!.requestSubmit();
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    const other = container.querySelector<HTMLInputElement>(".mdw-comment-card__reply-input")!;
    other.value = "Duplicate";
    other.dispatchEvent(new Event("input"));
    other.form!.requestSubmit();
    expect(submit).toHaveBeenCalledExactlyOnceWith({ type: "reply", threadId: "t", body: "Reply" });
    await Promise.resolve();
    expect(api.state.getThread("t")!.comments).toHaveLength(1);
    expect(field.value).toBe("Reply");
    replies = false;
    panel.refresh();
    expect(document.querySelector(".mdw-comment-popover")).toBeNull();
    expect(container.querySelector(".mdw-comment-card__reply")).toBeNull();
    container.querySelector<HTMLButtonElement>('[aria-label="Resolve thread"]')!.click();
    expect(submit).toHaveBeenLastCalledWith({ type: "setStatus", threadId: "t", status: "resolved" });
    expect(api.state.getThread("t")!.status).toBe("open");
  });

  it("routes highlights, recoloring and deletion to the host without a panel", async () => {
    const submit = vi.fn(async () => false);
    const comments = createCommentsExtension({ onMutation: submit });
    const editor = track(createEditor({ element: createHost(), markdown: "Alpha", extensions: [comments] }));
    const api = editor.extensions.get(comments);
    const click = (name: string) =>
      document.querySelector<HTMLButtonElement>(`[data-mdw-comment-action="${name}"]`)!.click();
    api.commands.createThread({ from: 1, to: 6, id: "t", activate: true });
    api.commands.setActiveThread("t");
    click("highlight-green");
    expect(submit).toHaveBeenLastCalledWith({ type: "setColor", threadId: "t", color: "green" });
    await Promise.resolve();
    click("delete");
    expect(submit).toHaveBeenLastCalledWith({ type: "deleteThread", threadId: "t" });
    await Promise.resolve();
    expect(api.state.getThread("t")?.color).toBe("yellow");
    editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, 1, 6)));
    await vi.waitFor(() => expect(document.querySelector('[data-target-kind="selection"]')).toBeTruthy());
    click("highlight-green");
    expect(submit).toHaveBeenLastCalledWith({
      type: "createThread", selection: expect.objectContaining({ from: 1, to: 6 }), color: "green", body: "",
    });
    expect(api.state.getThreads()).toHaveLength(1);
  });

  it("allows a host to disable annotations independently of editing", () => {
    const comments = createCommentsExtension({ canAnnotate: () => false });
    const editor = track(createEditor({ element: createHost(), markdown: "Alpha", extensions: [comments] }));
    const api = editor.extensions.get(comments);
    expect(editor.view.editable).toBe(true);
    expect(api.state.canAnnotate()).toBe(false);
    expect(api.commands.createThread({ ...findTextRange(editor, "Alpha"), body: "No" })).toBe(false);
  });

  it("round trips a portable Yjs range through edits without syncing a comment collection", () => {
    const doc = track(new Y.Doc());
    const collab = createCollabExtension({ doc, initialMarkdown: "Alpha beta" });
    const editor = track(createEditor({ element: createHost(), extensions: [collab] }));
    const range = encodeYjsRange(doc, editor, findTextRange(editor, "beta"));
    expect(range).toBeTruthy();
    editor.view.dispatch(editor.view.state.tr.insertText("Prefix ", 1));
    expect(resolveYjsRange(doc, editor, JSON.parse(JSON.stringify(range)))).toEqual(findTextRange(editor, "beta"));
    expect(doc.share.has("markora-comments")).toBe(false);
  });

  it("edits full Markdown in a compact reply without changing the parent document", () => {
    const user = { name: "Ada", id: "ada" };
    const comments = createCommentsExtension({ currentUser: user, selectionAction: false });
    const editor = track(createEditor({ element: createHost(), markdown: "Alpha beta", extensions: [comments] }));
    const api = editor.extensions.get(comments);
    const container = createHost();
    const panel = track(createCommentsPanel({
      editor, comments, container, currentUser: user,
      markdown: { createEditor }, mentions: [{ id: "bob", label: "Bob" }],
    }));
    expect(api.commands.createThread({ ...findTextRange(editor, "beta"), id: "one", body: "Hello", activate: true })).toBe(true);
    const reply = () => container.querySelector<HTMLElement>(".mdw-comment-card__reply .ProseMirror")!;
    const composer = panel.editorAt(reply())!;
    expect(composer.view.editable).toBe(true);
    expect(reply().closest(".mdw-comment-markdown")?.getAttribute("data-empty")).toBe("true");
    expect(reply().querySelector("[data-placeholder]")?.getAttribute("data-placeholder")).toBe("Reply… (type @ to mention)");
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(container.querySelector(".mdw-comment-card__reply-input")).toBeNull();
    const text = "Hi @bob, see [notes](https://example.org/notes)\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n![map](https://example.org/map.png)";
    composer.commands.pasteMarkdown(text);
    composer.flushChange();
    const original = composer.getMarkdown();
    expect(reply().closest(".mdw-comment-markdown")?.getAttribute("data-empty")).toBe("false");
    expect(reply().querySelector("table")).toBeTruthy();
    expect(reply().querySelector(".mdw-mention")).toBeTruthy();
    // Remote changes and parent selection updates must not reset local history.
    api.commands.addReply("one", { body: "Another message" });
    panel.refresh();
    expect(panel.editorAt(reply())).toBe(composer);
    expect(composer.getMarkdown()).toBe(original);
    reply().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ctrlKey: true }));
    expect(api.state.getThread("one")!.comments.at(-1)?.body).toBe(original);
    expect(composer.isDestroyed).toBe(true);
    expect(panel.editorAt(reply())!.getMarkdown().trim()).toBe("");
    const body = container.querySelector<HTMLElement>(".mdw-comment-msg:last-child .mdw-comment-msg__body")!;
    expect(body.querySelector("table")).toBeTruthy();
    expect(body.querySelector(".mdw-mention")).toBeTruthy();
    expect(body.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("false");
    expect(panel.editorAt(body)).toBeNull();
    container.querySelector<HTMLButtonElement>(".mdw-comment-msg:last-child .mdw-comment-msg__action")!.click();
    const edit = container.querySelector<HTMLElement>(".mdw-comment-msg__edit-form .ProseMirror")!;
    expect(panel.editorAt(edit)?.getMarkdown().trim()).toBe(original);
    expect(editor.getMarkdown()).toBe("Alpha beta");
    const active = panel.editorAt(edit)!;
    panel.destroy();
    expect(active.isDestroyed).toBe(true);
  });

  it("links a select-all reply and preserves Markdown indentation in source mode", () => {
    const comments = createCommentsExtension({ selectionAction: false });
    const editor = track(createEditor({ element: createHost(), markdown: "Alpha", extensions: [comments] }));
    const container = createHost();
    const panel = track(createCommentsPanel({ editor, comments, container, markdown: { createEditor } }));
    const api = editor.extensions.get(comments);
    api.commands.createThread({ ...findTextRange(editor, "Alpha"), id: "one", body: "Hello", activate: true });
    const form = container.querySelector<HTMLElement>(".mdw-comment-card__reply")!;
    const composer = panel.editorAt(form.querySelector(".ProseMirror")!)!;
    const { view } = composer;
    // jsdom has no Range layout for ProseMirror's scroll-to-caret code.
    view.setProps({ handleScrollToSelection: () => true });
    composer.commands.pastePlainText("Route notes");
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
    form.querySelector<HTMLButtonElement>('[aria-label="Insert link"]')!.click();
    expect(composer.getMarkdown()).toMatch(/\[Route notes\]\(https:/);
    form.querySelector<HTMLButtonElement>('[aria-label="Markdown source"]')!.click();
    const source = form.querySelector("textarea")!;
    source.value = "    indented code";
    source.dispatchEvent(new Event("input"));
    source.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, metaKey: true }));
    expect(api.state.getThread("one")?.comments.at(-1)?.body).toBe("    indented code");
  });

  it("keeps Markdown comment fields scoped to their own uploads, length limits and source mode", async () => {
    const comments = createCommentsExtension({ selectionAction: false });
    const editor = track(createEditor({ element: createHost(), markdown: "Alpha beta", extensions: [comments] }));
    const container = createHost();
    let finish!: (result: { kind: "link"; url: string; label: string }) => void;
    const panel = track(createCommentsPanel({
      editor, comments, container,
      markdown: {
        createEditor, maxLength: 100,
        configure: ({ editable }) => editable ? {
          resources: { assets: { allowedMimeTypes: ["*/*"], upload: () => new Promise(resolve => { finish = resolve; }) } },
        } : {},
      },
    }));
    const api = editor.extensions.get(comments);
    const range = findTextRange(editor, "Alpha");
    editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, range.from, range.to)));
    panel.openComposer({
      ...range, text: "Alpha", quote: extractCommentQuote(editor.view.state.doc, range.from, range.to)!.quote,
      rect: { top: 0, bottom: 10, left: 0, right: 50 },
    });
    const form = container.querySelector<HTMLElement>(".mdw-comment-card--draft")!;
    const composer = panel.editorAt(form.querySelector(".ProseMirror")!)!;
    const send = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const toggle = form.querySelector<HTMLButtonElement>('[aria-label="Markdown source"]')!;
    toggle.click();
    const source = form.querySelector("textarea")!;
    source.value = "x".repeat(101);
    source.dispatchEvent(new Event("input"));
    expect(send.disabled).toBe(true);
    source.value = "**Notes** ";
    source.dispatchEvent(new Event("input"));
    toggle.click();
    expect(composer.getMarkdown()).toContain("**Notes**");
    composer.assets.upload([new File(["PDF"], "notes.pdf", { type: "application/pdf" })]);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    expect(send.disabled).toBe(true);
    expect(toggle.disabled).toBe(true);
    expect(editor.assets.getUploads()).toHaveLength(0);
    panel.refresh();
    finish({ kind: "link", url: "https://example.org/notes.pdf", label: "notes.pdf" });
    await vi.waitFor(() => expect(composer.getMarkdown()).toContain("https://example.org/notes.pdf"));
    const post = container.querySelector<HTMLButtonElement>('.mdw-comment-card--draft button[type="submit"]')!;
    expect(post.disabled).toBe(false);
    post.click();
    expect(api.state.getThreads()[0]?.comments[0]?.body).toContain("notes.pdf");
    expect(editor.getMarkdown()).toBe("Alpha beta");
  });

  it("creates highlights and comment threads without polluting canonical Markdown", () => {
    const markdown = "# Spec\n\nAlpha **beta** gamma delta.";
    const comments = createCommentsExtension({
      currentUser: { name: "Ada", id: "u1", color: "#2563eb" },
      selectionAction: false,
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      extensions: [comments],
    }));

    const api = editor.extensions.get(comments);
    const range = findTextRange(editor, "beta gamma");

    expect(api.commands.createThread({
      id: "t1",
      from: range.from,
      to: range.to,
      body: "Clarify beta gamma.",
      color: "yellow",
    })).toBe(true);

    const thread = api.state.getThread("t1");
    expect(thread).not.toBeNull();
    expect(thread?.quote.text).toBe("beta gamma");
    expect(thread?.comments).toHaveLength(1);
    expect(thread?.comments[0]?.author.name).toBe("Ada");
    expect(thread?.status).toBe("open");
    expect(thread?.orphaned).toBe(false);

    // Highlight decoration spans render in the DOM across inline marks.
    const highlightSpans = editor.view.dom.querySelectorAll('.mdw-highlight[data-mdw-highlight-ids~="t1"]');
    expect(highlightSpans.length).toBeGreaterThan(0);

    // Canonical Markdown stays 100% clean.
    expect(editor.getMarkdown()).toBe(markdown);

    // Reply, edit, delete comment, resolve, reopen, delete thread.
    expect(api.commands.addReply("t1", { id: "m2", body: "Looks good now", author: { name: "Bob" } })).toBe(true);
    expect(api.state.getThread("t1")?.comments).toHaveLength(2);

    expect(api.commands.editComment("t1", "m2", "Updated reply")).toBe(true);
    expect(api.state.getThread("t1")?.comments[1]?.body).toBe("Updated reply");
    expect(api.state.getThread("t1")?.comments[1]?.updatedAt).toBeTypeOf("number");

    expect(api.commands.resolveThread("t1")).toBe(true);
    expect(api.state.getThread("t1")?.status).toBe("resolved");
    // Hidden by default when resolved
    expect(editor.view.dom.querySelectorAll('.mdw-highlight[data-mdw-highlight-ids~="t1"]')).toHaveLength(0);

    expect(api.commands.setShowResolved(true)).toBe(true);
    expect(editor.view.dom.querySelectorAll('.mdw-highlight[data-mdw-highlight-ids~="t1"]').length).toBeGreaterThan(0);

    expect(api.commands.reopenThread("t1")).toBe(true);
    expect(api.state.getThread("t1")?.status).toBe("open");

    expect(api.commands.deleteComment("t1", "m2")).toBe(true);
    expect(api.state.getThread("t1")?.comments).toHaveLength(1);

    expect(api.commands.deleteThread("t1")).toBe(true);
    expect(api.state.getThread("t1")).toBeNull();
  });

  it("supports all four @notelix/web-marker overlapping highlight policies accurately", () => {
    const markdown = "one two three four five six seven eight";
    const deleted: Array<{ id: string; reason: string }> = [];
    const comments = createCommentsExtension({
      overlappingHighlight: "allow",
      selectionAction: false,
      onHighlightDeleted: (thread, reason) => deleted.push({ id: thread.id, reason }),
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);

    const r1 = findTextRange(editor, "two three four");
    const r2 = findTextRange(editor, "three four five");

    // 1. "allow": overlapping highlights coexist with clean sweep-line segments
    expect(api.commands.createThread({ id: "a1", from: r1.from, to: r1.to, color: "yellow" })).toBe(true);
    expect(api.commands.createThread({ id: "a2", from: r2.from, to: r2.to, color: "blue" })).toBe(true);
    expect(api.state.getThreads()).toHaveLength(2);

    const segments = api.state.getSegments();
    expect(segments).toHaveLength(3); // [two ], [three four], [ five]
    expect(segments[0]?.count).toBe(1);
    expect(segments[1]?.count).toBe(2);
    expect(segments[1]?.ids).toContain("a1");
    expect(segments[1]?.ids).toContain("a2");
    expect(segments[2]?.count).toBe(1);

    // 2. "dontCreateNewHighlight": rejects overlapping range, allows non-overlapping range
    expect(api.commands.setOverlappingPolicy("dontCreateNewHighlight")).toBe(true);
    expect(api.commands.createThread({ id: "blocked", from: r2.from, to: r2.to })).toBe(false);
    expect(api.state.getThread("blocked")).toBeNull();
    const rNonOverlap = findTextRange(editor, "seven eight");
    expect(api.commands.createThread({ id: "non-overlap", from: rNonOverlap.from, to: rNonOverlap.to })).toBe(true);

    // 3. "deleteOverlappedHighlight": removes intersecting highlights & fires onHighlightDeleted
    expect(api.commands.setOverlappingPolicy("deleteOverlappedHighlight")).toBe(true);
    expect(api.commands.createThread({ id: "rep", from: r2.from, to: r2.to })).toBe(true);
    expect(api.state.getThread("a1")).toBeNull();
    expect(api.state.getThread("a2")).toBeNull();
    expect(api.state.getThread("rep")).not.toBeNull();
    expect(api.state.getThread("non-overlap")).not.toBeNull();
    expect(deleted.filter((d) => d.reason === "overlap-delete").map((d) => d.id).sort()).toEqual(["a1", "a2"]);

    // 4. "merge": chained fixed-point expansion across multiple highlights
    expect(api.commands.clearThreads()).toBe(true);
    deleted.length = 0;
    expect(api.commands.setOverlappingPolicy("allow")).toBe(true);
    const left = findTextRange(editor, "one two");
    const right = findTextRange(editor, "four five");
    expect(api.commands.createThread({ id: "m-left", from: left.from, to: left.to, body: "Left note" })).toBe(true);
    expect(api.commands.createThread({ id: "m-right", from: right.from, to: right.to, body: "Right note" })).toBe(true);

    expect(api.commands.setOverlappingPolicy("merge")).toBe(true);
    const bridge = findTextRange(editor, "two three four");
    expect(api.commands.createThread({ id: "m-unified", from: bridge.from, to: bridge.to, body: "Bridge note" })).toBe(true);

    const unified = api.state.getThread("m-unified");
    expect(unified).not.toBeNull();
    expect(unified?.from).toBe(left.from);
    expect(unified?.to).toBe(right.to);
    expect(unified?.quote.text).toBe("one two three four five");
    // Merged thread preserves chronological comments from subsumed threads + new body
    expect(unified?.comments.map((c) => c.body)).toEqual(["Left note", "Right note", "Bridge note"]);
    expect(api.state.getThread("m-left")).toBeNull();
    expect(api.state.getThread("m-right")).toBeNull();
    expect(deleted.filter((d) => d.reason === "overlap-merge").map((d) => d.id).sort()).toEqual(["m-left", "m-right"]);
  });

  it("re-anchors portable quotes across document edits, duplicate occurrences, reconcileMarkdown, and resetMarkdown", () => {
    const markdown = [
      "First section mentions target token in alpha context.",
      "",
      "Second section mentions target token in beta context.",
    ].join("\n");

    const comments = createCommentsExtension({ selectionAction: false });
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);

    // Annotate the SECOND "target token" specifically
    const fullIndex = reanchorQuoteInDoc(editor.view.state.doc, {
      text: "target token",
      textBefore: "Second section mentions ",
      textAfter: " in beta context.",
    });
    expect(fullIndex).not.toBeNull();

    expect(api.commands.createThread({
      id: "dup-second",
      from: fullIndex!.from,
      to: fullIndex!.to,
      body: "Beta occurrence only",
    })).toBe(true);

    const serialized = api.state.serializeThreads();
    expect(serialized).toHaveLength(1);

    // Reconcile Markdown where prefix changed slightly (only suffix matches) -> still anchors to the SECOND occurrence!
    const updatedMarkdown = [
      "First section mentions target token in alpha context.",
      "",
      "Revised chapter discusses target token in beta context.",
    ].join("\n");
    expect(editor.commands.reconcileMarkdown(updatedMarkdown)).toBe(true);

    const reanchored = api.state.getThread("dup-second");
    expect(reanchored?.orphaned).toBe(false);
    expect(
      editor.view.state.doc.textBetween(reanchored!.from, reanchored!.to, "\n"),
    ).toBe("target token");
    const surrounding = extractCommentQuote(editor.view.state.doc, reanchored!.from, reanchored!.to);
    expect(surrounding?.quote.textAfter).toContain("beta context");

    // Hard resetMarkdown preserves and re-anchors threads!
    editor.commands.resetMarkdown("Brand new intro.\n\n" + updatedMarkdown);
    const afterReset = api.state.getThread("dup-second");
    expect(afterReset?.orphaned).toBe(false);
    expect(
      editor.view.state.doc.textBetween(afterReset!.from, afterReset!.to, "\n"),
    ).toBe("target token");

    // Reconcile to text where the target was deleted -> marks thread orphaned without losing messages
    editor.commands.reconcileMarkdown("Completely different document.");
    expect(api.state.getThread("dup-second")?.orphaned).toBe(true);
    expect(api.state.getThread("dup-second")?.comments[0]?.body).toBe("Beta occurrence only");
  });

  it("tracks highlights live through typing, marks orphaned on deletion, and resurrects on Undo", () => {
    const comments = createCommentsExtension({ selectionAction: false });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Hello brave new world.",
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);

    const brave = findTextRange(editor, "brave new");
    expect(api.commands.createThread({ id: "live-1", from: brave.from, to: brave.to, body: "Nice" })).toBe(true);

    // Typing before the highlight shifts its positions accurately
    editor.view.dispatch(editor.view.state.tr.insertText("Oh! ", 1));
    const shifted = api.state.getThread("live-1")!;
    expect(shifted.orphaned).toBe(false);
    expect(editor.view.state.doc.textBetween(shifted.from, shifted.to, "\n")).toBe("brave new");

    // Deleting the highlighted range marks it orphaned
    editor.view.dispatch(editor.view.state.tr.delete(shifted.from, shifted.to));
    expect(api.state.getThread("live-1")?.orphaned).toBe(true);

    // Undoing restores the text AND resurrects the highlight automatically!
    expect(editor.commands.undo()).toBe(true);
    const resurrected = api.state.getThread("live-1")!;
    expect(resurrected.orphaned).toBe(false);
    expect(editor.view.state.doc.textBetween(resurrected.from, resurrected.to, "\n")).toBe("brave new");
  });

  it("works completely in read-only mode while keeping document text strictly immutable", () => {
    const original = "# Readonly Review\n\nInspect **important clause** carefully.";
    const clicked: CommentHighlightClickEvent[] = [];
    const comments = createCommentsExtension({
      currentUser: { name: "Reviewer" },
      allowInReadOnly: true,
      selectionAction: false,
      onHighlightClick: (evt) => clicked.push(evt),
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown: original,
      editable: false,
      attributes: { role: "document", tabindex: "-1" },
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);

    // Attempting to edit the document while read-only is blocked
    editor.view.dispatch(editor.view.state.tr.insertText("HACK", 1));
    expect(editor.getMarkdown()).toBe(original);

    // Selecting text via model selection and creating comments works in read-only mode!
    const clause = findTextRange(editor, "important clause");
    editor.view.dispatch(
      editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, clause.from, clause.to)),
    );
    expect(api.commands.createThread({ id: "ro-1", body: "Needs legal review" })).toBe(true);
    expect(api.commands.addReply("ro-1", { body: "Confirmed", author: { name: "Legal" } })).toBe(true);

    // Nested overlapping highlight in read-only mode
    const word = findTextRange(editor, "clause");
    expect(api.commands.createThread({ id: "ro-2", from: word.from, to: word.to, body: "Specific term" })).toBe(true);

    // Clicking an overlapped highlight cycles cleanly between ro-2 (narrower) and ro-1 (wider)
    const overlappedSpan = editor.view.dom.querySelector<HTMLElement>(
      '.mdw-highlight[data-mdw-highlight-count="2"]',
    );
    expect(overlappedSpan).not.toBeNull();
    // ro-2 is currently active; first click cycles to ro-1, second cycles back to ro-2
    overlappedSpan!.dispatchEvent(new MouseEvent("click", { button: 0, bubbles: true }));
    expect(api.state.getActiveThreadId()).toBe("ro-1");
    overlappedSpan!.dispatchEvent(new MouseEvent("click", { button: 0, bubbles: true }));
    expect(api.state.getActiveThreadId()).toBe("ro-2");
    expect(clicked).toHaveLength(2);

    // Resolve and delete also work in read-only mode; Markdown stays 100% untouched.
    expect(api.commands.resolveThread("ro-1")).toBe(true);
    expect(api.commands.deleteThread("ro-2")).toBe(true);
    expect(editor.getMarkdown()).toBe(original);
  });

  it("publishes highlight segments to codeBlockHighlightsPluginKey and works with markora/minimal", () => {
    const comments = createCommentsExtension({ selectionAction: false });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Intro.\n\n```ts\nconst answer = 42;\n```",
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);
    const codeRange = findTextRange(editor, "answer = 42");
    expect(api.commands.createThread({ id: "code-1", from: codeRange.from, to: codeRange.to, color: "green" })).toBe(true);

    const codeSegments = codeBlockHighlightsPluginKey.getState(editor.view.state);
    expect(codeSegments).toHaveLength(1);
    expect(codeSegments?.[0]?.primaryId).toBe("code-1");
    expect(codeSegments?.[0]?.color).toBe("green");

    // Works in markora/minimal with zero CodeMirror/Yjs dependencies
    const minimalComments = createCommentsExtension({ selectionAction: false });
    const minimal = track(createMinimalEditor({
      element: createHost(),
      markdown: "Minimal **editor** with comments.",
      extensions: [minimalComments],
    }));
    const mApi = minimal.extensions.get(minimalComments);
    const mRange = reanchorQuoteInDoc(minimal.view.state.doc, { text: "editor", textBefore: "", textAfter: "" })!;
    expect(mApi.commands.createThread({ id: "min-1", from: mRange.from, to: mRange.to, body: "Lean!" })).toBe(true);
    expect(mApi.state.getThread("min-1")?.comments[0]?.body).toBe("Lean!");
  });

  it("sanitizes untrusted highlight colors and renders optional comments sidebar panel", () => {
    expect(sanitizeHighlightColor("blue")).toBe("blue");
    expect(sanitizeHighlightColor("#ff00aa")).toBe("#ff00aa");
    expect(sanitizeHighlightColor("red; background:url(javascript:alert(1))")).toBe("yellow");

    const comments = createCommentsExtension({ currentUser: { name: "Ada" }, selectionAction: false });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Review this sentence carefully.",
      extensions: [comments],
    }));
    const panelHost = createHost();
    const panel = track(createCommentsPanel({
      editor,
      comments,
      container: panelHost,
      currentUser: { name: "Ada" },
    }));

    const range = findTextRange(editor, "this sentence");
    editor.extensions.get(comments).commands.createThread({
      id: "p1",
      from: range.from,
      to: range.to,
      body: "Sidebar comment body",
    });

    expect(panelHost.textContent).toContain("Sidebar comment body");
    expect(panelHost.textContent).toContain("Open (1)");

    panel.setFilter("resolved");
    expect(panelHost.textContent).toContain("No resolved threads yet.");
  });

  it("syncs highlights, replies, and resolves live across editing & read-only Yjs peers via createYjsCommentsSync", async () => {
    const channel = `markora-test-comments-yjs-${Date.now()}`;
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const awA = new Awareness(docA);
    const awB = new Awareness(docB);

    const collabA = createCollabExtension({
      doc: docA,
      awareness: awA,
      user: { name: "Alice" },
      initialMarkdown: "Shared collaborative spec with reviewable clauses.",
    });
    const collabB = createCollabExtension({
      doc: docB,
      awareness: awB,
      user: { name: "Bob" },
    });
    const commentsA = createCommentsExtension({
      currentUser: { name: "Alice" },
      selectionAction: false,
    });
    const commentsB = createCommentsExtension({
      currentUser: { name: "Bob" },
      allowInReadOnly: true,
      selectionAction: false,
    });

    const syncA = createBroadcastChannelSync(docA, awA, channel);
    const syncB = createBroadcastChannelSync(docB, awB, channel);

    const editorA = track(createEditor({
      element: createHost(),
      editable: true,
      extensions: [collabA, commentsA],
    }));
    // Peer B is in READ-ONLY mode!
    const editorB = track(createEditor({
      element: createHost(),
      editable: false,
      extensions: [collabB, commentsB],
    }));

    const yCommentsA = track(createYjsCommentsSync(docA, editorA, commentsA));
    const yCommentsB = track(createYjsCommentsSync(docB, editorB, commentsB));
    mounted.push({
      destroy() {
        syncA.destroy();
        syncB.destroy();
        awA.destroy();
        awB.destroy();
        docA.destroy();
        docB.destroy();
      },
    });

    // Wait for async BroadcastChannel delivery in jsdom
    await vi.waitFor(() => {
      expect(editorB.getMarkdown()).toContain("reviewable clauses");
    });

    // Read-only Peer B adds a comment -> syncs live to Editing Peer A!
    const bApi = editorB.extensions.get(commentsB);
    const aApi = editorA.extensions.get(commentsA);
    const clause = findTextRange(editorB, "reviewable clauses");
    expect(bApi.commands.createThread({
      id: "y-thread-1",
      from: clause.from,
      to: clause.to,
      body: "From read-only reviewer Bob",
      color: "pink",
    })).toBe(true);

    await vi.waitFor(() => {
      expect(aApi.state.getThread("y-thread-1")?.comments[0]?.body).toBe("From read-only reviewer Bob");
    });
    expect(aApi.state.getThread("y-thread-1")?.color).toBe("pink");

    // Editing Peer A replies & edits text before the highlight -> syncs back to Read-Only Peer B!
    expect(aApi.commands.addReply("y-thread-1", {
      id: "y-reply-1",
      body: "Fixed by Alice",
    })).toBe(true);
    editorA.view.dispatch(editorA.view.state.tr.insertText("Updated: ", 1));

    await vi.waitFor(() => {
      const bThread = bApi.state.getThread("y-thread-1");
      expect(bThread?.comments.map((c) => c.body)).toEqual([
        "From read-only reviewer Bob",
        "Fixed by Alice",
      ]);
      expect(editorB.view.state.doc.textBetween(bThread!.from, bThread!.to, "\n")).toBe("reviewable clauses");
    });

    // Ensure yCommentsA/B handles remain valid until teardown
    expect(yCommentsA).toBeDefined();
    expect(yCommentsB).toBeDefined();
  });

  it("cycles cleanly through 3 overlapping highlights and keeps canonical narrowest-first ids", () => {
    const outer: CommentThread = {
      id: "outer",
      from: 2,
      to: 20,
      quote: { text: "outer span", textBefore: "", textAfter: "" },
      orphaned: false,
      color: "yellow",
      status: "open",
      comments: [],
      createdAt: 100,
      updatedAt: 100,
    };
    const middle: CommentThread = {
      id: "middle",
      from: 5,
      to: 16,
      quote: { text: "middle span", textBefore: "", textAfter: "" },
      orphaned: false,
      color: "green",
      status: "open",
      comments: [],
      createdAt: 150,
      updatedAt: 150,
    };
    const inner: CommentThread = {
      id: "inner",
      from: 8,
      to: 14,
      quote: { text: "inner", textBefore: "", textAfter: "" },
      orphaned: false,
      color: "blue",
      status: "open",
      comments: [],
      createdAt: 200,
      updatedAt: 200,
    };

    const segs = computeHighlightSegments([outer, middle, inner], {
      activeThreadId: null,
      hoveredThreadId: null,
      showResolved: false,
    });
    const center = segs.find((s) => s.from === 8 && s.to === 14)!;
    expect(center.primaryId).toBe("inner");
    expect(center.ids).toEqual(["inner", "middle", "outer"]);
    expect(center.count).toBe(3);

    const activeOuter = computeHighlightSegments([outer, middle, inner], {
      activeThreadId: "outer",
      hoveredThreadId: null,
      showResolved: false,
    });
    const centerActive = activeOuter.find((s) => s.from === 8 && s.to === 14)!;
    expect(centerActive.primaryId).toBe("outer");
    expect(centerActive.active).toBe(true);
    // Canonical ids order remains stable so click cycling reaches all 3 threads!
    expect(centerActive.ids).toEqual(["inner", "middle", "outer"]);
  });

  it("keeps UTF-16 alignment after case-folding expansions (İ) and handles surrogate pairs safely", () => {
    const editor = track(createEditor({
      element: createHost(),
      markdown: "İstanbul 😀 prefix target phrase suffix 🚀 end.",
    }));

    const match = reanchorQuoteInDoc(editor.view.state.doc, {
      text: "target phrase",
      textBefore: "prefix ",
      textAfter: " suffix",
    });
    expect(match).not.toBeNull();
    expect(editor.view.state.doc.textBetween(match!.from, match!.to, "\n")).toBe("target phrase");

    const extracted = extractCommentQuote(editor.view.state.doc, match!.from, match!.to, { contextChars: 11 });
    expect(extracted?.quote.text).toBe("target phrase");
    // Ensure no lone UTF-16 surrogates leak into context slices
    expect(extracted?.quote.textBefore).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(extracted?.quote.textAfter).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });

  it("preserves highlights across code-block full replaceWith edits, partial reconciles, and hard_break without duplicate notifications", () => {
    const onThreadsChange = vi.fn();
    const comments = createCommentsExtension({
      selectionAction: false,
      onThreadsChange,
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Line one\\\nLine two\n\n```ts\nconst x = 1;\nconst y = 2;\n```\n\nTail paragraph.",
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);

    // 1. Highlight spanning a hard_break
    const hb = findTextRange(editor, "one\nLine");
    expect(api.commands.createThread({ id: "hb-1", from: hb.from, to: hb.to, body: "Break" })).toBe(true);
    // 2. Highlight inside code block
    const codeTarget = findTextRange(editor, "const y = 2;");
    expect(api.commands.createThread({ id: "cb-1", from: codeTarget.from, to: codeTarget.to, body: "Code" })).toBe(true);

    onThreadsChange.mockClear();

    // Unrelated click/selection must NOT double-fire onThreadsChange
    editor.view.dispatch(
      editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, 1)),
    );
    expect(onThreadsChange).not.toHaveBeenCalled();

    // Typing at the end of the tail paragraph must NOT re-emit hb-1 (hard_break)
    editor.view.dispatch(
      editor.view.state.tr.insertText(" More.", editor.view.state.doc.content.size - 1),
    );
    expect(onThreadsChange).not.toHaveBeenCalled();

    // Simulate CodeMirror forwardUpdate replacing the entire code block node text
    let codeBlockPos = -1;
    let codeBlockNodeSize = 0;
    editor.view.state.doc.descendants((node, pos) => {
      if (node.type.name === "code_block") {
        codeBlockPos = pos;
        codeBlockNodeSize = node.nodeSize;
        return false;
      }
      return true;
    });
    expect(codeBlockPos).toBeGreaterThan(0);
    editor.view.dispatch(
      editor.view.state.tr.replaceWith(
        codeBlockPos + 1,
        codeBlockPos + codeBlockNodeSize - 1,
        editor.view.state.schema.text("const x = 100;\nconst y = 2;"),
      ),
    );
    const cbAfter = api.state.getThread("cb-1")!;
    expect(cbAfter.orphaned).toBe(false);
    expect(editor.view.state.doc.textBetween(cbAfter.from, cbAfter.to, "\n")).toBe("const y = 2;");
  });

  it("allows read/view/sync commands and scrollToThread (without CSS.escape) even when allowInReadOnly is false", () => {
    const comments = createCommentsExtension({
      allowInReadOnly: false,
      selectionAction: false,
    });
    const editor = track(createEditor({
      element: createHost(),
      editable: false,
      markdown: "Readonly document with target phrase.",
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);

    expect(api.state.canAnnotate()).toBe(false);
    const range = findTextRange(editor, "target phrase");
    expect(api.commands.createThread({ id: "blocked-ro", from: range.from, to: range.to })).toBe(false);

    // Non-mutating loadThreads, setActiveThread, scrollToThread, setShowResolved MUST still work!
    expect(api.commands.loadThreads([
      {
        id: "loaded-1",
        quote: { text: "target phrase", textBefore: "with ", textAfter: "." },
        color: "blue",
        status: "open",
        comments: [{ id: "m1", author: { name: "Ada" }, body: "Loaded note", createdAt: 1000 }],
      },
    ])).toBe(true);
    expect(api.state.getThread("loaded-1")?.orphaned).toBe(false);
    expect(api.commands.setActiveThread("loaded-1")).toBe(true);
    expect(() => api.commands.scrollToThread("loaded-1")).not.toThrow();
    expect(api.commands.setShowResolved(true)).toBe(true);

    // Hostile / malformed loadThreads inputs (command runtime wraps TypeError in extension error)
    let loadErr: unknown;
    try {
      api.commands.loadThreads(null as unknown as []);
    } catch (err) {
      loadErr = err;
    }
    expect(loadErr).toBeInstanceOf(Error);
    expect((loadErr as Error & { cause?: unknown }).cause).toBeInstanceOf(TypeError);
    expect(api.commands.loadThreads([
      { id: "bad id with spaces", quote: { text: "target phrase", textBefore: "", textAfter: "" } },
      { id: "ok-id", offsetHint: Number.NaN, color: "red; background:url(x)", quote: { text: "target phrase", textBefore: "", textAfter: "" } },
    ])).toBe(true);
    expect(api.state.getThread("bad id with spaces")).toBeNull();
    expect(api.state.getThread("ok-id")?.color).toBe("yellow");
  });

  it("built-in inline comment composer preserves typed input across selectionchange and submits cleanly", async () => {
    const comments = createCommentsExtension({
      currentUser: { name: "Ada" },
      // Default selectionAction: true, no onRequestCreateComment -> uses inline composer
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Inline composer target sentence.",
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);

    const target = findTextRange(editor, "target sentence");
    editor.view.dispatch(
      editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, target.from, target.to)),
    );
    await vi.waitFor(() => {
      expect(document.querySelector('.mdw-comment-popover button[data-mdw-comment-action="comment"]')).not.toBeNull();
    });

    const openBtn = document.querySelector<HTMLButtonElement>('.mdw-comment-popover button[data-mdw-comment-action="comment"]')!;
    openBtn.click();

    const textarea = document.querySelector<HTMLTextAreaElement>(".mdw-comment-composer__input")!;
    expect(textarea).not.toBeNull();
    textarea.value = "Inline comment survives selectionchange";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));

    // Simulate focus leaving editor + selectionchange while typing in composer
    document.dispatchEvent(new Event("selectionchange"));
    await new Promise((r) => setTimeout(r, 25));

    // Composer textarea must NOT have been wiped!
    expect(document.querySelector<HTMLTextAreaElement>(".mdw-comment-composer__input")?.value).toBe(
      "Inline comment survives selectionchange",
    );

    const form = document.querySelector<HTMLFormElement>(".mdw-comment-composer")!;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

    const threads = api.state.getThreads();
    expect(threads).toHaveLength(1);
    expect(threads[0]?.comments[0]?.body).toBe("Inline comment survives selectionchange");
  });

  it("panel ignores hover-only updates so active edit/reply inputs are never destroyed", () => {
    const comments = createCommentsExtension({
      currentUser: { name: "Ada" },
      selectionAction: false,
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Hover stability check text.",
      extensions: [comments],
    }));
    const panelHost = createHost();
    track(createCommentsPanel({
      editor,
      comments,
      container: panelHost,
      currentUser: { name: "Ada" },
    }));
    const api = editor.extensions.get(comments);
    const range = findTextRange(editor, "stability check");
    api.commands.createThread({ id: "hov-1", from: range.from, to: range.to, body: "Initial" });

    const replyInput = panelHost.querySelector<HTMLInputElement>(".mdw-comment-card__reply-input")!;
    expect(replyInput).not.toBeNull();
    replyInput.focus();
    replyInput.value = "Draft reply";

    // Hovering highlight changes hoveredThreadId -> must NOT rebuild panel DOM!
    api.commands.setHoveredThread("hov-1");
    api.commands.setHoveredThread(null);
    expect(panelHost.querySelector(".mdw-comment-card__reply-input")).toBe(replyInput);
    expect(replyInput.value).toBe("Draft reply");
  });

  it("CRDT Yjs sync handles concurrent replies, cross-peer deletes/reopens, combined updates, right-edge typing, and teardown order", () => {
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

    const collabA = createCollabExtension({
      doc: docA,
      awareness: awA,
      user: { name: "Alice" },
      initialMarkdown: "Shared alpha beta gamma.",
    });
    const collabB = createCollabExtension({
      doc: docB,
      awareness: awB,
      user: { name: "Bob" },
    });
    const commentsA = createCommentsExtension({ currentUser: { name: "Alice" }, selectionAction: false });
    const commentsB = createCommentsExtension({ currentUser: { name: "Bob" }, selectionAction: false });

    const editorA = track(createEditor({ element: createHost(), extensions: [collabA, commentsA] }));
    const editorB = track(createEditor({ element: createHost(), extensions: [collabB, commentsB] }));
    const ySyncA = createYjsCommentsSync(docA, editorA, commentsA);
    const ySyncB = createYjsCommentsSync(docB, editorB, commentsB);
    mounted.push({
      destroy() {
        ySyncA.destroy();
        ySyncB.destroy();
        awA.destroy();
        awB.destroy();
        docA.destroy();
        docB.destroy();
      },
    });

    syncDocs();
    const aApi = editorA.extensions.get(commentsA);
    const bApi = editorB.extensions.get(commentsB);

    // 1. Peer A creates t1 -> syncs to Peer B
    const beta = findTextRange(editorA, "beta");
    expect(aApi.commands.createThread({ id: "t1", from: beta.from, to: beta.to, body: "Start" })).toBe(true);
    syncDocs();
    expect(bApi.state.getThread("t1")?.comments[0]?.body).toBe("Start");

    // 2. While disconnected: Peer B edits text before t1, replies to t1, AND creates t2;
    //    Peer A concurrently replies to t1! Syncing both ways must preserve ALL replies + t2!
    editorB.view.dispatch(editorB.view.state.tr.insertText("Prefix ", 1));
    expect(bApi.commands.addReply("t1", { id: "r-bob", body: "Bob reply" })).toBe(true);
    const gammaB = findTextRange(editorB, "gamma");
    expect(bApi.commands.createThread({ id: "t2", from: gammaB.from, to: gammaB.to, body: "Bob t2" })).toBe(true);
    expect(aApi.commands.addReply("t1", { id: "r-alice", body: "Alice reply" })).toBe(true);

    syncDocs();
    expect(aApi.state.getThread("t2")?.comments[0]?.body).toBe("Bob t2");
    expect(bApi.state.getThread("t2")?.comments[0]?.body).toBe("Bob t2");
    expect(aApi.state.getThread("t1")?.comments.map((m) => m.id).sort()).toEqual(["r-alice", "r-bob", aApi.state.getThread("t1")!.comments[0]!.id].sort());
    expect(bApi.state.getThread("t1")?.comments.map((m) => m.id).sort()).toEqual(aApi.state.getThread("t1")?.comments.map((m) => m.id).sort());

    // 3. Cross-peer resolve -> reopen & delete (verifies lastSyncedThreads stays fresh after pull)
    expect(bApi.commands.resolveThread("t2")).toBe(true);
    syncDocs();
    expect(aApi.state.getThread("t2")?.status).toBe("resolved");
    expect(aApi.commands.reopenThread("t2")).toBe(true);
    syncDocs();
    expect(bApi.state.getThread("t2")?.status).toBe("open");
    expect(aApi.commands.deleteThread("t2")).toBe(true);
    syncDocs();
    expect(bApi.state.getThread("t2")).toBeNull();

    // 4. Right-edge typing bias (assoc = -1): typing immediately after t1 ("beta")
    //    must NOT expand t1 across newly typed text after another sync event!
    const t1Before = aApi.state.getThread("t1")!;
    editorA.view.dispatch(editorA.view.state.tr.insertText("EXTRA", t1Before.to));
    syncDocs();
    expect(bApi.commands.addReply("t1", { id: "r-after", body: "Ping" })).toBe(true);
    syncDocs();
    const t1AfterA = aApi.state.getThread("t1")!;
    const t1AfterB = bApi.state.getThread("t1")!;
    expect(editorA.view.state.doc.textBetween(t1AfterA.from, t1AfterA.to, "\n")).toBe("beta");
    expect(editorB.view.state.doc.textBetween(t1AfterB.from, t1AfterB.to, "\n")).toBe("beta");

    // 5. Destroying editor before commentsSync must not throw on subsequent Y.Doc mutations
    editorB.destroy();
    expect(() => {
      editorA.view.dispatch(editorA.view.state.tr.insertText("!", 1));
      syncDocs();
    }).not.toThrow();
  });

  it("clears activeThreadId when moving cursor away, selecting other text, or clicking plain text (editing & read-only), while preserving overlap cycling and sidebar activation", async () => {
    const markdown = "First alpha beta gamma line.\n\nSecond delta epsilon zeta line.";
    const comments = createCommentsExtension({
      currentUser: { name: "Ada" },
      overlappingHighlight: "allow",
      allowInReadOnly: true,
      selectionAction: false,
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);

    const r1 = findTextRange(editor, "alpha beta");
    const r2 = findTextRange(editor, "beta gamma");
    const rOther = findTextRange(editor, "epsilon");

    expect(api.commands.createThread({ id: "t1", from: r1.from, to: r1.to, body: "One" })).toBe(true);
    expect(api.commands.createThread({ id: "t2", from: r2.from, to: r2.to, body: "Two" })).toBe(true);
    expect(api.state.getActiveThreadId()).toBe("t2");

    // 1. Moving caret inside the active highlight keeps it active
    editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, r2.from + 1)));
    expect(api.state.getActiveThreadId()).toBe("t2");

    // 2. Clicking overlapping highlight still cycles active thread (t2 -> t1)
    const overlapEl = editor.view.dom.querySelector<HTMLElement>('.mdw-highlight[data-mdw-highlight-count="2"]');
    expect(overlapEl).not.toBeNull();
    overlapEl!.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(api.state.getActiveThreadId()).toBe("t1");

    // 3. Moving caret outside the active highlight clears activeThreadId
    editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, rOther.from)));
    expect(api.state.getActiveThreadId()).toBeNull();
    expect(editor.view.dom.querySelectorAll('.mdw-highlight[data-mdw-highlight-active="true"]')).toHaveLength(0);

    // 4. Selecting other text clears activeThreadId
    expect(api.commands.setActiveThread("t1")).toBe(true);
    expect(api.state.getActiveThreadId()).toBe("t1");
    editor.view.dispatch(
      editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, rOther.from, rOther.to)),
    );
    expect(api.state.getActiveThreadId()).toBeNull();

    // 5. Clicking plain text when caret is already elsewhere (e.g. after sidebar activation) clears activeThreadId
    expect(api.commands.setActiveThread("t2")).toBe(true);
    expect(api.state.getActiveThreadId()).toBe("t2");
    const paragraphs = editor.view.dom.querySelectorAll("p");
    paragraphs[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(api.state.getActiveThreadId()).toBeNull();

    // 6. External reconcileMarkdown and remote Yjs/extension transactions preserve activeThreadId
    expect(api.commands.setActiveThread("t1")).toBe(true);
    expect(editor.commands.reconcileMarkdown(`${markdown}\n\nThird line.`)).toBe(true);
    expect(api.state.getActiveThreadId()).toBe("t1");
    const remoteTr = editor.view.state.tr
      .setSelection(TextSelection.create(editor.view.state.doc, rOther.from))
      .setMeta("y-sync$", { isChangeOrigin: true });
    editor.view.dispatch(remoteTr);
    expect(api.state.getActiveThreadId()).toBe("t1");

    // 7. Read-only mode: clicking plain text or selecting other text clears activeThreadId
    const roComments = createCommentsExtension({
      currentUser: { name: "Bob" },
      allowInReadOnly: true,
      selectionAction: false,
    });
    const roEditor = track(createEditor({
      element: createHost(),
      editable: false,
      markdown,
      extensions: [roComments],
    }));
    const roApi = roEditor.extensions.get(roComments);
    const roRange = findTextRange(roEditor, "alpha beta");
    expect(roApi.commands.createThread({ id: "ro-1", from: roRange.from, to: roRange.to, body: "RO note" })).toBe(true);
    expect(roApi.state.getActiveThreadId()).toBe("ro-1");
    const roParas = roEditor.view.dom.querySelectorAll("p");
    roParas[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(roApi.state.getActiveThreadId()).toBeNull();
    // Drag-selecting text in another paragraph while read-only also clears activeThreadId
    expect(roApi.commands.setActiveThread("ro-1")).toBe(true);
    expect(roApi.state.getActiveThreadId()).toBe("ro-1");
    const textNode = roParas[1]!.firstChild;
    expect(textNode).not.toBeNull();
    const domRange = document.createRange();
    domRange.setStart(textNode!, 0);
    domRange.setEnd(textNode!, 6);
    const domSel = document.getSelection();
    domSel?.removeAllRanges();
    domSel?.addRange(domRange);
    document.dispatchEvent(new Event("selectionchange"));
    roEditor.view.dom.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    await vi.waitFor(() => {
      expect(roApi.state.getActiveThreadId()).toBeNull();
    });
    domSel?.removeAllRanges();
  });

  it("shows the floating action pill consistently when activating an existing highlight (editing & read-only): recolor, comment/reply, and delete", () => {
    const markdown = "First alpha beta gamma line.\n\nSecond delta line.";
    const comments = createCommentsExtension({
      currentUser: { name: "Ada" },
      allowInReadOnly: true,
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      extensions: [comments],
    }));
    const api = editor.extensions.get(comments);

    // 1. Create a standalone yellow highlight -> popover stays closed right after creation
    const alpha = findTextRange(editor, "alpha beta");
    expect(api.commands.createThread({ id: "hl-1", from: alpha.from, to: alpha.to, color: "yellow" })).toBe(true);
    expect(document.querySelector(".mdw-comment-popover")).toBeNull();

    // 2. Clicking the highlight activates it and shows the floating pill with yellow selected
    const hlSpan = editor.view.dom.querySelector<HTMLElement>('.mdw-highlight[data-mdw-highlight-ids~="hl-1"]')!;
    hlSpan.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));

    const popover = document.querySelector<HTMLElement>('.mdw-comment-popover[data-target-kind="thread"]');
    expect(popover).not.toBeNull();
    expect(popover?.dataset.mdwThreadId).toBe("hl-1");
    expect(popover?.querySelector('button[data-mdw-comment-action="comment"]')?.textContent).toBe("Comment");
    expect(popover?.querySelector('button[data-mdw-comment-action="highlight-yellow"]')?.getAttribute("data-selected")).toBe("true");

    // 3. Clicking the green swatch recolors the highlight in place and moves the selected ring
    popover!.querySelector<HTMLButtonElement>('button[data-mdw-comment-action="highlight-green"]')!.click();
    expect(api.state.getThread("hl-1")?.color).toBe("green");
    expect(
      document.querySelector('.mdw-comment-popover button[data-mdw-comment-action="highlight-green"]')?.getAttribute("data-selected"),
    ).toBe("true");

    // 4. Clicking Comment opens the inline composer and attaches a comment to the existing thread
    document.querySelector<HTMLButtonElement>('.mdw-comment-popover button[data-mdw-comment-action="comment"]')!.click();
    const textarea = document.querySelector<HTMLTextAreaElement>(".mdw-comment-composer__input")!;
    expect(textarea).not.toBeNull();
    textarea.value = "Attached via active highlight pill";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector<HTMLFormElement>(".mdw-comment-composer")!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    expect(api.state.getThread("hl-1")?.comments).toHaveLength(1);
    expect(api.state.getThread("hl-1")?.comments[0]?.body).toBe("Attached via active highlight pill");

    // 5. Re-activating the highlight (now with comments) shows "Reply" and works in read-only mode too
    editor.updateOptions({ editable: false });
    const hlSpanRo = editor.view.dom.querySelector<HTMLElement>('.mdw-highlight[data-mdw-highlight-ids~="hl-1"]')!;
    hlSpanRo.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(document.querySelector('.mdw-comment-popover button[data-mdw-comment-action="reply"]')?.textContent).toBe("Reply");

    // 6. Clicking plain text hides the pill
    const secondPara = editor.view.dom.querySelectorAll("p")[1]!;
    secondPara.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(document.querySelector(".mdw-comment-popover")).toBeNull();

    // 7. Activating via setActiveThread and clicking delete removes the highlight cleanly
    expect(api.commands.setActiveThread("hl-1")).toBe(true);
    document.querySelector<HTMLButtonElement>('.mdw-comment-popover button[data-mdw-comment-action="delete"]')!.click();
    expect(api.state.getThread("hl-1")).toBeNull();
    expect(document.querySelector(".mdw-comment-popover")).toBeNull();
  });
});
