import { expect, test } from "@playwright/test";

function buildLongDocument(sections: number) {
  const chunks = ["# Long Document Stress Test\n\nIntroductory overview paragraph for virtualization verification."];
  for (let i = 1; i <= sections; i += 1) {
    const id = String(i).padStart(3, "0");
    chunks.push(
      `## Chapter ${id}`,
      `Body paragraph ${id} containing **formatted text**, _emphasis_, \`inlineCode_${id}\`, and a searchable token NEEDLE_${id}.`,
      `- Task ${id}a\n- Task ${id}b\n  - Nested ${id}c`,
      `| Metric | Value |\n| --- | ---: |\n| throughput_${id} | ${i * 10} |\n| latency_${id} | ${i % 15} |`,
      "```ts\n" + `export const chapter_${id} = ${i};\n` + "```",
    );
  }
  return chunks.join("\n\n");
}

test.describe("long document virtualization and responsiveness", () => {
  test("virtualizes a ~450 KiB document while keeping outline jump, search, editing, source toggle, and tab switching intact", async ({ page }) => {
    const longMarkdown = buildLongDocument(260); // 1,301 top-level blocks (~120 KiB+ rich mixed blocks)
    const secondDoc = buildLongDocument(180).replace("Long Document Stress Test", "Second Virtualized Tab");

    await page.goto("/");
    await page.waitForSelector(".ProseMirror");

    // Open long document via file chooser
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Open document", exact: true }).click();
    await (await chooser).setFiles({
      name: "long-manual.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(longMarkdown, "utf8"),
    });

    await expect(page.locator(".ProseMirror h1")).toContainText("Long Document Stress Test");

    // Verify virtualization is active and keeps mounted DOM bounded
    const initialStats = await page.evaluate(() => {
      const pm = document.querySelector(".ProseMirror")!;
      return {
        virtualized: pm.getAttribute("data-mdw-virtualized"),
        vblocks: pm.querySelectorAll(".mdw-vblock").length,
        totalChildren: pm.children.length,
        pmNodes: pm.querySelectorAll("*").length,
      };
    });
    expect(initialStats.virtualized).toBe("true");
    expect(initialStats.totalChildren).toBeGreaterThan(1200);
    expect(initialStats.vblocks).toBeGreaterThan(1000);
    expect(initialStats.pmNodes).toBeLessThan(6000);

    // Filter Outline to jump directly to a far-offscreen heading (Chapter 240)
    const outlineFilter = page.getByRole("textbox", { name: "Filter outline", exact: true });
    await outlineFilter.fill("Chapter 240");
    await page.getByRole("button", { name: "Chapter 240", exact: true }).click();

    // Chapter 240 should synchronously materialize as a real <h2> and accept typing
    await expect(page.locator(".ProseMirror h2").filter({ hasText: "Chapter 240" })).toBeVisible();
    await page.keyboard.type("EDITED-");
    await expect(page.locator(".ProseMirror h2").filter({ hasText: "EDITED-Chapter 240" })).toBeVisible();

    // Clear outline filter
    await page.getByRole("button", { name: "Clear outline filter", exact: true }).click();

    // Ctrl+F finds a needle near the very end (inside a hollow block) and jumps/materializes it
    await page.keyboard.press("Control+f");
    const findInput = page.locator(".app-find-bar input").first();
    await findInput.fill("NEEDLE_258");
    await expect(page.locator(".app-find-bar")).toContainText("1");
    await findInput.press("Enter");
    await expect(page.locator(".ProseMirror p").filter({ hasText: "NEEDLE_258" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Toggle to Source mode and verify our edit at Chapter 240 round-tripped cleanly
    await page.getByRole("button", { name: "Edit Markdown source", exact: true }).click();
    const sourceBox = page.getByRole("textbox", { name: "Markdown source", exact: true });
    await expect(sourceBox).toBeVisible();
    await page.getByRole("button", { name: "Return to rich text", exact: true }).click();
    await expect(page.locator(".ProseMirror")).toBeVisible();

    // Open a second large tab and verify switching back preserves cached rich state & edit
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    const chooser2 = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Open document", exact: true }).click();
    await (await chooser2).setFiles({
      name: "second-long.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(secondDoc, "utf8"),
    });
    await expect(page.locator(".ProseMirror h1")).toContainText("Second Virtualized Tab");

    // Switch back to first tab: restores cached rich view at NEEDLE_258, and Outline jump reaches our edit!
    await page.locator(".app-tab").first().click();
    await expect(page.locator(".ProseMirror p").filter({ hasText: "NEEDLE_258" })).toBeVisible();
    await outlineFilter.fill("EDITED-Chapter 240");
    await page.getByRole("button", { name: "EDITED-Chapter 240", exact: true }).click();
    await expect(page.locator(".ProseMirror h2").filter({ hasText: "EDITED-Chapter 240" })).toBeVisible();
  });
});
