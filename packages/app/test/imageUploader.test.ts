import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseUploaderCommand,
  parseUploaderJsonlLine,
  runCustomImageUploader,
} from "../electron/imageUploader";

describe("parseUploaderCommand", () => {
  it("tokenizes quoted commands, preserves Windows backslashes, and substitutes {file}", () => {
    const parsed = parseUploaderCommand(
      '"C:\\Program Files\\Tools\\up.exe" --bucket "my bucket" --file {file}',
      "C:\\Users\\Alice\\My Pics\\shot 1.png",
      "/home/alice",
    );
    expect(parsed.command).toBe("C:\\Program Files\\Tools\\up.exe");
    expect(parsed.args).toEqual(["--bucket", "my bucket", "--file", "C:\\Users\\Alice\\My Pics\\shot 1.png"]);
  });

  it("appends the file path when {file} is omitted and expands leading ~/", () => {
    const parsed = parseUploaderCommand("~/bin/upload-img --public", "/tmp/pic.png", "/Users/alice");
    expect(parsed.command).toBe(path.join("/Users/alice", "bin/upload-img"));
    expect(parsed.args).toEqual(["--public", "/tmp/pic.png"]);
  });

  it("rejects empty commands and unclosed quotes", () => {
    expect(() => parseUploaderCommand("   ", "/tmp/a.png")).toThrow(/Configure an image uploader command/);
    expect(() => parseUploaderCommand('my-tool "unclosed', "/tmp/a.png")).toThrow(/unclosed quote/);
  });
});

describe("parseUploaderJsonlLine", () => {
  it("parses explicit progress, result, and error JSONL records", () => {
    expect(parseUploaderJsonlLine('{"type":"progress","progress":0.45}')).toEqual({
      kind: "progress",
      progress: 0.45,
    });
    expect(parseUploaderJsonlLine('{"type":"result","url":"https://cdn.example.com/a.png","alt":"Logo","title":"Brand"}')).toEqual({
      kind: "result",
      url: "https://cdn.example.com/a.png",
      alt: "Logo",
      title: "Brand",
    });
    expect(parseUploaderJsonlLine('{"type":"error","message":"Token expired"}')).toEqual({
      kind: "error",
      message: "Token expired",
    });
  });

  it("supports shorthand JSONL forms and ignores non-JSON stdout noise", () => {
    expect(parseUploaderJsonlLine('{"progress":0.75}')).toEqual({ kind: "progress", progress: 0.75 });
    expect(parseUploaderJsonlLine('{"percent":60}')).toEqual({ kind: "progress", progress: 0.6 });
    expect(parseUploaderJsonlLine('{"url":"https://cdn.example.com/b.png"}')).toEqual({
      kind: "result",
      url: "https://cdn.example.com/b.png",
    });
    expect(parseUploaderJsonlLine('{"error":"Quota exceeded"}')).toEqual({
      kind: "error",
      message: "Quota exceeded",
    });
    expect(parseUploaderJsonlLine("Uploading image to bucket...")).toBeNull();
    expect(parseUploaderJsonlLine("")).toBeNull();
    expect(parseUploaderJsonlLine("{not valid json")).toBeNull();
  });
});

describe("runCustomImageUploader", () => {
  it("streams JSONL progress and resolves the final URL, passing path and env vars", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "markora-uploader-"));
    const scriptPath = path.join(dir, "uploader.mjs");
    const imagePath = path.join(dir, "sample image.png");
    const docPath = path.join(dir, "notes.md");
    try {
      await writeFile(imagePath, Buffer.from([137, 80, 78, 71]));
      await writeFile(
        scriptPath,
        [
          'const target = process.argv[2];',
          'console.log("starting upload...");',
          'console.log(JSON.stringify({ type: "progress", progress: 0.25 }));',
          'console.log(JSON.stringify({ type: "progress", progress: 0.8 }));',
          'console.log(JSON.stringify({ type: "result", url: `https://cdn.example.com/${encodeURIComponent(process.env.MARKORA_FILE_NAME)}`, alt: target === process.env.MARKORA_IMAGE_PATH ? "matched" : "mismatch" }));',
        ].join("\n"),
      );

      const updates: number[] = [];
      const result = await runCustomImageUploader({
        commandTemplate: `"${process.execPath}" "${scriptPath}" {file}`,
        filePath: imagePath,
        fileName: "sample image.png",
        documentPath: docPath,
        onProgress: (value) => { updates.push(value); },
      });

      expect(updates).toEqual([0.25, 0.8]);
      expect(result).toEqual({
        url: "https://cdn.example.com/sample%20image.png",
        alt: "matched",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("surfaces explicit JSONL errors, non-zero exit stderr, missing result lines, and AbortSignal cancellation", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "markora-uploader-err-"));
    const imagePath = path.join(dir, "shot.png");
    try {
      await writeFile(imagePath, Buffer.from([137, 80, 78, 71]));

      // Explicit JSONL error
      const jsonlErrScript = path.join(dir, "jsonl-err.mjs");
      await writeFile(jsonlErrScript, 'console.log(JSON.stringify({ type: "error", message: "403 Forbidden" }));');
      await expect(runCustomImageUploader({
        commandTemplate: `"${process.execPath}" "${jsonlErrScript}"`,
        filePath: imagePath,
        fileName: "shot.png",
        documentPath: null,
      })).rejects.toThrow("403 Forbidden");

      // Non-zero exit with stderr
      const exitErrScript = path.join(dir, "exit-err.mjs");
      await writeFile(exitErrScript, 'console.error("network unreachable"); process.exit(2);');
      await expect(runCustomImageUploader({
        commandTemplate: `"${process.execPath}" "${exitErrScript}"`,
        filePath: imagePath,
        fileName: "shot.png",
        documentPath: null,
      })).rejects.toThrow(/exited with code 2.*network unreachable/);

      // Missing JSONL result line
      const emptyScript = path.join(dir, "empty.mjs");
      await writeFile(emptyScript, 'console.log("done!");');
      await expect(runCustomImageUploader({
        commandTemplate: `"${process.execPath}" "${emptyScript}"`,
        filePath: imagePath,
        fileName: "shot.png",
        documentPath: null,
      })).rejects.toThrow(/without a JSONL result line/);

      // AbortSignal cancellation
      const slowScript = path.join(dir, "slow.mjs");
      await writeFile(slowScript, "setTimeout(() => {}, 30000);");
      const abortController = new AbortController();
      const promise = runCustomImageUploader({
        commandTemplate: `"${process.execPath}" "${slowScript}"`,
        filePath: imagePath,
        fileName: "shot.png",
        documentPath: null,
        signal: abortController.signal,
      });
      setTimeout(() => abortController.abort(), 50);
      await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
