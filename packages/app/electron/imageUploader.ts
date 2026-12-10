import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type UploaderJsonlEvent =
  | Readonly<{ kind: "progress"; progress: number; message?: string }>
  | Readonly<{ kind: "result"; url: string; alt?: string; title?: string }>
  | Readonly<{ kind: "error"; message: string }>;

export type CustomUploaderResult = Readonly<{
  url: string;
  alt?: string;
  title?: string;
}>;

export type RunCustomUploaderOptions = Readonly<{
  commandTemplate: string;
  filePath: string;
  fileName: string;
  documentPath: string | null;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}>;

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_STDERR_BYTES = 8192;

function expandHome(token: string, homeDir: string): string {
  if (token === "~") return homeDir;
  if (token.startsWith("~/") || token.startsWith("~\\")) {
    return path.join(homeDir, token.slice(2));
  }
  return token;
}

/**
 * Tokenize a CLI command template into `[executable, ...args]`, respecting
 * single and double quotes while preserving Windows backslashes in paths.
 * Replaces `{file}` occurrences with `filePath`; if `{file}` is absent,
 * appends `filePath` as the final argument.
 */
export function parseUploaderCommand(
  template: string,
  filePath: string,
  homeDir = os.homedir(),
): Readonly<{ command: string; args: readonly string[] }> {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let tokenStarted = false;

  for (let i = 0; i < template.length; i += 1) {
    const ch = template[i];
    const next = template[i + 1];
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
      tokenStarted = true;
      continue;
    }
    if (/\s/u.test(ch)) {
      if (tokenStarted) {
        tokens.push(current);
        current = "";
        tokenStarted = false;
      }
      continue;
    }
    current += ch;
    tokenStarted = true;
  }

  if (quote !== null) {
    throw new Error("Image uploader command has an unclosed quote.");
  }
  if (tokenStarted) {
    tokens.push(current);
  }
  if (tokens.length === 0) {
    throw new Error("Configure an image uploader command in Preferences → Images.");
  }

  let usedPlaceholder = false;
  const expanded = tokens.map((token) => {
    if (token.includes("{file}")) {
      usedPlaceholder = true;
      return expandHome(token.replaceAll("{file}", filePath), homeDir);
    }
    return expandHome(token, homeDir);
  });

  const [command, ...args] = expanded;
  if (!usedPlaceholder) {
    args.push(filePath);
  }
  return Object.freeze({ command, args: Object.freeze(args) });
}

function normalizeProgress(raw: unknown, isPercent: boolean): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  const normalized = isPercent || (raw > 1 && raw <= 100) ? raw / 100 : raw;
  return Math.max(0, Math.min(1, normalized));
}

/**
 * Parse one JSONL stdout line from a custom image uploader CLI.
 *
 * Protocol (one JSON object per line on stdout):
 * - Progress (optional): `{"type":"progress","progress":0.45}` (or shorthand `{"progress":0.45}`)
 * - Final URL (required): `{"type":"result","url":"https://...","alt":"...","title":"..."}` (or shorthand `{"url":"https://..."}`)
 * - Error (optional): `{"type":"error","message":"..."}` (or shorthand `{"error":"..."}`)
 *
 * Non-JSON lines are ignored so diagnostic logs do not break uploads.
 */
export function parseUploaderJsonlLine(line: string): UploaderJsonlEvent | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type.toLowerCase() : undefined;

  if (type === "error" || (type === undefined && typeof record.error === "string")) {
    const rawMessage = typeof record.message === "string"
      ? record.message
      : typeof record.error === "string"
        ? record.error
        : "Image upload failed.";
    return Object.freeze({ kind: "error", message: rawMessage.trim() || "Image upload failed." });
  }

  if (type === "result" || (type === undefined && typeof record.url === "string")) {
    if (typeof record.url !== "string" || !record.url.trim()) return null;
    const alt = typeof record.alt === "string" && record.alt.trim() ? record.alt.trim() : undefined;
    const title = typeof record.title === "string" && record.title.trim() ? record.title.trim() : undefined;
    return Object.freeze({
      kind: "result",
      url: record.url.trim(),
      ...(alt ? { alt } : {}),
      ...(title ? { title } : {}),
    });
  }

  if (
    type === "progress"
    || (type === undefined && (typeof record.progress === "number" || typeof record.percent === "number"))
  ) {
    const progress = typeof record.progress === "number"
      ? normalizeProgress(record.progress, false)
      : normalizeProgress(record.percent, true);
    if (progress === null) return null;
    const message = typeof record.message === "string" && record.message.trim() ? record.message.trim() : undefined;
    return Object.freeze({ kind: "progress", progress, ...(message ? { message } : {}) });
  }

  return null;
}

