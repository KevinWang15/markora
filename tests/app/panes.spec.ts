import { expect, test, type Page } from "@playwright/test";

async function openDocument(page: Page, content: string, name = "note.md") {
  const picking = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open document", exact: true }).click();
  await (await picking).setFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(content) });
}

async function pointerDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) {
    const t = i / 10;
    await page.mouse.move(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
  }
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".markora-app")).not.toHaveAttribute("inert");
});

test("tabs reorder with pointer capture, drag-to-split creates panes, divider resizes and resets, and zoom restores", async ({ page }) => {
  await openDocument(page, "# First\n\nAlpha", "first.md");
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page.locator(".app-pane .ProseMirror").click();
  await page.keyboard.type("Second doc");
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page.locator(".app-pane .ProseMirror").click();
  await page.keyboard.type("Third doc");

  const tabs = page.locator(".app-tab");
  await expect(tabs).toHaveCount(3);
  const initialLabels = await page.locator(".app-tab-label").allTextContents();
  expect(initialLabels).toEqual(["Untitled", "Untitled-2", "Untitled-3"]);

  // Reorder 3rd tab before 1st tab using pointer drag.
  const firstBox = (await tabs.nth(0).boundingBox())!;
  const thirdBox = (await tabs.nth(2).boundingBox())!;
  await pointerDrag(
    page,
    { x: thirdBox.x + thirdBox.width / 2, y: thirdBox.y + thirdBox.height / 2 },
    { x: firstBox.x + 12, y: firstBox.y + firstBox.height / 2 },
  );
  expect(await page.locator(".app-tab-label").allTextContents()).toEqual(["Untitled-3", "Untitled", "Untitled-2"]);

  // Drag active 1st tab ("Untitled-3") to right edge of pane body → splits into 2 panes!
  const dragTabBox = (await tabs.nth(0).boundingBox())!;
  const bodyBox = (await page.locator(".app-pane-body").first().boundingBox())!;
  await pointerDrag(
    page,
    { x: dragTabBox.x + dragTabBox.width / 2, y: dragTabBox.y + dragTabBox.height / 2 },
    { x: bodyBox.x + bodyBox.width - 30, y: bodyBox.y + bodyBox.height / 2 },
  );

  await expect(page.locator(".app-pane")).toHaveCount(2);
  await expect(page.locator(".app-pane-divider")).toHaveCount(1);
  await expect(page.locator(".app-pane").nth(1).locator(".ProseMirror")).toContainText("Third doc");

  // Drag divider to resize, then double-click to reset to 50/50.
  const leftBefore = (await page.locator(".app-pane").nth(0).boundingBox())!;
  const divider = (await page.locator(".app-pane-divider").first().boundingBox())!;
  await pointerDrag(
    page,
    { x: divider.x + divider.width / 2, y: divider.y + divider.height / 2 },
    { x: divider.x + 100, y: divider.y + divider.height / 2 },
  );
  const leftAfter = (await page.locator(".app-pane").nth(0).boundingBox())!;
  expect(leftAfter.width).toBeGreaterThan(leftBefore.width + 60);

  const dividerAfter = (await page.locator(".app-pane-divider").first().boundingBox())!;
  await page.mouse.dblclick(dividerAfter.x + dividerAfter.width / 2, dividerAfter.y + dividerAfter.height / 2);
  await expect.poll(async () => Math.abs((await page.locator(".app-pane").nth(0).boundingBox())!.width - leftBefore.width)).toBeLessThan(10);

  // Maximize and restore split pane.
  await page.locator(".app-pane").nth(1).getByRole("button", { name: "Maximize pane" }).click();
  await expect(page.locator(".app-pane-divider")).toHaveCount(0);
  await page.locator(".app-pane").nth(1).getByRole("button", { name: "Restore split panes" }).click();
  await expect(page.locator(".app-pane-divider")).toHaveCount(1);

  // Drag tab back from Pane 2 onto Pane 1's tab bar → Pane 2 collapses cleanly!
  const pane2Tab = (await page.locator(".app-pane").nth(1).locator(".app-tab").first().boundingBox())!;
  const pane1Bar = (await page.locator(".app-pane").nth(0).locator(".app-tabs-list").boundingBox())!;
  await pointerDrag(
    page,
    { x: pane2Tab.x + pane2Tab.width / 2, y: pane2Tab.y + pane2Tab.height / 2 },
    { x: pane1Bar.x + pane1Bar.width - 15, y: pane1Bar.y + pane1Bar.height / 2 },
  );
  await expect(page.locator(".app-pane")).toHaveCount(1);
  await expect(page.locator(".app-tab")).toHaveCount(3);
});

