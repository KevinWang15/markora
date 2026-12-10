import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packager } from "@electron/packager";

const require = createRequire(import.meta.url);
const packageRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const repositoryRoot = path.resolve(packageRoot, "..", "..");
const distDir = path.join(packageRoot, "dist");
const releaseRoot = path.join(packageRoot, "release");

const mode = process.argv[2];
const requestedPlatform = process.argv[3];
const requestedArch = process.argv[4];

if (mode !== "run" && mode !== "build") {
  throw new Error("Usage: node scripts/electron.mjs <run|build> [linux|osx|win] [x64|arm64]");
}

const hostPlatform = process.platform === "win32"
  ? "win"
  : process.platform === "darwin"
    ? "osx"
    : "linux";
const hostArch = process.arch === "arm64" ? "arm64" : "x64";
const platform = requestedPlatform ?? hostPlatform;
const arch = requestedArch ?? hostArch;

if (!["linux", "osx", "win"].includes(platform)) {
  throw new Error(`Unsupported Electron platform: ${platform}`);
}
if (!["x64", "arm64"].includes(arch)) {
  throw new Error(`Unsupported Electron architecture: ${arch}`);
}

if (mode === "run") {
  if (platform !== hostPlatform || arch !== hostArch) {
    throw new Error(`Cannot run the ${platform}-${arch} Electron runtime on ${hostPlatform}-${hostArch}. Use build instead.`);
  }
  let electronBinary;
  try {
    electronBinary = String(require("electron"));
  } catch {
    const installScript = path.join(path.dirname(require.resolve("electron/package.json")), "install.js");
    const install = spawn(process.execPath, [installScript], { stdio: "inherit" });
    await new Promise((resolve, reject) => {
      install.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`Electron download failed (${code}).`))));
      install.on("error", reject);
    });
    electronBinary = String(require("electron"));
  }
  const child = spawn(electronBinary, [distDir, ...process.argv.slice(3)], { stdio: "inherit" });
  child.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 0);
  });
} else {
  const electronPackage = require("electron/package.json");
  const appPackage = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8"));
  const appVersion = String(appPackage.version);
  const winVersion = appVersion.replace(/-.*$/u, "");

  const electronPlatform = platform === "win" ? "win32" : platform === "osx" ? "darwin" : "linux";
  const icon = platform === "win"
    ? path.join(distDir, "icon.ico")
    : platform === "osx"
      ? path.join(distDir, "icon.icns")
      : path.join(distDir, "icon.png");

  const finalOutDir = path.join(releaseRoot, `${platform}-${arch}`);
  await mkdir(releaseRoot, { recursive: true });
  const stageDir = await mkdtemp(path.join(releaseRoot, `.stage-${platform}-${arch}-`));

  try {
    const appPaths = await packager({
      dir: distDir,
      out: stageDir,
      name: "Markora",
      executableName: "Markora",
      platform: electronPlatform,
      arch,
      electronVersion: electronPackage.version,
      asar: true,
      overwrite: true,
      icon,
      appVersion: platform === "win" ? winVersion : appVersion,
      buildVersion: platform === "win" ? winVersion : appVersion,
      appBundleId: "app.markora.desktop",
      appCategoryType: "public.app-category.productivity",
      appCopyright: "Copyright (c) 2026 Kevin Wang. MIT License.",
      download: {
        cacheRoot: path.join(repositoryRoot, ".cache", "electron"),
      },
      win32metadata: {
        CompanyName: "Markora",
        FileDescription: "Markora Markdown Editor",
        OriginalFilename: "Markora.exe",
        ProductName: "Markora",
        InternalName: "markora-app",
      },
      extendInfo: {
        CFBundleDisplayName: "Markora",
        CFBundleDocumentTypes: [
          {
            CFBundleTypeName: "Markdown Document",
            CFBundleTypeRole: "Editor",
            LSHandlerRank: "Alternate",
            CFBundleTypeExtensions: ["md", "markdown", "mdown", "mkd", "mkdn", "mdx"],
            LSItemContentTypes: ["net.daringfireball.markdown"],
          },
        ],
        UTImportedTypeDeclarations: [
          {
            UTTypeIdentifier: "net.daringfireball.markdown",
            UTTypeDescription: "Markdown Document",
            UTTypeConformsTo: ["public.plain-text"],
            UTTypeTagSpecification: {
              "public.filename-extension": ["md", "markdown", "mdown", "mkd", "mkdn", "mdx"],
              "public.mime-type": ["text/markdown", "text/x-markdown"],
            },
          },
        ],
      },
    });

    if (!appPaths.length) {
      throw new Error("Electron packager produced no output directory.");
    }

    await rm(finalOutDir, { recursive: true, force: true });
    await rename(appPaths[0], finalOutDir);

    if (platform === "linux") {
      await copyFile(path.join(distDir, "icon.svg"), path.join(finalOutDir, "icon.svg"));
      await copyFile(path.join(distDir, "markora.desktop.template"), path.join(finalOutDir, "markora.desktop.template"));
      const installerDestination = path.join(finalOutDir, "install.sh");
      await copyFile(path.join(packageRoot, "packaging", "linux", "install.sh"), installerDestination);
      await chmod(installerDestination, 0o755);
      const uninstallerDestination = path.join(finalOutDir, "uninstall.sh");
      await copyFile(path.join(packageRoot, "packaging", "linux", "uninstall.sh"), uninstallerDestination);
      await chmod(uninstallerDestination, 0o755);
    }

    console.log(`Packaged Electron application (${platform}-${arch}) at ${finalOutDir}`);
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}
