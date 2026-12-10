import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const [platform, arch] = process.argv.slice(2);
assert.equal(platform, { win32: "win", darwin: "osx", linux: "linux" }[process.platform]);
assert.equal(arch, process.arch);

const root = fileURLToPath(new URL("..", import.meta.url));
const output = path.join(root, "release", `${platform}-${arch}`);
const executable = path.join(
  output,
  platform === "osx" ? "Markora.app/Contents/MacOS/Markora" : platform === "win" ? "Markora.exe" : "Markora",
);
const diagnostics = path.resolve("test-results/native");
await mkdir(diagnostics, { recursive: true });
const temporary = await mkdtemp(path.join(tmpdir(), "markora-behavior-"));
const profileDir = path.join(temporary, "profile");
const sourceDirectory = path.join(temporary, "a");
await mkdir(sourceDirectory);
const documentPath = path.join(sourceDirectory, "native.md");
const original = "# Native behavior\n\ncat cat\n\n![local](picture%20name.svg)\n\nInline $x^2$.\n";
await writeFile(documentPath, original);
await writeFile(
  path.join(sourceDirectory, "picture name.svg"),
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="blue"/></svg>',
);

const server = createServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));

const log = createWriteStream(path.join(diagnostics, "runtime.log"));
const child = spawn(
  executable,
  [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    "--disable-gpu",
    "--enable-logging=stderr",
    ...(platform === "linux" ? ["--no-sandbox"] : []),
    documentPath,
  ],
  { stdio: ["ignore", "pipe", "pipe"] },
);
child.stdout.pipe(log, { end: false });
child.stderr.pipe(log, { end: false });

let launchError;
let browser;
let page;
child.on("error", (error) => { launchError = error; });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
const pass = (label) => { checks.push(label); console.log(`PASS: ${label}`); };

