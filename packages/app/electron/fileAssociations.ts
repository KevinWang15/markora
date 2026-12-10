import { execFile } from "node:child_process";
import type { FileAssociationStatus } from "./protocol";

const MARKDOWN_EXTENSIONS = [".md", ".markdown", ".mdown", ".mkd"] as const;
const PROG_ID = "Markora.Markdown";
const CAPABILITIES_KEY = "HKCU\\Software\\Markora\\Capabilities";
const REG_TIMEOUT_MS = 8_000;

function runReg(args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("reg.exe", [...args], { timeout: REG_TIMEOUT_MS, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr?.trim() || error.message));
        return;
      }
      resolve(String(stdout ?? ""));
    });
  });
}

/** Check whether per-user Markdown Open With associations are registered (Windows HKCU). */
export async function getFileAssociationStatus(
  platform: NodeJS.Platform = process.platform,
): Promise<FileAssociationStatus> {
  if (platform !== "win32") {
    return {
      supported: false,
      registered: false,
      detail:
        platform === "darwin"
          ? "macOS registers .md file associations automatically from Markora.app."
          : "Run ./install.sh --set-default from the extracted Markora folder to register .md associations on Linux.",
    };
  }

  try {
    await runReg(["query", `HKCU\\Software\\Classes\\${PROG_ID}\\shell\\open\\command`, "/ve"]);
    return {
      supported: true,
      registered: true,
      detail: "Registered for .md, .markdown, .mdown, and .mkd under Windows Open With & Default Apps.",
    };
  } catch {
    return {
      supported: true,
      registered: false,
      detail: "Register Markora for .md files in Windows Open With & Default Apps (current user, no admin required).",
    };
  }
}

/** Register Markora in per-user Windows HKCU Open With & Default Apps (no UAC needed). */
export async function registerWindowsFileAssociations(executablePath: string): Promise<FileAssociationStatus> {
  if (process.platform !== "win32") return getFileAssociationStatus();

  const quotedExe = `"${executablePath}"`;
  const commands: readonly (readonly string[])[] = [
    ["add", `HKCU\\Software\\Classes\\${PROG_ID}`, "/ve", "/t", "REG_SZ", "/d", "Markdown Document", "/f"],
    ["add", `HKCU\\Software\\Classes\\${PROG_ID}\\DefaultIcon`, "/ve", "/t", "REG_SZ", "/d", `${quotedExe},0`, "/f"],
    ["add", `HKCU\\Software\\Classes\\${PROG_ID}\\shell\\open\\command`, "/ve", "/t", "REG_SZ", "/d", `${quotedExe} "%1"`, "/f"],
    ["add", CAPABILITIES_KEY, "/v", "ApplicationName", "/t", "REG_SZ", "/d", "Markora", "/f"],
    ["add", CAPABILITIES_KEY, "/v", "ApplicationDescription", "/t", "REG_SZ", "/d", "A hackable, Typora-style Markdown editor.", "/f"],
    ["add", "HKCU\\Software\\RegisteredApplications", "/v", "Markora", "/t", "REG_SZ", "/d", "Software\\Markora\\Capabilities", "/f"],
    ...MARKDOWN_EXTENSIONS.flatMap((ext): (readonly string[])[] => [
      ["add", `HKCU\\Software\\Classes\\${ext}\\OpenWithProgids`, "/v", PROG_ID, "/t", "REG_NONE", "/d", "", "/f"],
      ["add", `${CAPABILITIES_KEY}\\FileAssociations`, "/v", ext, "/t", "REG_SZ", "/d", PROG_ID, "/f"],
    ]),
  ];

  for (const args of commands) {
    await runReg(args);
  }

  return getFileAssociationStatus();
}

/** Remove per-user Windows HKCU file association entries cleanly. */
export async function unregisterWindowsFileAssociations(): Promise<FileAssociationStatus> {
  if (process.platform !== "win32") return getFileAssociationStatus();

  const removals: readonly (readonly string[])[] = [
    ["delete", `HKCU\\Software\\Classes\\${PROG_ID}`, "/f"],
    ["delete", "HKCU\\Software\\Markora", "/f"],
    ["delete", "HKCU\\Software\\RegisteredApplications", "/v", "Markora", "/f"],
    ...MARKDOWN_EXTENSIONS.map((ext) => [
      "delete",
      `HKCU\\Software\\Classes\\${ext}\\OpenWithProgids`,
      "/v",
      PROG_ID,
      "/f",
    ] as const),
  ];

  for (const args of removals) {
    await runReg(args).catch(() => undefined);
  }

  return getFileAssociationStatus();
}
