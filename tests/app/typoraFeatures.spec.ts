import { expect, test, type Page } from "@playwright/test";

async function openDocument(page: Page, content: string, name = "note.md") {
  const picking = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open document", exact: true }).click();
  await (await picking).setFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(content) });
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

test("renders YAML front matter, GitHub alerts, and sanitized HTML block previews", async ({ page }) => {
  await openDocument(page, [
    "---",
    "title: Release Notes",
    "author: Markora",
    "---",
    "",
    "# Release Notes",
    "",
    "> [!NOTE]",
    "> Semantic alerts work out of the box.",
    "",
    "> [!WARNING]",
    "> Watch for breaking changes.",
    "",
    "<div><p>Rendered <strong>HTML</strong> block</p><script>window.__xss=true</script></div>",
  ].join("\n"));

  await expect(page.locator(".mdw-frontmatter")).toBeVisible();
  await expect(page.locator(".mdw-frontmatter")).toContainText("title: Release Notes");
  await expect(page.locator('.mdw-alert[data-mdw-alert-kind="note"]')).toContainText("Semantic alerts work out of the box.");
  await expect(page.locator('.mdw-alert[data-mdw-alert-kind="warning"]')).toContainText("Watch for breaking changes.");
  await expect(page.locator(".mdw-html")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __xss?: boolean }).__xss)).toBeUndefined();
});

test("auto-pairs brackets and wraps selections by default", async ({ page }) => {
  await openDocument(page, "");
  const body = page.getByRole("textbox", { name: "Markdown document", exact: true });
  await body.click();
  await page.keyboard.type("(hello");
  await expect(body).toHaveText("(hello)");
});

test("paragraph and formatting shortcuts transform blocks cleanly", async ({ page }) => {
  await openDocument(page, "Alpha\n\nBeta\n\nGamma");
  const body = page.getByRole("textbox", { name: "Markdown document", exact: true });
  await body.locator("p").first().click();
  await page.keyboard.press("Control+2");
  await expect(body.locator("h2")).toContainText("Alpha");
  await page.keyboard.press("Control+0");
  await expect(body.locator("h2")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+q");
  await expect(body.locator("blockquote")).toContainText("Alpha");
  await page.keyboard.press("Control+Shift+q");
  await page.keyboard.press("Control+Shift+BracketRight");
  await expect(body.locator("ul li")).toContainText("Alpha");
  await page.keyboard.press("Control+Shift+l");
  await expect(body.getByRole("checkbox")).toHaveCount(1);
  await page.keyboard.press("Control+Shift+k");
  await expect(body.locator("pre")).toHaveCount(1);
  expect(await sourceText(page)).toContain("```");
});

test("preferences dialog updates layout, spellcheck, typewriter mode and persists", async ({ page }) => {
  await page.keyboard.press("Control+,");
  const dialog = page.getByRole("dialog", { name: "Preferences" });
  await expect(dialog).toBeVisible();

  await dialog.getByRole("radio", { name: "Sans" }).click();
  await dialog.getByRole("radio", { name: "Wide" }).click();
  await dialog.getByRole("checkbox", { name: /Typewriter mode/ }).check();
  await dialog.getByRole("checkbox", { name: /Spell check/ }).uncheck();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page.locator(".markora-app")).toHaveAttribute("data-typewriter", "true");
  await expect(page.getByRole("textbox", { name: "Markdown document", exact: true })).toHaveAttribute("spellcheck", "false");

  await page.reload();
  await expect(page.locator(".markora-app")).not.toHaveAttribute("inert");
  await expect(page.locator(".markora-app")).toHaveAttribute("data-typewriter", "true");
  await expect(page.getByRole("textbox", { name: "Markdown document", exact: true })).toHaveAttribute("spellcheck", "false");

  await page.getByRole("button", { name: "Preferences", exact: true }).click();
  await dialog.getByRole("button", { name: "Reset defaults" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".markora-app")).not.toHaveAttribute("data-typewriter");
  await expect(page.getByRole("textbox", { name: "Markdown document", exact: true })).toHaveAttribute("spellcheck", "true");
});

test("Ctrl+P quick open filters recent files and Files tab offers folder opening", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("markora-app.recent-documents", JSON.stringify([
    { name: "roadmap.md", path: "/home/me/work/roadmap.md", touchedAt: Date.now() },
    { name: "quarterly-notes.md", path: "/home/me/work/quarterly-notes.md", touchedAt: Date.now() - 1000 },
  ])));
  await page.reload();
  await expect(page.locator(".markora-app")).not.toHaveAttribute("inert");

  await page.getByRole("tab", { name: /Files/ }).click();
  await expect(page.getByRole("button", { name: "Open folder…" })).toBeVisible();

  await page.keyboard.press("Control+p");
  const quickOpen = page.getByRole("dialog", { name: "Quick open" });
  await expect(quickOpen).toBeVisible();
  await quickOpen.getByRole("textbox", { name: "Search files" }).fill("qn");
  await expect(quickOpen.locator(".app-quick-open-name")).toHaveText(["quarterly-notes.md"]);
  await page.keyboard.press("Escape");
  await expect(quickOpen).toHaveCount(0);
});

test("focus mode dims non-active paragraphs", async ({ page }) => {
  await openDocument(page, "First paragraph\n\nSecond paragraph");
  const body = page.getByRole("textbox", { name: "Markdown document", exact: true });
  await body.locator("p").first().click();
  await page.keyboard.press("Control+Shift+f");
  await expect(body.locator("p.app-focus-active")).toHaveText("First paragraph");
  await body.locator("p").nth(1).click();
  await expect(body.locator("p.app-focus-active")).toHaveText("Second paragraph");
});
