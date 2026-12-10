import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PandocDetectResult, PandocExportFormat } from "./protocol";

const DETECT_TIMEOUT_MS = 5_000;
const EXPORT_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const INPUT_FORMAT = "gfm+tex_math_dollars+footnotes+yaml_metadata_block";

export const PANDOC_FORMAT_META: Readonly<
  Record<PandocExportFormat, Readonly<{ label: string; extension: string; pandocTo: string; filterName: string }>>
> = Object.freeze({
  docx: { label: "Word (.docx)", extension: "docx", pandocTo: "docx", filterName: "Word Document" },
  epub: { label: "EPUB (.epub)", extension: "epub", pandocTo: "epub3", filterName: "EPUB eBook" },
  latex: { label: "LaTeX (.tex)", extension: "tex", pandocTo: "latex", filterName: "LaTeX Document" },
});

function expandHome(value: string, homeDir: string): string {
  if (value === "~") return homeDir;
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(homeDir, value.slice(2));
  }
  return value;
}

/** Safely tokenize optional CLI flags without invoking a shell. */
export function tokenizeCliArgs(raw: string): readonly string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let started = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    const next = trimmed[i + 1];
    if (quote === '"') {
      if (ch === "\\" && (next === '"' || next === "\\")) {
        current += next;
        i += 1;
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/u.test(ch)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += ch;
    started = true;
  }

  if (quote !== null) {
    throw new Error("Pandoc extra arguments contain an unterminated quote.");
  }
  if (started) tokens.push(current);
  return tokens;
}

/** Return ordered candidate Pandoc binary paths for auto-detection. */
export function findPandocCandidates(
  customPath?: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir = os.homedir(),
): readonly string[] {
  const custom = customPath?.trim();
  if (custom) return [expandHome(custom, homeDir)];

  const candidates: string[] = [platform === "win32" ? "pandoc.exe" : "pandoc"];
  if (platform === "darwin") {
    candidates.push("/opt/homebrew/bin/pandoc", "/usr/local/bin/pandoc", path.join(homeDir, ".local", "bin", "pandoc"));
  } else if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    const programFiles = env.ProgramFiles || "C:\\Program Files";
    candidates.push(
      path.join(localAppData, "Pandoc", "pandoc.exe"),
      path.join(programFiles, "Pandoc", "pandoc.exe"),
    );
  } else {
    candidates.push("/usr/bin/pandoc", "/usr/local/bin/pandoc", path.join(homeDir, ".local", "bin", "pandoc"));
  }
  return [...new Set(candidates)];
}

function execFilePromise(
  file: string,
  args: readonly string[],
  options: Readonly<{ cwd?: string; timeout: number }>,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      {
        cwd: options.cwd,
        timeout: options.timeout,
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = stderr?.trim() || error.message;
          reject(new Error(detail));
          return;
        }
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      },
    );
  });
}

/** Parse version number from `pandoc --version` stdout. */
export function parsePandocVersion(stdout: string): string | null {
  const firstLine = stdout.split(/\r?\n/u)[0]?.trim() ?? "";
  const match = firstLine.match(/pandoc(?:\.exe)?\s+([0-9]+(?:\.[0-9]+)*)/iu);
  return match ? match[1] : null;
}

/** Detect an installed Pandoc executable and return its version. */
export async function detectPandoc(customPath?: string): Promise<PandocDetectResult> {
  const candidates = findPandocCandidates(customPath);
  const explicit = Boolean(customPath?.trim());

  for (const candidate of candidates) {
    // Skip absolute fallback paths that do not exist on disk to keep detection instant.
    if (!explicit && path.isAbsolute(candidate) && !existsSync(candidate)) continue;
    try {
      const { stdout } = await execFilePromise(candidate, ["--version"], { timeout: DETECT_TIMEOUT_MS });
      const version = parsePandocVersion(stdout) ?? "unknown";
      return { available: true, path: candidate, version };
    } catch (cause) {
      if (explicit) {
        return {
          available: false,
          error: `Could not run Pandoc at "${candidate}": ${cause instanceof Error ? cause.message : String(cause)}`,
        };
      }
    }
  }

  return {
    available: false,
    error: "Pandoc was not found on your system. Install Pandoc or set its executable path in Preferences.",
  };
}

/** Build the Pandoc argv array for exporting Markdown to DOCX, EPUB, or LaTeX. */
export function buildPandocArgs(options: Readonly<{
  format: PandocExportFormat;
  inputPath: string;
  outputPath: string;
  title: string;
  documentDir?: string | null;
  extraArgs?: string;
}>): readonly string[] {
  const meta = PANDOC_FORMAT_META[options.format];
  const args: string[] = [
    `--from=${INPUT_FORMAT}`,
    `--to=${meta.pandocTo}`,
    "--standalone",
  ];

  if (options.format === "epub" && options.title.trim()) {
    args.push("--metadata", `title=${options.title.trim()}`);
  }
  if (options.documentDir) {
    args.push(`--resource-path=${options.documentDir}`);
  }
  if (options.extraArgs?.trim()) {
    args.push(...tokenizeCliArgs(options.extraArgs));
  }
  args.push("-o", options.outputPath, options.inputPath);
  return args;
}

/** Run Pandoc to export `markdown` into `outputPath` cleanly using a temporary input file. */
export async function runPandocExport(options: Readonly<{
  format: PandocExportFormat;
  markdown: string;
  outputPath: string;
  title: string;
  documentPath: string | null;
  customPath?: string;
  extraArgs?: string;
}>): Promise<Readonly<{ pandocPath: string; pandocVersion: string }>> {
  const detected = await detectPandoc(options.customPath);
  if (!detected.available) {
    throw new Error(detected.error);
  }

  const documentDir = options.documentPath ? path.dirname(options.documentPath) : null;
  const tempInputPath = path.join(os.tmpdir(), `markora-pandoc-${crypto.randomUUID()}.md`);
  await fs.writeFile(tempInputPath, options.markdown, "utf8");

  try {
    const args = buildPandocArgs({
      format: options.format,
      inputPath: tempInputPath,
      outputPath: options.outputPath,
      title: options.title,
      documentDir,
      extraArgs: options.extraArgs,
    });
    await execFilePromise(detected.path, args, {
      cwd: documentDir && existsSync(documentDir) ? documentDir : os.tmpdir(),
      timeout: EXPORT_TIMEOUT_MS,
    });
    return { pandocPath: detected.path, pandocVersion: detected.version };
  } finally {
    await fs.rm(tempInputPath, { force: true }).catch(() => undefined);
  }
}