function quoteWindowsCmdArg(arg: string): string {
  const escaped = arg
    .replace(/(\\*)"/gu, '$1$1\\"')
    .replace(/(\\+)$/u, "$1$1")
    .replace(/%/gu, "%%");
  return `"${escaped}"`;
}

function resolveWindowsBatchCommand(command: string): string | null {
  if (process.platform !== "win32") return null;
  if (/\.(?:cmd|bat)$/iu.test(command)) return command;
  // If the command has no explicit extension, check PATH for .exe/.com first;
  // only fall back to .cmd/.bat if no native executable is found.
  if (path.extname(command)) return null;
  const searchDirs = /[\\/]/u.test(command)
    ? [""]
    : (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of searchDirs) {
    const base = dir ? path.join(dir, command) : command;
    if (existsSync(`${base}.exe`) || existsSync(`${base}.com`)) return null;
    if (existsSync(`${base}.cmd`)) return `${base}.cmd`;
    if (existsSync(`${base}.bat`)) return `${base}.bat`;
  }
  return null;
}

export async function runCustomImageUploader(options: RunCustomUploaderOptions): Promise<CustomUploaderResult> {
  const {
    commandTemplate,
    filePath,
    fileName,
    documentPath,
    onProgress,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  if (signal?.aborted) {
    throw new DOMException("Image upload cancelled.", "AbortError");
  }

  const { command, args } = parseUploaderCommand(commandTemplate, filePath);
  const windowsBatchCommand = resolveWindowsBatchCommand(command);
  const cwd = documentPath ? path.dirname(documentPath) : path.dirname(filePath);

  return await new Promise<CustomUploaderResult>((resolve, reject) => {
    const spawnEnv = {
      ...process.env,
      MARKORA_IMAGE_PATH: filePath,
      MARKORA_FILE_NAME: fileName,
      MARKORA_DOCUMENT_PATH: documentPath ?? "",
    };
    const child = windowsBatchCommand
      ? spawn(
          process.env.ComSpec || "cmd.exe",
          ["/d", "/s", "/c", `"${[windowsBatchCommand, ...args].map(quoteWindowsCmdArg).join(" ")}"`],
          {
            cwd,
            windowsVerbatimArguments: true,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
            env: spawnEnv,
          },
        )
      : spawn(command, [...args], {
          cwd,
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          env: spawnEnv,
        });

    let stdoutBuffer = "";
    let stderrText = "";
    let finalResult: CustomUploaderResult | null = null;
    let reportedError: string | null = null;
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };

    const finish = (outcome: { ok: true; value: CustomUploaderResult } | { ok: false; error: Error }) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (outcome.ok) resolve(outcome.value);
      else reject(outcome.error);
    };

    const killChild = () => {
      try {
        if (!child.killed) child.kill();
      } catch {
        // Ignore termination races.
      }
    };

    const onAbort = () => {
      killChild();
      finish({ ok: false, error: new DOMException("Image upload cancelled.", "AbortError") });
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      killChild();
      finish({ ok: false, error: new Error(`Image uploader timed out after ${Math.round(timeoutMs / 1000)}s.`) });
    }, timeoutMs);

    const handleLine = (line: string) => {
      const event = parseUploaderJsonlLine(line);
      if (!event) return;
      if (event.kind === "progress") {
        onProgress?.(event.progress);
      } else if (event.kind === "result") {
        finalResult = { url: event.url, ...(event.alt ? { alt: event.alt } : {}), ...(event.title ? { title: event.title } : {}) };
      } else if (event.kind === "error") {
        reportedError = event.message;
      }
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      let newlineIndex = stdoutBuffer.indexOf("\n");
      while (newlineIndex >= 0) {
        const line = stdoutBuffer.slice(0, newlineIndex);
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        handleLine(line);
        newlineIndex = stdoutBuffer.indexOf("\n");
      }
    });

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      if (stderrText.length < MAX_STDERR_BYTES) {
        stderrText += chunk.slice(0, MAX_STDERR_BYTES - stderrText.length);
      }
    });

    child.on("error", (cause) => {
      const code = (cause as NodeJS.ErrnoException).code;
      const message = code === "ENOENT"
        ? `Image uploader command not found: "${command}".`
        : `Failed to start image uploader: ${cause.message}`;
      finish({ ok: false, error: new Error(message) });
    });

    child.on("close", (code, exitSignal) => {
      if (stdoutBuffer.trim()) {
        handleLine(stdoutBuffer);
        stdoutBuffer = "";
      }
      if (reportedError) {
        finish({ ok: false, error: new Error(reportedError) });
        return;
      }
      if (code !== 0) {
        const detail = stderrText.trim();
        const fallback = exitSignal
          ? `Image uploader terminated by signal ${exitSignal}.`
          : `Image uploader exited with code ${code ?? "unknown"}.`;
        finish({ ok: false, error: new Error(detail ? `${fallback} ${detail}` : fallback) });
        return;
      }
      if (!finalResult) {
        finish({
          ok: false,
          error: new Error('Image uploader exited without a JSONL result line (expected {"type":"result","url":"https://..."}).'),
        });
        return;
      }
      finish({ ok: true, value: finalResult });
    });
  });
}
