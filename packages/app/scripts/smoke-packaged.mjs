import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Read a single file from an Electron ASAR archive using its standard Chromium pickle header. */
function readAsarFile(archive, relativePath) {
  const headerSize = archive.readUInt32LE(4);
  const headerStringLength = archive.readUInt32LE(12);
  const header = JSON.parse(archive.subarray(16, 16 + headerStringLength).toString("utf8"));
  const payloadStart = 8 + headerSize;
  let node = header;
  for (const segment of relativePath.split("/").filter(Boolean)) {
    node = node?.files?.[segment];
  }
  if (!node || typeof node.size !== "number" || typeof node.offset !== "string") {
    throw new Error(`Entry "${relativePath}" not found in app.asar.`);
  }
  const offset = payloadStart + Number(node.offset);
  return archive.subarray(offset, offset + node.size);
}

// Native launch & packaging smoke check; renderer editing behavior is covered separately by test:app:browser.
const [platform, arch] = process.argv.slice(2);
const host = { win32: "win", darwin: "osx", linux: "linux" }[process.platform];
assert.equal(platform, host, "Run this check on its target platform.");
assert.equal(arch, process.arch, "Run this check on its target architecture.");

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const output = path.join(packageRoot, "release", `${platform}-${arch}`);
const executable = platform === "osx"
  ? path.join(output, "Markora.app/Contents/MacOS/Markora")
  : path.join(output, platform === "win" ? "Markora.exe" : "Markora");
const asarPath = path.join(output, platform === "osx" ? "Markora.app/Contents/Resources/app.asar" : "resources/app.asar");

await access(executable);
await access(asarPath);

const archive = await readFile(asarPath);
const manifest = JSON.parse(readAsarFile(archive, "package.json").toString("utf8"));
assert.equal(manifest.name, "markora-app");
assert.equal(manifest.main, "electron/main.cjs");
assert.ok(readAsarFile(archive, "electron/main.cjs").length > 0, "Packaged app must include electron/main.cjs.");
assert.ok(readAsarFile(archive, "electron/preload.cjs").length > 0, "Packaged app must include electron/preload.cjs.");

const html = readAsarFile(archive, "index.html").toString("utf8");
const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gu)];
assert.ok(scripts.length > 0, "The bundle must contain a renderer entry script.");
for (const [, script] of scripts) {
  const normalized = script.replace(/^\.\//u, "");
  assert.ok(readAsarFile(archive, normalized).length > 0, `Missing renderer script ${normalized} in app.asar.`);
}

const diagnostics = path.resolve("test-results/packaged");
await mkdir(diagnostics, { recursive: true });
const temporary = await mkdtemp(path.join(tmpdir(), "markora-package-"));
const documentPath = path.join(temporary, "smoke.md");
await writeFile(documentPath, "# Packaged application\n\nMarkora native smoke test.\n");
const log = createWriteStream(path.join(diagnostics, "runtime.log"));
const child = spawn(executable, [
  `--user-data-dir=${path.join(temporary, "profile")}`,
  "--disable-gpu",
  "--enable-logging=stderr",
  ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  documentPath,
], { stdio: ["ignore", "pipe", "pipe"] });
child.stdout.pipe(log, { end: false });
child.stderr.pipe(log, { end: false });
let launchError;
child.on("error", (error) => { launchError = error; });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  for (let iteration = 0; iteration < 16; iteration += 1) {
    await pause(500);
    if (launchError) throw launchError;
    assert.equal(child.exitCode, null, "Packaged application exited during startup.");
    assert.equal(child.signalCode, null, "Packaged application crashed during startup.");
  }
  console.log(`PASS ${platform}-${arch}: packaged Electron asar, entry scripts, and native process startup.`);
} finally {
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      await new Promise((resolve) => { killer.on("exit", resolve); killer.on("error", resolve); });
    } else {
      child.kill("SIGTERM");
      await Promise.race([new Promise((resolve) => child.on("exit", resolve)), pause(5000)]);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  }
  log.end();
  await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
