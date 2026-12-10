import { expect, test, type Page } from "@playwright/test";

async function openDocument(page: Page, content: string) {
  const picking = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open document", exact: true }).click();
  await (await picking).setFiles({ name: "note.md", mimeType: "text/markdown", buffer: Buffer.from(content) });
}
async function sourceText(page: Page) {
  await page.getByRole("button", { name: "Edit Markdown source", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Markdown source", exact: true })).toBeVisible();
  return (await page.locator(".app-source-editor .cm-line").allTextContents()).join("\n");
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".markora-app")).not.toHaveAttribute("inert");
});

test("Ctrl+K links the selection and inserts a labelled link at the caret", async ({ page }) => {
  await openDocument(page, "Read the docs");
  const body = page.getByRole("textbox", { name: "Markdown document", exact: true });
  await body.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Control+Shift+ArrowLeft");
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Insert link" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Insert link" })).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Link URL" }).fill("example.com/docs");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(body.locator("a")).toHaveText("docs");
  await page.keyboard.press("End");
  await page.keyboard.type(" ");
  await page.getByRole("button", { name: "Add or edit link", exact: true }).click();
  await dialog.getByRole("textbox", { name: "Link URL" }).fill("hello@example.com");
  await dialog.getByRole("textbox", { name: "Link text" }).fill("email us");
  await dialog.getByRole("button", { name: "Insert link" }).click();
  expect(await sourceText(page)).toBe("Read the [docs](https://example.com/docs) [email us](mailto:hello@example.com)");
});

test("cancelling the link dialog leaves the document untouched", async ({ page }) => {
  await openDocument(page, "Plain text");
  await page.getByRole("textbox", { name: "Markdown document", exact: true }).click();
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Insert link" })).toHaveCount(0);
  await expect(page.locator(".app-file-location")).not.toHaveText("Edited");
});

test("keyboard shortcuts reference opens from the keyboard and status bar", async ({ page }) => {
  await page.keyboard.press("Control+Shift+Slash");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Focus mode");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Keyboard shortcuts", exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
});

test("focus mode hides chrome and restores it", async ({ page }) => {
  await expect(page.getByRole("toolbar", { name: "Document tools" })).toBeVisible();
  await page.keyboard.press("Control+Shift+f");
  await expect(page.locator(".markora-app")).toHaveAttribute("data-focus-mode", "true");
  await expect(page.getByRole("toolbar", { name: "Document tools" })).toBeHidden();
  await expect(page.locator(".app-sidebar")).toBeHidden();
  await page.getByRole("button", { name: "Exit focus mode" }).last().click();
  await expect(page.getByRole("toolbar", { name: "Document tools" })).toBeVisible();
  await expect(page.locator(".app-sidebar")).toBeVisible();
});

test("zoom scales the page, persists, and resets", async ({ page }) => {
  const prose = page.locator(".app-editor > .ProseMirror");
  const size = async () => parseFloat(await prose.evaluate(element => getComputedStyle(element).fontSize));
  const base = await size();
  await prose.click();
  await page.keyboard.press("Control+=");
  await page.keyboard.press("Control+=");
  await expect.poll(size).toBeCloseTo(base * 1.25, 1);
  await expect(page.getByRole("button", { name: "125%" })).toBeVisible();
  await page.reload();
  await expect(page.locator(".markora-app")).not.toHaveAttribute("inert");
  await expect.poll(size).toBeCloseTo(base * 1.25, 1);
  await page.getByRole("button", { name: "125%" }).click();
  await expect.poll(size).toBeCloseTo(base, 1);
});

test("find reports no results and keeps Enter navigating after toggling options", async ({ page }) => {
  await openDocument(page, "cat Cat");
  await page.keyboard.press("Control+f");
  await page.getByRole("textbox", { name: "Find text", exact: true }).fill("dog");
  await expect(page.locator(".app-find-count")).toHaveText("No results");
  await page.getByRole("textbox", { name: "Find text", exact: true }).fill("cat");
  await page.getByRole("checkbox", { name: "Match case" }).check();
  await expect(page.locator(".app-find-count")).toHaveText("1 match");
  await page.keyboard.press("Enter");
  await expect(page.locator(".app-find-count")).toHaveText("1 of 1");
  await expect(page.getByRole("checkbox", { name: "Match case" })).toBeChecked();
});

test("outline follows the section scrolled into view", async ({ page }) => {
  const sections = Array.from({ length: 6 }, (_, index) => `## Section ${index + 1}\n\n${"Paragraph text. ".repeat(80)}`).join("\n\n");
  await openDocument(page, `# Title\n\n${sections}`);
  await expect(page.locator('.app-outline-item[data-active="true"]')).toHaveText("Title");
  await page.locator(".app-outline-item").filter({ hasText: "Section 4" }).click();
  await expect(page.locator('.app-outline-item[data-active="true"]')).toHaveText("Section 4");
});

test("recent documents can be removed individually", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("markora-app.recent-documents", JSON.stringify([
    { name: "a.md", path: "/home/me/notes/a.md", touchedAt: Date.now() },
    { name: "b.md", path: "/home/me/notes/b.md", touchedAt: Date.now() },
  ])));
  await page.reload();
  await page.getByRole("tab", { name: /Recent/ }).click();
  await expect(page.locator(".app-recent-path").first()).toHaveText("~/notes");
  await page.locator(".app-recent-row").first().hover();
  await page.getByRole("button", { name: "Remove a.md from recent documents" }).click();
  await expect(page.locator(".app-recent-name")).toHaveText(["b.md"]);
  await page.getByRole("button", { name: "Clear recent documents" }).click();
  await expect(page.locator(".app-recent-row")).toHaveCount(0);
});