try {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (launchError) throw launchError;
    assert.equal(child.exitCode, null, "Electron process exited before CDP connected");
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1000 });
      break;
    } catch {
      await pause(250);
    }
  }
  assert.ok(browser, "Packaged Electron runtime must expose CDP");

  for (let attempt = 0; attempt < 80; attempt++) {
    page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => candidate.url().includes("index.html"));
    if (page) break;
    await pause(250);
  }
  assert.ok(page, "Packaged renderer must open");
  page.setDefaultTimeout(15_000);

  const cdp = await page.context().newCDPSession(page);
  const mod = platform === "osx" ? "Meta" : "Control";
  const end = platform === "osx" ? "Meta+ArrowDown" : "Control+End";
  const source = page.getByRole("textbox", { name: "Markdown source", exact: true });
  const toSource = async () => { await page.getByRole("button", { name: "Edit Markdown source", exact: true }).click(); await source.waitFor(); };
  const toRich = async () => { await page.getByRole("button", { name: "Return to rich text", exact: true }).click(); };

  await expect(page).toHaveTitle("native.md — Markora");
  await page.waitForFunction(() => document.querySelector(".mdw-image img")?.naturalWidth === 100);
  await expect(page.locator(".mdw-math__preview math")).toHaveCount(1);
  pass("native Electron startup open, relative image loading, and math preview");

  // Verify preload bridge isolation & native clipboard round-trip.
  const bridgeCheck = await page.evaluate(async () => {
    const hasBridge = typeof window.markoraDesktop === "object" && window.markoraDesktop !== null;
    const hasNodeRequire = typeof window.require !== "undefined";
    await window.markoraDesktop.clipboardWrite({ text: "markora clip", html: "<strong>markora clip</strong>" });
    const read = await window.markoraDesktop.clipboardRead();
    return { hasBridge, hasNodeRequire, read };
  });
  assert.equal(bridgeCheck.hasBridge, true);
  assert.equal(bridgeCheck.hasNodeRequire, false, "Renderer must not expose Node require directly");
  assert.equal(bridgeCheck.read.text, "markora clip");
  assert.match(bridgeCheck.read.html ?? "", /markora clip/u);
  pass("sandboxed Electron preload bridge and native multi-format clipboard");

  // Save edits atomically on disk and verify backup + clean title.
  await toSource();
  await source.click();
  await page.keyboard.press(end);
  await cdp.send("Input.insertText", { text: "\nsaved" });
  await expect(source).toContainText("saved");
  await page.getByRole("button", { name: "Save document", exact: true }).click();
  await expect(page.locator(".app-file-location")).toHaveText("Saved");
  assert.match(await readFile(documentPath, "utf8"), /saved/u);
  assert.equal(await readFile(path.join(sourceDirectory, ".native.md.markora-backup"), "utf8"), original);
  pass("native atomic file save and backup creation via Electron main process");

  // Find/replace and shared undo across modes.
  await toRich();
  await page.keyboard.press(`${mod}+f`);
  await page.getByRole("textbox", { name: "Find text", exact: true }).fill("cat");
  await page.getByRole("textbox", { name: "Replacement text" }).fill("dog");
  await page.getByRole("button", { name: "Replace all", exact: true }).click();
  await page.getByRole("button", { name: "Close find and replace", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await toSource();
  await expect(source).toContainText("cat cat");
  pass("find/replace and shared undo across rich and source modes");

  // Recovery journal written to userData and Unicode preservation.
  await source.click();
  await page.keyboard.press(end);
  await cdp.send("Input.insertText", { text: " RECOVER 中文 🙂" });
  await expect(source).toContainText("RECOVER 中文 🙂");
  await expect.poll(async () => {
    try {
      const recovery = JSON.parse(await readFile(path.join(profileDir, "recovery.json"), "utf8"));
      return recovery.markdown.includes("RECOVER") && recovery.markdown !== recovery.savedMarkdown;
    } catch {
      return false;
    }
  }).toBe(true);
  pass("native recovery journal and Unicode editing");

  // Mermaid + sandboxed PlantUML iframe isolation check.
  const diagrams = "```mermaid\nflowchart LR\n Start --> Finish\n```\n\n```plantuml\n@startuml\nclass User\nclass Account\nUser --> Account\n@enduml\n```";
  await source.click();
  await page.keyboard.press(`${mod}+a`);
  await cdp.send("Input.insertText", { text: diagrams });
  await toRich();
  for (const kind of ["mermaid", "plantuml"]) {
    const diagram = page.locator(`.app-editor [data-mdw-diagram-kind="${kind}"]`);
    await diagram.scrollIntoViewIfNeeded();
    await expect(diagram.locator("[data-mdw-diagram-preview] svg")).toBeVisible({ timeout: 30_000 });
  }
  const iframeHandle = await page.locator('iframe[title="Local PlantUML rendering engine"]').elementHandle();
  assert.ok(iframeHandle, "PlantUML must run in its local sandbox iframe");
  assert.equal(await iframeHandle.getAttribute("sandbox"), "allow-scripts");
  const frame = await iframeHandle.contentFrame();
  if (frame) {
    assert.equal(await frame.evaluate(() => typeof window.markoraDesktop), "undefined");
  }
  await toSource();
  assert.equal((await source.locator(".cm-line").allTextContents()).join("\n"), diagrams);
  pass("packaged Mermaid and PlantUML previews isolate the Electron preload bridge");

  await page.screenshot({ path: path.join(diagnostics, "complete.png") });
} catch (error) {
  const state = await page?.evaluate(() => ({ title: document.title, text: document.body.innerText })).catch(() => null);
  await writeFile(path.join(diagnostics, "failure.json"), JSON.stringify({ error: String(error), state }, null, 2));
  await page?.screenshot({ path: path.join(diagnostics, "failure.png") }).catch(() => undefined);
  throw error;
} finally {
  await writeFile(
    path.join(diagnostics, "report.json"),
    JSON.stringify({ platform, arch, runtime: "Electron", checks }, null, 2),
  );
  await page?.evaluate(() => window.markoraDesktop?.forceClose()).catch(() => undefined);
  await browser?.close().catch(() => undefined);
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    if (platform === "win") {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      await new Promise((resolve) => { killer.on("exit", resolve); killer.on("error", resolve); });
    } else {
      child.kill("SIGTERM");
      await Promise.race([new Promise((resolve) => child.on("exit", resolve)), pause(500)]);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  }
  log.end();
  await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
