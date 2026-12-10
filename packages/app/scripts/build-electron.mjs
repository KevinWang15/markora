import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const packageRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const distDir = path.join(packageRoot, "dist");
const electronOutDir = path.join(distDir, "electron");
const licenseSource = path.resolve(packageRoot, "..", "..", "LICENSE");
const appPackage = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8"));

const builtins = new Set([...builtinModules, ...builtinModules.map((mod) => `node:${mod}`)]);
const isExternal = (id) => id === "electron" || builtins.has(id);

await mkdir(electronOutDir, { recursive: true });

for (const [entryName, outFile] of [
  ["main.ts", "main.cjs"],
  ["preload.ts", "preload.cjs"],
]) {
  await build({
    configFile: false,
    logLevel: "warn",
    build: {
      lib: {
        entry: path.join(packageRoot, "electron", entryName),
        formats: ["cjs"],
        fileName: () => outFile,
      },
      outDir: electronOutDir,
      emptyOutDir: false,
      copyPublicDir: false,
      target: "node22",
      minify: false,
      sourcemap: false,
      rollupOptions: {
        external: isExternal,
      },
    },
    resolve: {
      conditions: ["node"],
    },
  });
}

const runtimeManifest = {
  name: "markora-app",
  productName: "Markora",
  version: appPackage.version,
  description: "A hackable, Typora-style Markdown editor — local-first on desktop, embeddable on the web.",
  author: "Kevin Wang",
  license: "MIT",
  main: "electron/main.cjs",
};

await writeFile(path.join(distDir, "package.json"), `${JSON.stringify(runtimeManifest, null, 2)}\n`, "utf8");
await copyFile(licenseSource, path.join(distDir, "LICENSE"));

// Reuse the ICO's original 256px PNG without resampling: Electron BrowserWindow
// uses PNG on Windows/Linux, and an ICNS ic08 element wraps the same PNG for macOS.
const ico = await readFile(path.join(packageRoot, "public", "icon.ico"));
let iconPng;
for (let index = 0; index < ico.readUInt16LE(4); index += 1) {
  const entry = 6 + index * 16;
  if (ico[entry] !== 0 || ico[entry + 1] !== 0) continue;
  const size = ico.readUInt32LE(entry + 8);
  const offset = ico.readUInt32LE(entry + 12);
  iconPng = ico.subarray(offset, offset + size);
  break;
}
if (!iconPng || !iconPng.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
  throw new Error("The application ICO must contain a 256px PNG for desktop packaging.");
}
await writeFile(path.join(distDir, "icon.png"), iconPng);

const iconHeader = Buffer.alloc(16);
iconHeader.write("icns", 0);
iconHeader.writeUInt32BE(16 + iconPng.length, 4);
iconHeader.write("ic08", 8);
iconHeader.writeUInt32BE(8 + iconPng.length, 12);
await writeFile(path.join(distDir, "icon.icns"), Buffer.concat([iconHeader, iconPng]));