test("left sidebar collapses via footer button, drag-to-collapse, and Ctrl+Shift+B, persists, and expands from statusbar", async ({ page }) => {
  const sidebar = page.locator(".app-sidebar");
  await expect(sidebar).toBeVisible();

  // Collapse via sidebar footer button; expand via bottom-left statusbar button.
  await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
  await expect(sidebar).toBeHidden();
  await page.reload();
  await expect(page.locator(".markora-app")).not.toHaveAttribute("inert");
  await expect(sidebar).toBeHidden();

  await page.getByRole("button", { name: "Expand sidebar", exact: true }).click();
  await expect(sidebar).toBeVisible();

  // Drag sidebar resizer past collapse threshold (< 120px) to snap it shut.
  const resizer = (await page.locator(".app-sidebar-resizer").boundingBox())!;
  await pointerDrag(
    page,
    { x: resizer.x + resizer.width / 2, y: resizer.y + 120 },
    { x: 60, y: resizer.y + 120 },
  );
  await expect(sidebar).toBeHidden();

  // Reopen with Ctrl+Shift+B and confirm original width (~265px) was restored.
  await page.keyboard.press("Control+Shift+b");
  await expect(sidebar).toBeVisible();
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeGreaterThan(220);
});

test("Ctrl/Cmd + mouse wheel and Preferences stepper scale headings, body, and code proportionally", async ({ page }) => {
  await openDocument(page, "# Heading\n\nParagraph text.\n\n```ts\nconst x = 1;\n```\n");
  const prose = page.locator(".app-editor > .ProseMirror");
  const h1 = prose.locator("h1");
  const sizeOf = async (loc: typeof prose) => parseFloat(await loc.evaluate((el) => getComputedStyle(el).fontSize));

  const baseBody = await sizeOf(prose);
  const baseH1 = await sizeOf(h1);

  // Ctrl + wheel up zooms in; headings scale proportionally with body text!
  await page.evaluate(() => {
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true }));
  });
  await expect(page.getByRole("button", { name: "110%" })).toBeVisible();
  await expect.poll(() => sizeOf(prose)).toBeCloseTo(baseBody * 1.1, 1);
  await expect.poll(() => sizeOf(h1)).toBeCloseTo(baseH1 * 1.1, 1);

  // Meta (Cmd) + wheel down zooms back to 100%, then down to 90%.
  await page.evaluate(() => {
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, metaKey: true, cancelable: true }));
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, metaKey: true, cancelable: true }));
  });
  await expect(page.getByRole("button", { name: "90%" })).toBeVisible();
  await expect.poll(() => sizeOf(prose)).toBeCloseTo(baseBody * 0.9, 1);

  // Preferences Font size stepper adjusts and resets font size cleanly.
  await page.getByRole("button", { name: "Preferences", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Preferences" });
  await expect(dialog.getByRole("button", { name: "Reset font size" })).toHaveText("90%");
  await dialog.getByRole("button", { name: "Increase font size" }).click();
  await dialog.getByRole("button", { name: "Increase font size" }).click();
  await expect(dialog.getByRole("button", { name: "Reset font size" })).toHaveText("110%");
  await dialog.getByRole("button", { name: "Reset font size" }).click();
  await expect(dialog.getByRole("button", { name: "Reset font size" })).toHaveText("100%");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect.poll(() => sizeOf(prose)).toBeCloseTo(baseBody, 1);
});
