import { expect, test, type Locator, type Page } from "@playwright/test";

async function selectTextInLocator(page: Page, locator: Locator, needle: string) {
  await locator.scrollIntoViewIfNeeded();
  await locator.evaluate((el, targetText) => {
    el.scrollIntoView({ block: "center", inline: "nearest" });
    const doc = el.ownerDocument;
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node: Text | null;
    while ((node = walker.nextNode() as Text | null)) {
      const idx = (node.textContent ?? "").indexOf(targetText);
      if (idx >= 0) {
        const range = doc.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + targetText.length);
        const sel = doc.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        doc.dispatchEvent(new Event("selectionchange"));
        el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
        return;
      }
    }
    throw new Error(`Could not find text "${targetText}" inside locator`);
  }, needle);
}

test.describe("Google Docs–style highlights and comments E2E", () => {
  test("@required editing mode: select text, add comment via floating pill, cycle overlapping highlights, reply, and resolve", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/docs/comments");
    const editor = page.locator(".comments-editor-host .ProseMirror");
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute("contenteditable", "true");

    // Pre-seeded overlapping highlights and code block highlight render immediately
    await expect(editor.locator('.mdw-highlight[data-mdw-highlight-count="2"]').first()).toBeVisible();
    await expect(page.locator(".mdw-comment-card")).toHaveCount(3);

    // Clicking an overlapping highlight selects and cycles between covering threads
    const overlap = editor.locator('.mdw-highlight[data-mdw-highlight-count="2"]').first();
    await overlap.click();
    const firstActive = await page.locator('.mdw-comment-card[data-active="true"]').getAttribute("data-thread-id");
    expect(firstActive).toBeTruthy();
    await overlap.click();
    const secondActive = await page.locator('.mdw-comment-card[data-active="true"]').getAttribute("data-thread-id");
    expect(secondActive).toBeTruthy();
    expect(secondActive).not.toBe(firstActive);

    // Select text in the final paragraph -> floating popover appears -> create a comment
    const targetParagraph = editor.locator("p", { hasText: "Canonical Markdown stays completely clean" });
    await selectTextInLocator(page, targetParagraph, "completely clean");

    const commentBtn = page.locator('.mdw-comment-popover button[data-mdw-comment-action="comment"]');
    await expect(commentBtn).toBeVisible();
    await commentBtn.click();

    const draftInput = page.getByRole("textbox", { name: "New comment", exact: true });
    await expect(draftInput).toBeVisible();
    await draftInput.fill("Verified clean Markdown serialization!");
    await page.locator('.mdw-comment-card--draft button[type="submit"]').click();

    // New thread card + highlight appear, and Markdown output stays unpolluted
    await expect(page.locator(".mdw-comment-card")).toHaveCount(4);
    await expect(page.locator(".mdw-comment-card", { hasText: "Verified clean Markdown serialization!" })).toBeVisible();
    const mdText = await page.locator('[data-comments-markdown="true"]').textContent();
    expect(mdText).not.toContain("Verified clean Markdown serialization!");
    expect(mdText).not.toContain("mdw-highlight");

    // Add a reply to the active card
    const activeCard = page.locator('.mdw-comment-card[data-active="true"]');
    await activeCard.getByRole("textbox", { name: "Reply", exact: true }).fill("Follow-up reply from E2E");
    await activeCard.locator('.mdw-comment-card__reply button[type="submit"]').click();
    await expect(activeCard).toContainText("Follow-up reply from E2E");

    // Resolve the thread -> Open count drops from 4 to 3
    await activeCard.locator('button[aria-label="Resolve thread"]').click();
    await expect(page.locator(".mdw-comments-panel__tab", { hasText: "Open (3)" })).toBeVisible();
    await expect(page.locator(".mdw-comments-panel__tab", { hasText: "Resolved (1)" })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("@required read-only mode: zero editing chrome/controls, yet users can still highlight and comment (including table & code blocks)", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/docs/comments?readonly=1");
    const editor = page.locator(".comments-editor-host .ProseMirror");
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute("contenteditable", "false");
    await expect(editor).toHaveAttribute("aria-readonly", "true");
    await expect(editor).toHaveAttribute("tabindex", "-1");

    const markdownBefore = await page.locator('[data-comments-markdown="true"]').textContent();

    // Clicking bold text, heading, and table reveals ZERO editing syntax markers or focus ring
    await editor.locator("strong", { hasText: "editing mode" }).click();
    await page.keyboard.press("Shift");
    const chrome = await editor.evaluate((el) => ({
      markers: el.querySelectorAll(".mdw-marker").length,
      selectedCells: el.querySelectorAll(".selectedCell").length,
      selectedNodes: el.querySelectorAll(".ProseMirror-selectednode").length,
      boxShadow: getComputedStyle(el).boxShadow,
    }));
    expect(chrome).toEqual({
      markers: 0,
      selectedCells: 0,
      selectedNodes: 0,
      boxShadow: "none",
    });

    // Attempting to type inside read-only mode must not mutate Markdown
    await page.keyboard.type("SHOULD NOT APPEAR");
    expect(await page.locator('[data-comments-markdown="true"]').textContent()).toBe(markdownBefore);

    // Select text inside a table cell while read-only -> highlight via floating swatch!
    const cell = editor.locator("td", { hasText: "Internal dogfooding" });
    await selectTextInLocator(page, cell, "Internal dogfooding");

    const pinkSwatch = page.locator('.mdw-comment-popover button[data-mdw-comment-action="highlight-pink"]');
    await expect(pinkSwatch).toBeVisible();
    await pinkSwatch.click();

    await expect(editor.locator('.mdw-highlight[data-mdw-highlight-color="pink"]')).toContainText("Internal dogfooding");

    // Select text in a paragraph while read-only -> add a comment via floating pill + sidebar composer!
    const para = editor.locator("p", { hasText: "Canonical Markdown stays completely clean" });
    await selectTextInLocator(page, para, "structured annotation layer");

    const commentBtn = page.locator('.mdw-comment-popover button[data-mdw-comment-action="comment"]');
    await expect(commentBtn).toBeVisible();
    await commentBtn.click();

    await page.getByRole("textbox", { name: "New comment", exact: true }).fill("Comment added in read-only mode");
    await page.locator('.mdw-comment-card--draft button[type="submit"]').click();

    await expect(page.locator(".mdw-comment-card", { hasText: "Comment added in read-only mode" })).toBeVisible();
    // Document Markdown remained 100% immutable throughout
    expect(await page.locator('[data-comments-markdown="true"]').textContent()).toBe(markdownBefore);

    // Code block highlight renders inside active CodeMirror in read-only mode too
    await expect(editor.locator(".cm-content .mdw-highlight--code").first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("@required live Yjs collaborative comments sync between editing peer and read-only peer", async ({
    browser,
  }) => {
    const errors: string[] = [];
    const context = await browser.newContext();
    try {
      const room = `comments-sync-${Date.now().toString(36)}`;
      const pageEdit = await context.newPage();
      const pageReadOnly = await context.newPage();

      for (const p of [pageEdit, pageReadOnly]) {
        p.on("pageerror", (e) => errors.push(e.message));
        p.on("console", (m) => {
          if (m.type() === "error") errors.push(m.text());
        });
      }

      await pageEdit.goto(`/docs/collab?room=${room}&ws=off&user=Alice`);
      await expect(pageEdit.locator(".collab-editor-host .ProseMirror")).toContainText("Collaborative Markora Playground");

      await pageReadOnly.goto(`/docs/collab?room=${room}&ws=off&user=Bob&join=1&readonly=1`);
      await expect(pageReadOnly.locator(".collab-editor-host .ProseMirror")).toContainText("Collaborative Markora Playground");
      await expect(pageReadOnly.locator(".collab-editor-host .ProseMirror")).toHaveAttribute("contenteditable", "false");

      // Read-only peer Bob selects text and posts a comment
      const roPara = pageReadOnly.locator(".collab-editor-host .ProseMirror p", { hasText: "Yjs CRDT" });
      await selectTextInLocator(pageReadOnly, roPara, "live document");

      await pageReadOnly.locator('.mdw-comment-popover button[data-mdw-comment-action="comment"]').click();
      await pageReadOnly.getByRole("textbox", { name: "New comment", exact: true }).fill("Synced from read-only Bob");
      await pageReadOnly.locator('.mdw-comment-card--draft button[type="submit"]').click();

      // Editing peer Alice immediately sees Bob's highlight AND comment card live!
      await expect(
        pageEdit.locator(".collab-comments-sidebar .mdw-comment-card", { hasText: "Synced from read-only Bob" }),
      ).toBeVisible({ timeout: 5_000 });
      await expect(pageEdit.locator(".collab-editor-host .mdw-highlight")).toContainText("live document");

      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("@required dynamic Editing <-> Read-only toggle, dark/night themes, outside-click pill dismiss, and hidden collab sidebar open", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/docs/comments");
    const editor = page.locator(".comments-editor-host .ProseMirror");
    await expect(editor).toHaveAttribute("contenteditable", "true");

    // Dynamic toggle to Read-only mode without reload
    await page.locator('button[data-comments-mode="readonly"]').click();
    await expect(editor).toHaveAttribute("contenteditable", "false");
    await expect(editor).toHaveAttribute("aria-readonly", "true");

    // Select text -> floating pill appears -> clicking outside editor dismisses it
    const para = editor.locator("p", { hasText: "Canonical Markdown stays completely clean" });
    await selectTextInLocator(page, para, "portable text quotes");
    const popover = page.locator(".mdw-comment-popover");
    await expect(popover).toBeVisible();
    await page.locator(".comments-control-bar").click();
    await expect(popover).toHaveCount(0);

    // Switch to Night dark theme and verify zero errors & clean theme token rendering
    const themeSelect = page.getByLabel("Theme");
    await themeSelect.selectOption("night");
    await expect(page.locator("html")).toHaveAttribute("data-mdw-theme", "night");

    // Toggle back to Editing mode
    await page.locator('button[data-comments-mode="editing"]').click();
    await expect(editor).toHaveAttribute("contenteditable", "true");

    // On Collaborative tab with Comments sidebar collapsed, clicking "Comment" re-opens and focuses draft
    await page.goto(`/docs/collab?room=hidden-panel-${Date.now().toString(36)}&ws=off&user=Alice`);
    await expect(page.locator(".collab-editor-host .ProseMirror")).toContainText("Collaborative Markora Playground");
    await page.getByRole("button", { name: /^Comments/ }).click();
    await expect(page.locator(".collab-comments-sidebar")).toBeHidden();

    const collabPara = page.locator(".collab-editor-host .ProseMirror p", { hasText: "Yjs CRDT" });
    await selectTextInLocator(page, collabPara, "colored remote cursors");
    await page.locator('.mdw-comment-popover button[data-mdw-comment-action="comment"]').click();
    await expect(page.locator(".collab-comments-sidebar")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "New comment", exact: true })).toBeFocused();

    expect(errors).toEqual([]);
  });

  test("@required inline suggestions (Suggesting mode), @mentions autocomplete, rich comment bodies, and JSON re-anchor reload", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/docs/comments");
    const editor = page.locator(".comments-editor-host .ProseMirror");
    await expect(editor).toBeVisible();

    // 1. Pre-seeded @ada mention pill & rich comment formatting render cleanly
    await expect(editor.locator('.mdw-mention[data-mdw-mention-handle="ada"]')).toBeVisible();
    await expect(page.locator(".mdw-comment-msg__body strong", { hasText: "rich comments" })).toBeVisible();
    await expect(page.locator(".mdw-comment-msg__body code", { hasText: "editable: false" })).toBeVisible();
    await expect(page.locator('.mdw-comment-msg__body .mdw-mention[data-mdw-mention-handle="grace"]')).toBeVisible();

    // 2. Pre-seeded tracked suggestion renders semantic <del>/<ins> while canonical Markdown stays clean
    await expect(editor.locator('del.mdw-suggestion--delete[data-mdw-suggestion-id="demo-suggestion-1"]')).toContainText("self-hosted relay");
    await expect(editor.locator('ins.mdw-suggestion--insert[data-mdw-suggestion-id="demo-suggestion-1"]')).toContainText("self-hosted Yjs relay");
    const canonicalBefore = await page.locator('[data-comments-markdown="true"]').textContent();
    expect(canonicalBefore).toContain("self-hosted relay");
    expect(canonicalBefore).not.toContain("self-hosted Yjs relay");

    // Switch to Suggesting mode -> Suggestions tab shows pending card -> Accept updates canonical Markdown!
    await page.locator('button[data-comments-mode="suggesting"]').click();
    await expect(page.locator('.mdw-suggestion-card[data-suggestion-id="demo-suggestion-1"]')).toBeVisible();
    await page.locator('.mdw-suggestion-card[data-suggestion-id="demo-suggestion-1"] button[data-mdw-suggestion-action="accept"]').click();
    await expect(page.locator(".mdw-suggestion-card")).toHaveCount(0);
    await expect(page.locator('[data-comments-markdown="true"]')).toContainText("self-hosted Yjs relay");

    // 3. Type a brand-new tracked insertion in Suggesting mode -> canonical Markdown stays untouched until Accepted!
    const lastPara = editor.locator("p", { hasText: "Canonical Markdown stays completely clean" });
    await lastPara.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Verified!");
    await expect(editor.locator("ins.mdw-suggestion--insert")).toContainText("Verified!");
    expect(await page.locator('[data-comments-markdown="true"]').textContent()).not.toContain("Verified!");

    // Check Accepted preview tab shows "Verified!"
    await page.locator('button[data-output-tab="accepted"]').click();
    await expect(page.locator('[data-comments-accepted-markdown="true"]')).toContainText("Verified!");

    // Reject the new suggestion via sidebar -> disappears cleanly
    await page.locator('.mdw-suggestion-card button[data-mdw-suggestion-action="reject"]').first().click();
    await expect(page.locator(".mdw-suggestion-card")).toHaveCount(0);

    // 4. Switch back to Editing mode and use @mention autocomplete in the editor
    await page.locator('button[data-comments-mode="editing"]').click();
    await lastPara.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" @gr");
    await expect(page.locator(".mdw-mention-menu__item")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(editor.locator('.mdw-mention[data-mdw-mention-handle="grace"]')).toBeVisible();

    // 5. Add a rich comment using @mention autocomplete in the sidebar composer
    await page.locator('button[data-sidebar-tab="comments"]').click();
    await selectTextInLocator(page, lastPara, "structured annotation layer");
    await page.locator('.mdw-comment-popover button[data-mdw-comment-action="comment"]').click();
    const composer = page.locator(".mdw-comment-card--draft");
    await composer.getByRole("button", { name: "Markdown source" }).click();
    const draft = composer.locator("textarea");
    await draft.fill("Looks **great** `v2` @lin");
    await expect(page.locator(".mdw-mention-menu__item")).toHaveCount(1);
    await draft.press("Enter");
    await expect(draft).toHaveValue("Looks **great** `v2` @linus ");
    await page.locator('.mdw-comment-card--draft button[type="submit"]').click();

    const activeCard = page.locator('.mdw-comment-card[data-active="true"]');
    await expect(activeCard.locator(".mdw-comment-msg__body strong", { hasText: "great" })).toBeVisible();
    await expect(activeCard.locator(".mdw-comment-msg__body code", { hasText: "v2" })).toBeVisible();
    await expect(activeCard.locator('.mdw-comment-msg__body .mdw-mention[data-mdw-mention-handle="linus"]')).toBeVisible();

    // 6. Portable Comments JSON tab + Simulate reload & re-anchor preserves all highlights cleanly
    await page.locator('button[data-output-tab="json"]').click();
    await expect(page.locator('[data-comments-json="true"]')).toContainText("structured annotation layer");
    await page.locator('button[data-comments-reanchor="true"]').click();
    await expect(page.locator(".comments-status-toast")).toContainText("re-anchored 4/4 highlight threads");

    expect(errors).toEqual([]);
  });

  test("@required Chinese IME composition in Suggesting mode preserves overwritten text as <del>/<ins> without disturbing composing DOM", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/docs/comments");
    const editor = page.locator(".comments-editor-host .ProseMirror");
    await expect(editor).toBeVisible();

    // Switch to Suggesting mode and accept the pre-seeded suggestion so we start from 0 pending suggestions
    await page.locator('button[data-comments-mode="suggesting"]').click();
    await page.locator('.mdw-suggestion-card[data-suggestion-id="demo-suggestion-1"] button[data-mdw-suggestion-action="accept"]').click();
    await expect(page.locator(".mdw-suggestion-card")).toHaveCount(0);

    await expect(page.locator('[data-comments-markdown="true"]')).toContainText("self-hosted Yjs relay");
    const baselineCanonical = (await page.locator('[data-comments-markdown="true"]').textContent()) ?? "";
    const cdp = await page.context().newCDPSession(page);

    // 1. Caret Chinese Pinyin insertion at end of final paragraph: "ni" -> "nihao" -> commit "你好"
    const lastPara = editor.locator("p", { hasText: "Canonical Markdown stays completely clean" });
    await lastPara.click();
    await page.keyboard.press("End");

    await cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    await cdp.send("Input.imeSetComposition", { text: "nihao", selectionStart: 5, selectionEnd: 5 });
    // Mid-composition: zero premature <ins> marks before compositionend!
    await expect(editor.locator("ins.mdw-suggestion--insert")).toHaveCount(0);

    await cdp.send("Input.insertText", { text: "你好" });
    await expect(editor.locator("ins.mdw-suggestion--insert")).toContainText("你好");
    expect(await page.locator('[data-comments-markdown="true"]').textContent()).toBe(baselineCanonical);

    await page.locator('button[data-output-tab="accepted"]').click();
    await expect(page.locator('[data-comments-accepted-markdown="true"]')).toContainText("你好");
    await page.locator('button[data-output-tab="markdown"]').click();

    // Reject caret insertion so next assertion is isolated
    await page.locator('.mdw-suggestion-card button[data-mdw-suggestion-action="reject"]').first().click();
    await expect(page.locator(".mdw-suggestion-card")).toHaveCount(0);

    // 2. Select existing text "completely clean" and type Chinese Pinyin directly over the selection!
    //    Before the fix, this silently erased "completely clean" from canonical Markdown!
    await selectTextInLocator(page, lastPara, "completely clean");
    await cdp.send("Input.imeSetComposition", { text: "ce", selectionStart: 2, selectionEnd: 2 });
    await cdp.send("Input.imeSetComposition", { text: "ceshi", selectionStart: 5, selectionEnd: 5 });
    // Mid-composition: DOM stays undisturbed (no <ins>/<del> wrap yet)
    await expect(editor.locator("ins.mdw-suggestion--insert")).toHaveCount(0);
    await expect(editor.locator("del.mdw-suggestion--delete")).toHaveCount(0);

    await cdp.send("Input.insertText", { text: "完全干净" });

    // Post-compositionend: unified replacement <del>completely clean</del><ins>完全干净</ins>!
    await expect(editor.locator("del.mdw-suggestion--delete")).toContainText("completely clean");
    await expect(editor.locator("ins.mdw-suggestion--insert")).toContainText("完全干净");
    await expect(page.locator(".mdw-suggestion-card")).toHaveCount(1);

    // Canonical Markdown STILL contains "completely clean" (NOT erased!) and does NOT contain "完全干净"
    const canonicalAfterReplace = (await page.locator('[data-comments-markdown="true"]').textContent()) ?? "";
    expect(canonicalAfterReplace).toBe(baselineCanonical);
    expect(canonicalAfterReplace).toContain("completely clean");
    expect(canonicalAfterReplace).not.toContain("完全干净");

    // Accepted preview shows "完全干净" in place of "completely clean"
    await page.locator('button[data-output-tab="accepted"]').click();
    const acceptedText = (await page.locator('[data-comments-accepted-markdown="true"]').textContent()) ?? "";
    expect(acceptedText).toContain("完全干净");
    expect(acceptedText).not.toContain("completely clean");

    // Reject restores "completely clean" with 0 suggestions
    await page.locator('.mdw-suggestion-card button[data-mdw-suggestion-action="reject"]').first().click();
    await expect(page.locator(".mdw-suggestion-card")).toHaveCount(0);
    await page.locator('button[data-output-tab="markdown"]').click();
    expect(await page.locator('[data-comments-markdown="true"]').textContent()).toBe(baselineCanonical);

    // 3. Esc-cancel Chinese IME over a selection restores "completely clean" untouched
    await selectTextInLocator(page, lastPara, "completely clean");
    await cdp.send("Input.imeSetComposition", { text: "quxiao", selectionStart: 6, selectionEnd: 6 });
    await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
    await page.waitForTimeout(100);
    await expect(page.locator(".mdw-suggestion-card")).toHaveCount(0);
    expect(await page.locator('[data-comments-markdown="true"]').textContent()).toBe(baselineCanonical);

    expect(errors).toEqual([]);
  });

  test("@required floating highlight pill appears consistently when activating highlights in both editing and read-only modes", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/docs/comments");
    const editor = page.locator(".comments-editor-host .ProseMirror");
    await expect(editor).toBeVisible();

    // 1. Clicking an existing highlight opens the floating pill with its current color ringed + Reply + Delete
    const overlap = editor.locator('.mdw-highlight[data-mdw-highlight-count="2"]').first();
    await overlap.click();
    const popover = page.locator('.mdw-comment-popover[data-target-kind="thread"]');
    await expect(popover).toBeVisible();
    const firstThreadId = await popover.getAttribute("data-mdw-thread-id");
    expect(firstThreadId).toBeTruthy();
    await expect(popover.locator('button[data-mdw-comment-action="reply"]')).toBeVisible();

    // Clicking the overlapping highlight again cycles the active thread & updates the floating pill
    await overlap.click();
    const secondThreadId = await popover.getAttribute("data-mdw-thread-id");
    expect(secondThreadId).toBeTruthy();
    expect(secondThreadId).not.toBe(firstThreadId);

    // Recoloring directly from the floating pill updates both the highlight color and selected ring
    await popover.locator('button[data-mdw-comment-action="highlight-purple"]').click();
    await expect(popover.locator('button[data-mdw-comment-action="highlight-purple"]')).toHaveAttribute("data-selected", "true");
    await expect(editor.locator(`.mdw-highlight[data-mdw-highlight-ids~="${secondThreadId}"][data-mdw-highlight-color="purple"]`).first()).toBeVisible();

    // Replying directly from the floating pill opens the inline composer and appends to the sidebar card
    await popover.locator('button[data-mdw-comment-action="reply"]').click();
    const inlineTextarea = page.locator(".mdw-comment-composer__input");
    await expect(inlineTextarea).toBeVisible();
    await inlineTextarea.fill("Quick reply from active highlight pill");
    await page.locator('.mdw-comment-composer button[type="submit"]').click();
    await expect(page.locator(`.mdw-comment-card[data-thread-id="${secondThreadId}"]`)).toContainText(
      "Quick reply from active highlight pill",
    );

    // 2. Switch to Read-only mode: create a standalone pink highlight, click it -> pill appears -> recolor -> delete!
    await page.locator('button[data-comments-mode="readonly"]').click();
    await expect(editor).toHaveAttribute("contenteditable", "false");

    const cell = editor.locator("td", { hasText: "Internal dogfooding" });
    await selectTextInLocator(page, cell, "Internal dogfooding");
    await page.locator('.mdw-comment-popover button[data-mdw-comment-action="highlight-pink"]').click();
    const pinkHl = editor.locator('.mdw-highlight[data-mdw-highlight-color="pink"]', { hasText: "Internal dogfooding" });
    await expect(pinkHl).toBeVisible();

    // Click the newly created pink highlight in read-only mode -> floating pill opens with pink ringed & "Comment"
    await pinkHl.click();
    await expect(popover).toBeVisible();
    await expect(popover.locator('button[data-mdw-comment-action="comment"]')).toBeVisible();
    await expect(popover.locator('button[data-mdw-comment-action="highlight-pink"]')).toHaveAttribute("data-selected", "true");

    // Recolor to green, then remove highlight via the pill's delete button
    await popover.locator('button[data-mdw-comment-action="highlight-green"]').click();
    await expect(editor.locator('.mdw-highlight[data-mdw-highlight-color="green"]', { hasText: "Internal dogfooding" })).toBeVisible();
    await popover.locator('button[data-mdw-comment-action="delete"]').click();
    await expect(editor.locator('.mdw-highlight', { hasText: "Internal dogfooding" })).toHaveCount(0);
    await expect(page.locator(".mdw-comment-popover")).toHaveCount(0);

    // 3. Replying / canceling inside a CodeMirror highlight far down the page must NEVER jump window.scrollY
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('button[data-comments-mode="editing"]').click();
    await editor.locator("h1").click();
    const codeHl = editor.locator(".cm-content .mdw-highlight--code").first();
    await expect(codeHl).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 620));
    const scrollBeforeCodeReply = await page.evaluate(() => Math.round(window.scrollY));
    expect(scrollBeforeCodeReply).toBeGreaterThan(200);

    await codeHl.click();
    await expect(popover).toBeVisible();
    await popover.locator('button[data-mdw-comment-action="reply"]').click();
    const codeReplyInput = page.locator(".mdw-comment-composer__input");
    await expect(codeReplyInput).toBeVisible();
    await codeReplyInput.fill("Zero scroll jump reply");
    await page.locator('.mdw-comment-composer button[type="submit"]').click();
    await expect(page.locator(".mdw-comment-composer")).toHaveCount(0);
    const scrollAfterCodeReply = await page.evaluate(() => Math.round(window.scrollY));
    expect(Math.abs(scrollAfterCodeReply - scrollBeforeCodeReply)).toBeLessThanOrEqual(2);

    expect(errors).toEqual([]);
  });

  test("@required @mentions menu never jumps browser scroll and responds to ArrowDown/ArrowUp/Enter in both editor and comment composer", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/docs/comments");
    const editor = page.locator(".comments-editor-host .ProseMirror");
    await expect(editor).toBeVisible();

    // 1. Editor @mention near managed blocks (directly above Note callout & table):
    //    place caret at end of first paragraph, scroll partway down, and type " @".
    const firstPara = editor.locator("p", { hasText: "Type @ anywhere to mention" });
    await firstPara.click();
    await page.keyboard.press("End");
    await page.evaluate(() => window.scrollTo(0, 180));
    const scrollBeforeEditorMention = await page.evaluate(() => window.scrollY);
    expect(scrollBeforeEditorMention).toBeGreaterThan(0);

    await page.keyboard.type(" @");
    const menu = page.locator(".mdw-mention-menu");
    await expect(menu).toBeVisible();
    const menuPosition = await menu.evaluate((el) => getComputedStyle(el).position);
    expect(menuPosition).toBe("fixed");

    // Browser viewport scroll must NOT jump when the dropdown opens
    const scrollAfterOpen = await page.evaluate(() => window.scrollY);
    expect(Math.abs(scrollAfterOpen - scrollBeforeEditorMention)).toBeLessThanOrEqual(2);

    const options = menu.locator(".mdw-mention-menu__item");
    await expect(options.nth(2)).toBeVisible();
    await expect(options.nth(0)).toHaveAttribute("data-active", "true");

    // Hovering stationary pointer over option 0 must not fight ArrowDown/ArrowUp
    const opt0Box = await options.nth(0).boundingBox();
    expect(opt0Box).not.toBeNull();
    await page.mouse.move(opt0Box!.x + 12, opt0Box!.y + 12);

    await page.keyboard.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("data-active", "true");
    await expect(options.nth(0)).not.toHaveAttribute("data-active", "true");

    await page.keyboard.press("ArrowDown");
    await expect(options.nth(2)).toHaveAttribute("data-active", "true");

    await page.keyboard.press("ArrowUp");
    await expect(options.nth(1)).toHaveAttribute("data-active", "true");

    const scrollAfterArrows = await page.evaluate(() => window.scrollY);
    expect(Math.abs(scrollAfterArrows - scrollBeforeEditorMention)).toBeLessThanOrEqual(2);

    // Confirm second item with Enter
    const secondHandle = await options.nth(1).locator(".mdw-mention-menu__handle").textContent();
    expect(secondHandle).toBeTruthy();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(firstPara).toContainText(secondHandle!.trim());

    // 2. Markdown composer @mention: zero scroll jump + ArrowDown/Enter selection
    const lastPara = editor.locator("p", { hasText: "Canonical Markdown stays completely clean" });
    await selectTextInLocator(page, lastPara, "portable text quotes");
    await page.locator('.mdw-comment-popover button[data-mdw-comment-action="comment"]').click();
    const draft = page.getByRole("textbox", { name: "New comment", exact: true });
    await expect(draft).toBeVisible();
    const scrollBeforeDraftMention = await page.evaluate(() => window.scrollY);

    await draft.type("cc @");
    await expect(menu).toBeVisible();
    const scrollAfterDraftOpen = await page.evaluate(() => window.scrollY);
    expect(Math.abs(scrollAfterDraftOpen - scrollBeforeDraftMention)).toBeLessThanOrEqual(2);

    await expect(menu.locator(".mdw-mention-menu__item").nth(1)).toBeVisible();
    await draft.press("ArrowDown");
    await expect(menu.locator(".mdw-mention-menu__item").nth(1)).toHaveAttribute("data-active", "true");
    const draftSecondHandle = await menu.locator(".mdw-mention-menu__item").nth(1).locator(".mdw-mention-menu__handle").textContent();
    await draft.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(draft).toHaveText(`cc ${draftSecondHandle!.trim()}`);
    const scrollAfterDraftSelect = await page.evaluate(() => window.scrollY);
    expect(Math.abs(scrollAfterDraftSelect - scrollBeforeDraftMention)).toBeLessThanOrEqual(2);

    expect(errors).toEqual([]);
  });
});
