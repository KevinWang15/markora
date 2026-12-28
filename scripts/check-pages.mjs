import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { publicRouteMetadata } from "../packages/demo/src/lib/siteRoutes.ts";

const base = process.argv[2] ?? "/markora/";
assert(base.startsWith("/") && base.endsWith("/"), "Pass the site's absolute base path with a trailing slash.");
const root = fileURLToPath(new URL("../packages/demo/dist/", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
// Deliberately no SPA fallback: this exercises the same directory entries Pages serves.
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (!pathname.startsWith(base)) throw new Error("Outside site");
    let file = resolve(root, pathname.slice(base.length));
    if (file !== resolve(root) && !file.startsWith(resolve(root) + sep)) throw new Error("Outside site");
    if ((await stat(file)).isDirectory()) {
      if (!pathname.endsWith("/")) { response.writeHead(301, { Location: pathname + "/" }); response.end(); return; }
      file = resolve(file, "index.html");
    }
    const content = await readFile(file);
    response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
    response.end(content);
  } catch { response.writeHead(404); response.end("Not found"); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto(origin + base);
  const editor = page.locator("#editor .ProseMirror");
  await expect(editor).toBeVisible();
  await expect(editor.locator(".mdw-math math")).toHaveCount(2);
  await editor.locator("p").first().click();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.insertText", { text: "Pages CDP edit " });
  await expect(editor).toContainText("Pages CDP edit");
  await page.keyboard.press("Shift+F10");
  const contextMenu = page.getByRole("menu", { name: "Editor context menu", exact: true });
  await expect(contextMenu).toBeVisible();
  await contextMenu.getByRole("menuitem", { name: "Select all", exact: true }).click();
  await expect(contextMenu).toHaveCount(0);
  await expect(editor).toBeFocused();
  assert(await editor.evaluate(element => {
    const selection = window.getSelection();
    return selection?.rangeCount === 1 && selection.getRangeAt(0).startContainer === element
      && selection.getRangeAt(0).startOffset === 0
      && selection.getRangeAt(0).endContainer === element
      && selection.getRangeAt(0).endOffset === element.childNodes.length;
  }), "Select all must span the complete editor document, including atomic nodes.");
  await editor.locator("p").first().click();
  await page.getByRole("button", { name: /^Insert math/ }).click();
  const mathInput = editor.getByRole("textbox", { name: "LaTeX source", exact: true });
  await expect(mathInput).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await cdp.send("Input.insertText", { text: String.raw`\sqrt{x}` });
  await expect(editor.locator(".mdw-tex-command")).toHaveText("\\sqrt");
  await page.keyboard.press("Escape");
  await expect(mathInput).toHaveCount(0);
  const insertedMath = editor.locator(".mdw-math").filter({ has: page.locator("math msqrt") });
  await expect(insertedMath).toHaveCount(1);
  await insertedMath.click();
  await expect(mathInput).toBeFocused();
  await expect(mathInput).toHaveValue(String.raw`\sqrt{x}`);
  await mathInput.selectText();
  await cdp.send("Input.insertText", { text: String.raw`\sqrt{y}` });
  // Real focus transfer exercises the blur-to-preview path used on the deployed site.
  await page.getByRole("combobox", { name: "Theme", exact: true }).focus();
  await expect(mathInput).toHaveCount(0);
  await expect(insertedMath.locator("math mi")).toHaveText("y");
  await expect(editor.locator(".mdw-math math")).toHaveCount(3);
  const picker = page.getByRole("combobox", { name: "Theme", exact: true });
  await picker.selectOption("night");
  await expect(editor).toHaveCSS("background-color", "rgb(32, 37, 45)");
  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("link", { name: "API overview", exact: true }).click();
  await expect(page).toHaveURL(origin + base + "docs/api");
  await expect(page).toHaveTitle(publicRouteMetadata["/docs/api"].title);
  await page.getByRole("navigation", { name: "Primary", exact: true }).getByRole("link", { name: "Core playground", exact: true }).click();
  await expect(editor).toContainText("Pages CDP edit");
  await expect(editor.locator(".mdw-math math")).toHaveCount(3);
  // Exercise the deployed bundle under the repository base path, including lazy chunks.
  await editor.locator("p").first().click();
  await page.keyboard.press("Alt+F10");
  const add = page.locator("#editor .mdw-block-add");
  await expect(add).toBeFocused();
  await add.click();
  await page.locator(".mdw-slash-item").filter({ hasText: "Heading 2" }).click();
  await page.keyboard.type("Pages block demo");
  const heading = editor.locator("h2", { hasText: "Pages block demo" });
  await expect(heading).toBeVisible();
  const blockIndex = () => heading.evaluate(el => Array.from(el.parentElement.children).indexOf(el));
  const originalIndex = await blockIndex();
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("Tab");
  const grip = page.locator("#editor .mdw-block-grip");
  await expect(grip).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect.poll(blockIndex).toBe(originalIndex - 1);
  const paragraph = editor.locator(":scope > p").first();
  await heading.hover();
  await grip.dragTo(paragraph, {
    targetPosition: { x: 10, y: (await paragraph.boundingBox()).height - 2 },
  });
  await expect.poll(blockIndex).toBe(originalIndex);

  await page.goto(origin + base + "docs/comments/");
  const thread = page.locator('.mdw-comment-card[data-thread-id="demo-thread-1"]');
  await thread.locator(".mdw-comment-card__quote-btn").click();
  const reply = thread.locator(".mdw-comment-card__reply .ProseMirror");
  await reply.click();
  await page.keyboard.type("@lin");
  await expect(page.locator(".mdw-mention-menu__item")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(reply.locator(".mdw-mention")).toHaveAttribute("data-mdw-mention-handle", "linus");
  await thread.getByRole("button", { name: "Insert table" }).click();
  await expect(reply.locator("table")).toBeVisible();
  await thread.locator('button[type="submit"]').click();
  await expect(thread.locator(".mdw-comment-msg__body table")).toBeVisible();
  await reply.click();
  await thread.locator('input[type="file"]').setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Local demo file") },
    { name: "pixel.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+WJkAAAAASUVORK5CYII=", "base64") },
  ]);
  await expect(reply).toContainText("notes.txt");
  await thread.locator('button[type="submit"]').click();
  const message = thread.locator(".mdw-comment-msg__body").last();
  await expect(message.locator("a")).toHaveAttribute("href", /^blob:/);
  await expect(message.locator('img[alt="pixel.png"]')).toHaveJSProperty("naturalWidth", 1);
  await expect(thread.getByRole("button", { name: "Resolve thread" })).toBeVisible();
  await page.getByLabel("Moderate threads").uncheck();
  await expect(thread.getByRole("button", { name: "Resolve thread" })).toBeHidden();

  // Use local sync for this check so deployment never writes to a public room.
  await page.goto(origin + base + "docs/collab/?ws=off");
  const shared = page.locator(".collab-editor-host .ProseMirror");
  await shared.locator("h1").click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.getByRole("button", { name: "Bookmark selection" }).click();
  await shared.locator("h1").click();
  await page.keyboard.press("Home");
  await page.keyboard.type("Updated ");
  await expect(page.locator("[data-collab-markdown]")).toContainText("Updated Collaborative Markora Playground");
  await page.getByRole("button", { name: "Jump back" }).click();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Collaborative Markora Playground");

  for (const route of ["docs/api/", "docs/examples/"]) {
    await page.goto(origin + base + route);
    const snippets = page.locator(".code-block-code");
    for (const api of ["createBlockHandlesExtension", "MentionProvider", "onMutation", "createMarkdownEditorCodec", "encodeYjsRange", "resolveYjsRange", "createCommentsPanel"]) {
      await expect(snippets.filter({ hasText: api }).first()).toBeAttached();
    }
  }
  for (const [route, metadata] of Object.entries(publicRouteMetadata)) {
    const response = await page.goto(origin + base + route.slice(1));
    assert.equal(response.status(), 200, `Direct navigation: ${route}`);
    await expect(page).toHaveTitle(metadata.title);
    await expect(picker).toHaveValue("night");
    assert.equal((await page.reload()).status(), 200, `Refresh: ${route}`);
    await expect(page).toHaveTitle(metadata.title);
    if (route === "/docs/getting-started") await expect(page.locator("#site-hero")).toBeVisible();
  }
  assert.deepEqual(errors, []);
  console.log(`Pages checks passed: ${Object.keys(publicRouteMetadata).length} routes, refresh, base path, theme persistence, CDP editing, context menus, math, block handles, Markdown comments, mentions, moderation, Yjs bookmarks and documentation.`);
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
