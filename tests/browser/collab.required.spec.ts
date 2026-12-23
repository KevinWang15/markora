import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { pickCollabColor } from "../../packages/core/src/collab";
import { createCollabServer } from "../../packages/collab-server/src/server.mjs";

function uniqueRoom(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

async function openPeerTab(
  context: BrowserContext,
  options: Readonly<{
    room: string;
    user?: string;
    color?: string;
    join?: boolean;
    readonly?: boolean;
    ws?: string;
    labelBehavior?: "auto" | "always" | "hover";
    fadeMs?: number;
  }>,
  errors: string[],
): Promise<Page> {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`[${options.user ?? "peer"} pageerror] ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`[${options.user ?? "peer"} console.error] ${message.text()}`);
    }
  });

  const params = new URLSearchParams({ room: options.room, ws: options.ws ?? "off" });
  if (options.user) params.set("user", options.user);
  if (options.color) params.set("color", options.color);
  if (options.join) params.set("join", "1");
  if (options.readonly) params.set("readonly", "1");
  if (options.labelBehavior) params.set("labelBehavior", options.labelBehavior);
  if (options.fadeMs !== undefined) params.set("fadeMs", String(options.fadeMs));

  await page.goto(`/docs/collab?${params.toString()}`);
  await page.locator(".collab-editor-host .ProseMirror").waitFor({ state: "visible" });
  return page;
}

test.describe("collaborative editing end-to-end", () => {
  test("@required switches to Collaborative tab from playground, assigns a random editable name, and hashes color from name", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
    });
    // Keep the test isolated from the live public relay backend.
    await page.routeWebSocket(/markora-demo-backend\.zoco\.cc/, (ws) => {
      ws.onMessage(() => {});
    });

    await page.goto("/");
    const collabLink = page.getByRole("navigation", { name: "Playground mode" }).getByRole("link", { name: "Collaborative" });
    await expect(collabLink).toBeVisible();
    await collabLink.click();

    await expect(page).toHaveURL(/\/docs\/collab/);
    const nameInput = page.getByLabel("Your display name");
    await expect(nameInput).toBeVisible();

    // Auto-generated random two-word display name with matching hashed color.
    const initialName = await nameInput.inputValue();
    expect(initialName.trim().length).toBeGreaterThan(2);
    const selfPill = page.locator('[data-collab-self-pill="true"]');
    await expect(selfPill).toHaveAttribute("data-collab-color", pickCollabColor(initialName));

    // Editing the display name dynamically updates the color to hash(newName).
    await nameInput.fill("Ada Lovelace");
    await expect(selfPill).toContainText("Ada Lovelace (You)");
    await expect(selfPill).toHaveAttribute("data-collab-color", pickCollabColor("Ada Lovelace"));

    // Switching back to Solo editor works cleanly.
    await page.getByRole("navigation", { name: "Playground mode" }).getByRole("link", { name: "Solo editor" }).click();
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.locator("#editor .ProseMirror")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("@required syncs edits, editable name/color hash, per-user undo, and disconnect cleanup across isolated browser contexts via real WebSocket backend", async ({
    browser,
  }) => {
    const server = createCollabServer({
      host: "127.0.0.1",
      port: 0,
      allowedOrigins: ["*"],
      heartbeatMs: 0,
    });
    const { port } = await server.start();
    const wsBase = `ws://127.0.0.1:${port}`;
    const room = uniqueRoom("ws-e2e");
    const errors: string[] = [];

    // Two separate BrowserContexts guarantee BroadcastChannel is isolated;
    // ALL document & awareness sync must travel over the real WebSocket server!
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();

    try {
      const pageA = await openPeerTab(
        ctxA,
        { room, ws: wsBase, labelBehavior: "always" },
        errors,
      );
      await expect(pageA.locator('[data-collab-status="connected"]')).toBeVisible();
      await expect(pageA.locator(".collab-editor-host .ProseMirror h1")).toContainText("Collaborative Markora");

      const pageB = await openPeerTab(
        ctxB,
        { room, ws: wsBase, labelBehavior: "always" },
        errors,
      );
      await expect(pageB.locator('[data-collab-status="connected"]')).toBeVisible();
      await expect(pageB.locator(".collab-editor-host .ProseMirror h1")).toContainText("Collaborative Markora");

      // Rename Peer B to a name that hashes to a known color and verify live update on Peer A.
      const nameInputB = pageB.getByLabel("Your display name");
      await nameInputB.fill("Grace Hopper");
      const expectedColorB = pickCollabColor("Grace Hopper");
      await expect(pageA.locator('[data-collab-peer-pill="Grace Hopper"]')).toHaveAttribute(
        "data-collab-color",
        expectedColorB,
      );

      // Peer B clicks heading and types -> Peer A sees colored cursor & synced text over WS.
      await pageB.locator(".collab-editor-host .ProseMirror h1").click();
      await pageB.keyboard.press("End");
      await pageB.keyboard.type(" [WS-B]");
      await expect(pageA.locator(".collab-editor-host .ProseMirror h1")).toContainText("[WS-B]");
      await expect(pageA.locator(".collab-editor-host .mdw-collab-cursor", { hasText: "Grace Hopper" }))
        .toBeVisible();

      // Peer A edits intro paragraph, then Peer A clicks Undo -> Peer B's heading edit stays intact!
      await pageA.locator(".collab-editor-host .ProseMirror > p").first().click({ position: { x: 4, y: 8 } });
      await pageA.keyboard.press("Home");
      await pageA.keyboard.type("Lead: ");
      await expect(pageB.locator(".collab-editor-host .ProseMirror > p").first()).toContainText("Lead:");

      await pageA.getByRole("button", { name: "Undo" }).click();
      await expect(pageB.locator(".collab-editor-host .ProseMirror > p").first()).not.toContainText("Lead:");
      await expect(pageB.locator(".collab-editor-host .ProseMirror h1")).toContainText("[WS-B]");

      // Slash command sync over WebSocket!
      await pageA.locator(".collab-editor-host .ProseMirror > p").first().click({ position: { x: 4, y: 8 } });
      await pageA.keyboard.press("Home");
      await pageA.keyboard.press("Enter");
      await pageA.keyboard.press("ArrowUp");
      await pageA.keyboard.type("/divider");
      await expect(pageA.locator(".mdw-slash-menu")).toBeVisible();
      await pageA.keyboard.press("Enter");
      await expect(pageB.locator(".collab-editor-host .ProseMirror hr")).toHaveCount(1);

      // Closing Peer B's context immediately cleans up Peer B's cursor & presence on Peer A!
      await ctxB.close();
      await expect(pageA.locator('[data-collab-peer-pill="Grace Hopper"]')).toHaveCount(0);
      await expect(pageA.locator(".collab-editor-host .mdw-collab-cursor")).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally {
      await ctxA.close().catch(() => {});
      await ctxB.close().catch(() => {});
      await server.close();
    }
  });

  test("@required shows distinct per-user colored cursors with contrasting white/black name badges above cursors across 3 live tabs", async ({
    context,
  }) => {
    const errors: string[] = [];
    const room = uniqueRoom("three-peers");

    const alicePage = await openPeerTab(
      context,
      { room, user: "Alice", color: "#2563eb", labelBehavior: "always" },
      errors,
    );
    const bobPage = await openPeerTab(
      context,
      { room, user: "Bob", color: "#db2777", join: true, labelBehavior: "always" },
      errors,
    );
    const charliePage = await openPeerTab(
      context,
      { room, user: "Charlie", color: "#facc15", join: true, labelBehavior: "always" },
      errors,
    );

    try {
      await expect(bobPage.locator(".collab-editor-host .ProseMirror h1")).toContainText("Collaborative Markora");
      await expect(charliePage.locator(".collab-editor-host .ProseMirror h1")).toContainText("Collaborative Markora");
      await expect(alicePage.locator('[data-collab-peer-pill="Bob"]')).toBeVisible();
      await expect(alicePage.locator('[data-collab-peer-pill="Charlie"]')).toBeVisible();

      await bobPage.locator(".collab-editor-host .ProseMirror h1").click();
      await bobPage.keyboard.press("End");
      await charliePage.locator(".collab-editor-host .ProseMirror > p").first().click();
      await charliePage.keyboard.press("End");

      const aliceRemoteCursors = alicePage.locator(".collab-editor-host .mdw-collab-cursor");
      await expect(aliceRemoteCursors).toHaveCount(2);

      const cursorMetrics = await aliceRemoteCursors.evaluateAll((elements) => elements.map((el) => {
        const label = el.querySelector<HTMLElement>(".mdw-collab-cursor-label");
        const cap = el.querySelector<HTMLElement>(".mdw-collab-cursor-cap");
        const caretRect = el.getBoundingClientRect();
        const labelRect = label?.getBoundingClientRect() ?? null;
        const caretStyle = getComputedStyle(el);
        const labelStyle = label ? getComputedStyle(label) : null;
        return {
          name: label?.textContent ?? "",
          caretBorderColor: caretStyle.borderLeftColor,
          labelBg: labelStyle?.backgroundColor ?? "",
          labelColor: labelStyle?.color ?? "",
          hasCap: Boolean(cap),
          labelOpacity: labelStyle ? Number.parseFloat(labelStyle.opacity) : 0,
          labelAboveCaret: Boolean(labelRect && labelRect.bottom <= caretRect.top + 4),
        };
      }));

      const bobCursor = cursorMetrics.find((c) => c.name === "Bob");
      const charlieCursor = cursorMetrics.find((c) => c.name === "Charlie");
      expect(bobCursor).toBeDefined();
      expect(charlieCursor).toBeDefined();

      // Distinct colors per user (magenta vs yellow), matching caret + badge background.
      expect(bobCursor!.caretBorderColor).toBe("rgb(219, 39, 119)");
      expect(bobCursor!.labelBg).toBe("rgb(219, 39, 119)");
      expect(charlieCursor!.caretBorderColor).toBe("rgb(250, 204, 21)");
      expect(charlieCursor!.labelBg).toBe("rgb(250, 204, 21)");

      // Automatic WCAG contrast text: white on magenta, black on bright yellow.
      expect(bobCursor!.labelColor).toBe("rgb(255, 255, 255)");
      expect(charlieCursor!.labelColor).toBe("rgb(0, 0, 0)");

      // Both labels sit above their cursors and are visible.
      expect(bobCursor!.labelAboveCaret).toBe(true);
      expect(charlieCursor!.labelAboveCaret).toBe(true);
      expect(bobCursor!.hasCap).toBe(true);
      expect(charlieCursor!.hasCap).toBe(true);
      expect(bobCursor!.labelOpacity).toBe(1);
      expect(charlieCursor!.labelOpacity).toBe(1);

      // Simultaneous edits converge across all 3 tabs.
      await bobPage.keyboard.type(" [Bob]");
      await charliePage.keyboard.type(" [Charlie]");
      for (const peerPage of [alicePage, bobPage, charliePage]) {
        await expect(peerPage.locator(".collab-editor-host .ProseMirror h1")).toContainText("[Bob]");
        await expect(peerPage.locator(".collab-editor-host .ProseMirror > p").first()).toContainText("[Charlie]");
      }

      // Closing Charlie's tab removes Charlie's cursor & presence pill cleanly.
      await charliePage.close();
      await expect(aliceRemoteCursors).toHaveCount(1);
      await expect(alicePage.locator('[data-collab-peer-pill="Charlie"]')).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally {
      await alicePage.close().catch(() => {});
      await bobPage.close().catch(() => {});
      await charliePage.close().catch(() => {});
    }
  });

  test("@required shows cursor name pill on activity, fades out after idle timeout, re-shows on hover, and wakes on movement", async ({
    context,
  }) => {
    const errors: string[] = [];
    const room = uniqueRoom("label-autofade");

    const alicePage = await openPeerTab(
      context,
      { room, user: "Alice", color: "#2563eb", labelBehavior: "auto", fadeMs: 800 },
      errors,
    );
    const bobPage = await openPeerTab(
      context,
      { room, user: "Bob", color: "#db2777", join: true },
      errors,
    );
    const charliePage = await openPeerTab(
      context,
      { room, user: "Charlie", color: "#facc15", join: true },
      errors,
    );

    try {
      await expect(bobPage.locator(".collab-editor-host .ProseMirror h1")).toContainText("Collaborative Markora");
      await expect(charliePage.locator(".collab-editor-host .ProseMirror h1")).toContainText("Collaborative Markora");

      await bobPage.locator(".collab-editor-host .ProseMirror h1").click();
      await bobPage.keyboard.press("End");
      await charliePage.locator(".collab-editor-host .ProseMirror > p").first().click();
      await charliePage.keyboard.press("End");

      const bobCursorOnAlice = alicePage.locator(".mdw-collab-cursor", { hasText: "Bob" });
      const charlieCursorOnAlice = alicePage.locator(".mdw-collab-cursor", { hasText: "Charlie" });

      await expect(bobCursorOnAlice).toHaveAttribute("data-collab-label-visible", "true");
      await expect(charlieCursorOnAlice).toHaveAttribute("data-collab-label-visible", "true");

      // Idle auto-fade hides both labels while keeping colored carets + caps visible.
      await expect(bobCursorOnAlice).toHaveAttribute("data-collab-label-visible", "false", { timeout: 3500 });
      await expect(charlieCursorOnAlice).toHaveAttribute("data-collab-label-visible", "false", { timeout: 3500 });
      await expect.poll(async () => bobCursorOnAlice.locator(".mdw-collab-cursor-label").evaluate(
        (el) => Number.parseFloat(getComputedStyle(el).opacity),
      )).toBe(0);

      // Hovering Charlie's colored cursor cap reveals Charlie's label immediately.
      await charlieCursorOnAlice.locator(".mdw-collab-cursor-cap").hover();
      await expect.poll(async () => charlieCursorOnAlice.locator(".mdw-collab-cursor-label").evaluate(
        (el) => Number.parseFloat(getComputedStyle(el).opacity),
      )).toBe(1);
      await alicePage.mouse.move(4, 4);
      await expect.poll(async () => charlieCursorOnAlice.locator(".mdw-collab-cursor-label").evaluate(
        (el) => Number.parseFloat(getComputedStyle(el).opacity),
      )).toBe(0);

      // Moving Bob's cursor wakes Bob's label WITHOUT waking idle Charlie.
      await bobPage.keyboard.press("ArrowLeft");
      await expect(bobCursorOnAlice).toHaveAttribute("data-collab-label-visible", "true");
      await expect(charlieCursorOnAlice).toHaveAttribute("data-collab-label-visible", "false");
      expect(errors).toEqual([]);
    } finally {
      await alicePage.close().catch(() => {});
      await bobPage.close().catch(() => {});
      await charliePage.close().catch(() => {});
    }
  });

  test("@required syncs remote colored cursors and edits inside embedded CodeMirror code blocks", async ({
    context,
  }) => {
    const errors: string[] = [];
    const room = uniqueRoom("codemirror-collab");

    const alicePage = await openPeerTab(
      context,
      { room, user: "Alice", color: "#2563eb", labelBehavior: "auto", fadeMs: 800 },
      errors,
    );
    const charliePage = await openPeerTab(
      context,
      { room, user: "Charlie", color: "#facc15", join: true },
      errors,
    );

    try {
      await expect(charliePage.locator(".collab-editor-host .mdw-code-block")).toBeVisible();

      await alicePage.locator(".collab-editor-host .mdw-code-block").click();
      await expect(alicePage.locator(".collab-editor-host .cm-content")).toBeVisible();

      await charliePage.locator(".collab-editor-host .mdw-code-block").click();
      await expect(charliePage.locator(".collab-editor-host .cm-content")).toBeVisible();
      await charliePage.locator(".collab-editor-host .cm-line").last().click();

      const cmCursorOnAlice = alicePage.locator(".collab-editor-host .mdw-collab-cm-cursor");
      await expect(cmCursorOnAlice).toHaveCount(1);
      await expect(cmCursorOnAlice).toHaveAttribute("data-collab-label-visible", "true");

      const cmCursorInfo = await cmCursorOnAlice.evaluate((el) => {
        const label = el.querySelector<HTMLElement>(".mdw-collab-cm-cursor-label");
        return {
          name: label?.textContent ?? "",
          bg: label ? getComputedStyle(label).backgroundColor : "",
          color: label ? getComputedStyle(label).color : "",
          border: getComputedStyle(el).borderLeftColor,
        };
      });
      expect(cmCursorInfo).toEqual({
        name: "Charlie",
        bg: "rgb(250, 204, 21)",
        color: "rgb(0, 0, 0)",
        border: "rgb(250, 204, 21)",
      });

      await charliePage.keyboard.press("End");
      await charliePage.keyboard.press("Enter");
      await charliePage.keyboard.type("// synced from Charlie");
      await expect(alicePage.locator(".collab-editor-host .cm-content")).toContainText("// synced from Charlie");

      await expect(cmCursorOnAlice).toHaveAttribute("data-collab-label-visible", "false", { timeout: 3500 });
      expect(errors).toEqual([]);
    } finally {
      await alicePage.close().catch(() => {});
      await charliePage.close().catch(() => {});
    }
  });

  test("@required navigates slash menu with ArrowDown/ArrowUp and executes with Enter near managed blocks", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    await page.goto("/demo");
    const editor = page.locator("#editor .ProseMirror");
    await expect(editor).toBeVisible();

    // 1) Directly ABOVE a code block: ArrowDown + ArrowUp + Enter selects Divider without jumping into the code block.
    await editor.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("```ts");
    await page.keyboard.press("Enter");
    await page.keyboard.type("const x = 1;");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");

    const menu = page.locator(".mdw-slash-menu");
    await expect(menu).toBeVisible();
    await expect(page.locator('.mdw-slash-item[data-active="true"]')).toHaveAttribute("data-slash-id", "ordered-list");

    await page.keyboard.press("ArrowDown"); // bullet-list
    await expect(menu).toBeVisible();
    await expect(page.locator('.mdw-slash-item[data-active="true"]')).toHaveAttribute("data-slash-id", "bullet-list");

    await page.keyboard.press("ArrowDown"); // code-block
    await page.keyboard.press("ArrowDown"); // quote
    await page.keyboard.press("ArrowDown"); // divider
    await page.keyboard.press("ArrowDown"); // link
    await page.keyboard.press("ArrowUp");   // back to divider
    await expect(page.locator('.mdw-slash-item[data-active="true"]')).toHaveAttribute("data-slash-id", "divider");

    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(editor.locator("hr")).toHaveCount(1);

    // 2) Directly BELOW a horizontal rule: ArrowUp wraps cleanly inside the menu instead of jumping onto the HR.
    await editor.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("---");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    await expect(menu).toBeVisible();
    await page.keyboard.press("ArrowUp");
    await expect(menu).toBeVisible();
    const wrappedId = await page.locator('.mdw-slash-item[data-active="true"]').getAttribute("data-slash-id");
    expect(wrappedId).toBe("callout-caution");
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(editor.locator('.mdw-alert[data-mdw-alert-kind="caution"]')).toHaveCount(1);

    // 3) Inside a callout: ArrowDown + Enter inserts a bullet list cleanly without exiting the callout.
    await page.keyboard.type("/");
    await expect(menu).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(menu).toBeVisible();
    await expect(page.locator('.mdw-slash-item[data-active="true"]')).toHaveAttribute("data-slash-id", "bullet-list");
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await page.keyboard.type("Keyboard slash item");
    await expect(editor.locator('.mdw-alert[data-mdw-alert-kind="caution"] ul li')).toContainText("Keyboard slash item");

    expect(errors).toEqual([]);
  });
});
