import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPandocArgs,
  detectPandoc,
  findPandocCandidates,
  parsePandocVersion,
  runPandocExport,
  tokenizeCliArgs,
} from "../electron/pandocExport";

const tempDirs: string[] = [];

async function makeTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "markora-pandoc-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("pandoc export helpers", () => {
  it("tokenizes optional CLI args safely without a shell", () => {
    expect(tokenizeCliArgs("")).toEqual([]);
    expect(tokenizeCliArgs(`--toc --metadata "author=Ada Lovelace" '--template=my file.tex'`)).toEqual([
      "--toc",
      "--metadata",
      "author=Ada Lovelace",
      "--template=my file.tex",
    ]);
    expect(() => tokenizeCliArgs('--metadata "unterminated')).toThrow(/unterminated quote/iu);
  });

  it("parses pandoc --version stdout and resolves platform candidates", () => {
    expect(parsePandocVersion("pandoc 3.6.2\nFeatures: +server +lua\n")).toBe("3.6.2");
    expect(parsePandocVersion("pandoc.exe 3.1.9\r\nCopyright...")).toBe("3.1.9");
    expect(parsePandocVersion("not pandoc")).toBeNull();

    expect(findPandocCandidates("~/bin/pandoc", "linux", {}, "/home/ada")).toEqual(["/home/ada/bin/pandoc"]);
    expect(findPandocCandidates(undefined, "darwin", {}, "/Users/ada")).toContain("/opt/homebrew/bin/pandoc");
    expect(findPandocCandidates(undefined, "win32", { LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local" }, "C:\\Users\\ada"))
      .toContain("C:\\Users\\ada\\AppData\\Local/Pandoc/pandoc.exe".replace(/\//g, path.sep));
  });

  it("builds arguments for docx, epub, and latex with resource-path and extra args", () => {
    const docx = buildPandocArgs({
      format: "docx",
      inputPath: "/tmp/in.md",
      outputPath: "/out/report.docx",
      title: "Report",
      documentDir: "/docs",
      extraArgs: "--toc --number-sections",
    });
    expect(docx).toEqual([
      "--from=gfm+tex_math_dollars+footnotes+yaml_metadata_block",
      "--to=docx",
      "--standalone",
      "--resource-path=/docs",
      "--toc",
      "--number-sections",
      "-o",
      "/out/report.docx",
      "/tmp/in.md",
    ]);

    const epub = buildPandocArgs({
      format: "epub",
      inputPath: "/tmp/in.md",
      outputPath: "/out/book.epub",
      title: "My Book",
    });
    expect(epub).toContain("--to=epub3");
    expect(epub).toContain("title=My Book");
  });

  it("detects and runs a custom pandoc executable end-to-end and cleans temp files", async () => {
    const dir = await makeTempDir();
    const mockPandoc = path.join(dir, "mock-pandoc");
    const script = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("pandoc 3.6.4");
  process.exit(0);
}
const outIndex = args.indexOf("-o");
const outFile = args[outIndex + 1];
const inFile = args[args.length - 1];
const md = fs.readFileSync(inFile, "utf8");
fs.writeFileSync(outFile, JSON.stringify({ args, md }), "utf8");
`;
    await fs.writeFile(mockPandoc, script, { mode: 0o755 });

    const detected = await detectPandoc(mockPandoc);
    expect(detected).toEqual({ available: true, path: mockPandoc, version: "3.6.4" });

    const outputPath = path.join(dir, "notes.docx");
    const docPath = path.join(dir, "notes.md");
    await fs.writeFile(docPath, "# Hello\n", "utf8");

    const info = await runPandocExport({
      format: "docx",
      markdown: "# Hello Pandoc\n\nBody text.",
      outputPath,
      title: "notes",
      documentPath: docPath,
      customPath: mockPandoc,
      extraArgs: "--toc",
    });
    expect(info.pandocVersion).toBe("3.6.4");

    const written = JSON.parse(await fs.readFile(outputPath, "utf8")) as { args: string[]; md: string };
    expect(written.md).toBe("# Hello Pandoc\n\nBody text.");
    expect(written.args).toContain("--to=docx");
    expect(written.args).toContain(`--resource-path=${dir}`);
    expect(written.args).toContain("--toc");
    // Temp markdown file must be cleaned up after export.
    const tempInputPath = written.args[written.args.length - 1];
    await expect(fs.access(tempInputPath)).rejects.toThrow();
  });
});
