import { TextSelection } from "prosemirror-state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEditor } from "../src/index";
import {
  createCommentsExtension,
  createCommentsPanel,
  renderRichCommentBody,
} from "../src/comments";
import {
  attachMentionAutocomplete,
  createMentionsExtension,
  extractMentionsFromText,
  type MentionItem,
} from "../src/mentions";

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

const TEAM: readonly MentionItem[] = [
  { id: "u-ada", handle: "ada", label: "Ada Lovelace", description: "Core Architecture", color: "#2563eb" },
  { id: "u-grace", handle: "grace", label: "Grace Hopper", description: "Compilers", color: "#db2777" },
  { id: "u-linus", handle: "linus", label: "Linus Torvalds", description: "Kernel", color: "#0d9488" },
];

afterEach(() => {
  while (mounted.length > 0) {
    mounted.pop()?.destroy();
  }
  document.body.innerHTML = "";
});

describe("markora/mentions & rich comment bodies", () => {
  it("tokenizes and round-trips @mentions in Markdown without matching emails or scoped packages", () => {
    const mentions = createMentionsExtension({ items: TEAM });
    const markdown = "Ping @ada and @grace about @markora/react-ui — email me@ke.wang.";
    const editor = track(createEditor({
      element: createHost(),
      markdown,
      extensions: [mentions],
    }));
    const api = editor.extensions.get(mentions);

    const inDoc = api.state.getMentionsInDoc();
    expect(inDoc.map((m) => m.handle)).toEqual(["ada", "grace"]);
    expect(inDoc[0]).toMatchObject({ id: "u-ada", handle: "ada", label: "Ada Lovelace" });

    // Email and scoped package stay literal plain text, not mention pills
    const pills = Array.from(editor.view.dom.querySelectorAll<HTMLElement>(".mdw-mention"));
    expect(pills.map((p) => p.textContent)).toEqual(["@ada", "@grace"]);

    // Canonical Markdown round-trips cleanly with zero custom syntax pollution
    expect(editor.getMarkdown()).toBe(markdown);
  });

  it("supports keyboard @mention autocomplete and async search cancellation in the editor", async () => {
    let resolveSlow!: (items: readonly MentionItem[]) => void;
    let calls = 0;
    const asyncSource = (query: string) => {
      calls += 1;
      if (query === "a") {
        return new Promise<readonly MentionItem[]>((resolve) => {
          resolveSlow = resolve;
        });
      }
      return Promise.resolve(TEAM.filter((m) => m.handle!.startsWith(query)));
    };

    const selected: string[] = [];
    const mentions = createMentionsExtension({
      items: asyncSource,
      onSelect: (item) => selected.push(item.id),
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Review with ",
      extensions: [mentions],
    }));

    const endPos = editor.view.state.doc.content.size - 1;
    // Type " @a" (slow promise) then immediately refine to " @ad" (fast promise)
    const tr1 = editor.view.state.tr.insertText(" @a", endPos);
    tr1.setSelection(TextSelection.create(tr1.doc, endPos + 3));
    editor.view.dispatch(tr1);

    const posAfterA = editor.view.state.doc.content.size - 1;
    const tr2 = editor.view.state.tr.insertText("d", posAfterA);
    tr2.setSelection(TextSelection.create(tr2.doc, posAfterA + 1));
    editor.view.dispatch(tr2);
    await vi.waitFor(() => {
      expect(document.querySelectorAll(".mdw-mention-menu__item")).toHaveLength(1);
    });

    // Resolving the stale "@a" query late must NOT clobber the newer "@ad" results!
    resolveSlow(TEAM);
    await new Promise((r) => setTimeout(r, 10));
    expect(document.querySelectorAll(".mdw-mention-menu__item")).toHaveLength(1);
    expect(calls).toBeGreaterThanOrEqual(2);

    // Press Enter -> inserts mention node + space
    const enterEvent = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    editor.view.someProp("handleKeyDown", (fn) => fn(editor.view, enterEvent));

    expect(selected).toEqual(["u-ada"]);
    expect(editor.getMarkdown()).toBe("Review with @ada ");
    expect(editor.extensions.get(mentions).state.getMentionsInDoc().map((m) => m.handle)).toEqual(["ada"]);
  });

  it("uses provider ranking, Unicode search and synchronous rendering across editor and comments", async () => {
    const handle = "a".repeat(40);
    const search = vi.fn(async (_query: string, _signal: AbortSignal) => TEAM);
    const source = { search, resolve: (name: string) => name === "ada" ? TEAM[0]! : null };
    const mentions = createMentionsExtension({ items: source });
    const markdown = "Hello @ada, @" + handle + ".";
    const editor = track(createEditor({ element: createHost(), extensions: [mentions], markdown }));
    const host = createHost();
    host.append(renderRichCommentBody(document, markdown, { mentions: source }));
    expect(editor.extensions.get(mentions).state.getMentionsInDoc().map(m => m.id)).toEqual(["u-ada", handle]);
    expect(host.querySelectorAll(".mdw-comment-mention")).toHaveLength(2);
    expect(extractMentionsFromText(markdown)).toEqual(["ada", handle]);
    expect(search).not.toHaveBeenCalled();

    const end = editor.view.state.doc.content.size - 1;
    const tr = editor.view.state.tr.insertText(" @林", end);
    editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 3)));
    await vi.waitFor(() => expect(document.querySelectorAll(".mdw-mention-menu__item")).toHaveLength(3));
    expect(search.mock.calls[0]![0]).toBe("林");
    const active = editor.view.dom.getAttribute("aria-activedescendant");
    expect(document.getElementById(active!)?.textContent).toContain("Ada Lovelace");
    editor.extensions.get(mentions).commands.close();
    expect(editor.view.dom.hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("cancels on trigger removal and teardown, blocks stale selection and reports provider states", async () => {
    const input = document.createElement("input");
    document.body.append(input);
    let finish!: (items: readonly MentionItem[]) => void;
    let signal!: AbortSignal;
    const ac = track(attachMentionAutocomplete(input, {
      items: {
        search(query, request) {
          signal = request;
          if (!query) return TEAM;
          if (query === "none") return [];
          if (query === "error") return Promise.reject(new Error("internal"));
          return new Promise(resolve => { finish = resolve; });
        },
        emptyMessage: "No matches here",
        errorMessage: "Unavailable",
      },
    }));
    const type = (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event("input"));
    };
    type("@");
    expect(document.querySelectorAll(".mdw-mention-menu__item")).toHaveLength(3);
    type("@a");
    expect(document.querySelector(".mdw-mention-menu__item")).toBeNull();
    const enter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(input.value).toBe("@a");
    type("");
    expect(signal.aborted).toBe(true);
    finish(TEAM);
    await Promise.resolve();
    expect(ac.isOpen()).toBe(false);
    type("@none");
    expect(document.querySelector('[role="status"]')?.textContent).toBe("No matches here");
    type("@error");
    await Promise.resolve();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Unavailable");
    type("@b");
    ac.destroy();
    expect(signal.aborted).toBe(true);
    finish(TEAM);
    await Promise.resolve();
    expect(document.querySelector(".mdw-mention-menu")).toBeNull();
  });

  it("renders rich Markdown comment bodies safely (bold, italic, strike, code, links, lists, @mentions) and blocks XSS", () => {
    const clicked: string[] = [];
    const host = createHost();
    const frag = renderRichCommentBody(
      document,
      [
        "Hey @ada — check **bold**, *italic*, ~~old~~, `snake_case_var`, and [docs](https://markora.dev).",
        "Blocked: [xss](javascript:alert(1)) <script>alert(2)</script> me@ke.wang @markora/ui",
        "- First item for @grace",
        "- Second item with https://example.com/path.",
      ].join("\n"),
      {
        mentions: TEAM,
        onMentionClick: (evt) => clicked.push(evt.handle),
      },
    );
    host.append(frag);

    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("strong")?.textContent).toBe("bold");
    expect(host.querySelector("em")?.textContent).toBe("italic");
    expect(host.querySelector("del")?.textContent).toBe("old");
    expect(host.querySelector("code")?.textContent).toBe("snake_case_var");

    const links = Array.from(host.querySelectorAll("a"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://markora.dev/",
      "https://example.com/path",
    ]);
    expect(links.every((a) => a.rel === "noopener noreferrer")).toBe(true);

    const mentionButtons = Array.from(host.querySelectorAll<HTMLButtonElement>(".mdw-comment-mention"));
    expect(mentionButtons.map((b) => b.textContent)).toEqual(["@ada", "@grace"]);
    mentionButtons[0]!.click();
    expect(clicked).toEqual(["ada"]);

    expect(host.querySelectorAll("ul.mdw-comment-rich__list > li")).toHaveLength(2);
    expect(extractMentionsFromText("Hi @ada, cc @grace, me@ke.wang, @markora/ui")).toEqual(["ada", "grace"]);
  });

  it("wires @mention autocomplete and onMentioned notifications inside CommentsPanel and standalone inputs", () => {
    const mentionedEvents: Array<{ threadId: string; handles: readonly string[] }> = [];
    const comments = createCommentsExtension({
      currentUser: { name: "Reviewer" },
      mentions: TEAM,
      selectionAction: false,
      onMentioned: (evt) => mentionedEvents.push({ threadId: evt.threadId, handles: evt.handles }),
    });
    const editor = track(createEditor({
      element: createHost(),
      markdown: "Important architecture clause here.",
      extensions: [comments],
    }));
    const panelHost = createHost();
    const panel = track(createCommentsPanel({
      editor,
      comments,
      container: panelHost,
      currentUser: { name: "Reviewer" },
      mentions: TEAM,
    }));

    panel.openComposer({
      from: 1,
      to: 10,
      text: "Important",
      quote: { text: "Important", textBefore: "", textAfter: " architecture" },
      rect: { left: 10, top: 10, right: 80, bottom: 28 },
    });

    const draft = panelHost.querySelector<HTMLTextAreaElement>(".mdw-comment-card__draft-input")!;
    expect(draft).not.toBeNull();
    // Formatting toolbar Bold button works
    draft.value = "Check @gr";
    draft.setSelectionRange(draft.value.length, draft.value.length);
    draft.dispatchEvent(new Event("input", { bubbles: true }));

    // Floating @mention menu opens with Grace Hopper
    expect(document.querySelectorAll(".mdw-mention-menu__item")).toHaveLength(1);
    draft.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(draft.value).toBe("Check @grace ");

    // Submit rich comment body
    draft.value = "Check @grace for **latency** (`p95`)";
    draft.dispatchEvent(new Event("input", { bubbles: true }));
    panelHost.querySelector<HTMLFormElement>(".mdw-comment-card--draft")!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );

    expect(mentionedEvents).toHaveLength(1);
    expect(mentionedEvents[0]?.handles).toEqual(["grace"]);
    expect(panelHost.querySelector(".mdw-comment-msg__body strong")?.textContent).toBe("latency");
    expect(panelHost.querySelector(".mdw-comment-msg__body code")?.textContent).toBe("p95");
    expect(panelHost.querySelector(".mdw-comment-msg__body .mdw-comment-mention")?.textContent).toBe("@grace");

    // Standalone textarea helper clean teardown
    const standalone = document.createElement("textarea");
    document.body.append(standalone);
    const ac = attachMentionAutocomplete(standalone, { items: TEAM });
    standalone.value = "@lin";
    standalone.setSelectionRange(4, 4);
    standalone.dispatchEvent(new Event("input", { bubbles: true }));
    expect(ac.isOpen()).toBe(true);
    ac.destroy();
    expect(ac.isOpen()).toBe(false);
  });

  it("handles audit edge cases: image alt @mentions, formatted **@ada**, code_block guard, Escape precedence, insertSpace:false, editComment onMentioned, and balanced URL parens", () => {
    const mentions = createMentionsExtension({ items: TEAM });
    const md = "![Avatar of @ada](https://example.com/a.png)\n\nPing **@ada** and *@grace* and ~~@linus~~.\n\n```js\nconst x = 1;\n```";
    const editor = track(createEditor({
      element: createHost(),
      markdown: md,
      extensions: [mentions],
    }));

    // 1. Image alt text preserves @ada and formatted mentions round-trip cleanly
    expect(editor.getMarkdown()).toBe(md);
    const inDoc = editor.extensions.get(mentions).state.getMentionsInDoc();
    expect(inDoc.map((m) => m.handle)).toEqual(["ada", "grace", "linus"]);

    // 2. insertMention inside code_block refuses safely without corrupting code_block
    let codePos = -1;
    editor.view.state.doc.descendants((node, pos) => {
      if (node.type.name === "code_block" && codePos < 0) {
        codePos = pos + 3;
      }
    });
    expect(codePos).toBeGreaterThan(0);
    editor.view.dispatch(
      editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, codePos)),
    );
    expect(editor.extensions.get(mentions).commands.insertMention(TEAM[0]!)).toBe(false);
    expect(editor.getMarkdown()).toBe(md);

    // 3. Escape closes mention menu WITHOUT tearing down CommentsPanel draft composer
    const notified: Array<readonly string[]> = [];
    const comments = createCommentsExtension({
      currentUser: { name: "Reviewer" },
      mentions: TEAM,
      selectionAction: false,
      onMentioned: (evt) => notified.push(evt.handles),
    });
    const editor2 = track(createEditor({
      element: createHost(),
      markdown: "Target sentence.",
      extensions: [comments],
    }));
    const panelHost = createHost();
    const panel = track(createCommentsPanel({
      editor: editor2,
      comments,
      container: panelHost,
      currentUser: { name: "Reviewer" },
      mentions: TEAM,
    }));
    panel.openComposer({
      from: 1,
      to: 7,
      text: "Target",
      quote: { text: "Target", textBefore: "", textAfter: " sentence." },
      rect: { left: 10, top: 10, right: 60, bottom: 28 },
    });
    const draft = panelHost.querySelector<HTMLTextAreaElement>(".mdw-comment-card__draft-input")!;
    draft.value = "Hey @ad";
    draft.setSelectionRange(draft.value.length, draft.value.length);
    draft.dispatchEvent(new Event("input", { bubbles: true }));
    expect(document.querySelectorAll(".mdw-mention-menu__item")).toHaveLength(1);

    // First Escape closes mention menu only; draft composer stays open with text intact!
    draft.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(document.querySelector(".mdw-mention-menu")).toBeNull();
    expect(panelHost.querySelector(".mdw-comment-card--draft")).not.toBeNull();
    expect(draft.value).toBe("Hey @ad");

    // 4. insertSpace: false does NOT re-open menu after selection
    const inp = document.createElement("input");
    document.body.append(inp);
    const ac = attachMentionAutocomplete(inp, { items: TEAM, insertSpace: false });
    inp.value = "hi @ad";
    inp.setSelectionRange(6, 6);
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    expect(ac.isOpen()).toBe(true);
    inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(inp.value).toBe("hi @ada");
    expect(ac.isOpen()).toBe(false);
    ac.destroy();

    // 5. editComment notifies only newly added handles and ignores `@code`
    const cApi = editor2.extensions.get(comments);
    cApi.commands.createThread({ id: "t-edit", from: 1, to: 7, body: "Initial **@ada** and `@linus`" });
    expect(notified).toEqual([["ada"]]);
    const msgId = cApi.state.getThread("t-edit")!.comments[0]!.id;
    cApi.commands.editComment("t-edit", msgId, "Updated **@ada** cc @grace");
    expect(notified).toEqual([["ada"], ["grace"]]);

    // 6. Balanced parens in URLs and never nesting <button> inside <a>
    const richHost = createHost();
    richHost.append(
      renderRichCommentBody(
        document,
        "See [ping @ada](https://en.wikipedia.org/wiki/Foo_(bar)) and https://en.wikipedia.org/wiki/Baz_(qux).",
        { mentions: TEAM, onMentionClick: () => {} },
      ),
    );
    const links = Array.from(richHost.querySelectorAll("a"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://en.wikipedia.org/wiki/Foo_(bar)",
      "https://en.wikipedia.org/wiki/Baz_(qux)",
    ]);
    // Inside <a>, @ada must be a <span>, never a nested <button>!
    expect(links[0]!.querySelector("button")).toBeNull();
    expect(links[0]!.querySelector("span.mdw-comment-mention")?.textContent).toBe("@ada");
  });
});
