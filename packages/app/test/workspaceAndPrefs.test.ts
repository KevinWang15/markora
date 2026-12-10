import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import * as fsPromises from "node:fs/promises";
import * as nodePath from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { renderHtmlBlockPreview } from "../src/htmlPreview";
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_KEY,
  readStoredPreferences,
  storePreferences,
} from "../src/preferences";
import {
  buildBrowserWorkspaceTree,
  filterQuickOpenItems,
  normalizeNewMarkdownFileName,
  scanWorkspaceFolder,
  type QuickOpenItem,
} from "../src/workspace";

describe("preferences storage", () => {
  it("persists non-default preferences and safely rejects malformed or blocked storage", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    };

    expect(readStoredPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
    storePreferences({
      ...DEFAULT_PREFERENCES,
      font: "sans",
      width: "wide",
      autoSave: true,
      typewriterMode: true,
      imageMode: "custom-cli",
      imageUploaderCommand: "my-uploader --file {file}",
    }, storage);
    expect(readStoredPreferences(storage)).toEqual({
      ...DEFAULT_PREFERENCES,
      font: "sans",
      width: "wide",
      autoSave: true,
      typewriterMode: true,
      imageMode: "custom-cli",
      imageUploaderCommand: "my-uploader --file {file}",
    });
    storePreferences(DEFAULT_PREFERENCES, storage);
    expect(store.has(PREFERENCES_KEY)).toBe(false);

    store.set(PREFERENCES_KEY, JSON.stringify({
      font: "comic-sans",
      width: 42,
      autoSave: "yes",
      imageMode: "base64",
      imageUploaderCommand: 123,
    }));
    expect(readStoredPreferences(storage)).toEqual(DEFAULT_PREFERENCES);

    expect(readStoredPreferences({ getItem: () => { throw new Error("blocked"); } })).toEqual(DEFAULT_PREFERENCES);
    expect(() => storePreferences({ ...DEFAULT_PREFERENCES, autoSave: true }, {
      setItem: () => { throw new Error("quota"); },
      removeItem: () => {},
    })).not.toThrow();
  });
});

describe("workspace folder scanning and quick open", () => {
  it("scans nested Markdown files while ignoring hidden, node_modules, and assets folders", async () => {
    const root = await mkdtemp(nodePath.join(tmpdir(), "markora-ws-"));
    try {
      await mkdir(nodePath.join(root, "guides"));
      await mkdir(nodePath.join(root, "empty-folder"));
      await mkdir(nodePath.join(root, ".git"));
      await mkdir(nodePath.join(root, "node_modules"));
      await mkdir(nodePath.join(root, "readme.assets"));
      await writeFile(nodePath.join(root, "README.md"), "# Root");
      await writeFile(nodePath.join(root, "image.png"), "binary");
      await writeFile(nodePath.join(root, "guides", "intro.md"), "# Intro");
      await writeFile(nodePath.join(root, ".git", "hidden.md"), "ignore");
      await writeFile(nodePath.join(root, "node_modules", "pkg.md"), "ignore");
      await writeFile(nodePath.join(root, "readme.assets", "note.md"), "ignore");

      const tree = await scanWorkspaceFolder(fsPromises, nodePath, root);
      expect(tree.files.map(file => file.relativePath)).toEqual(["guides/intro.md", "README.md"]);
      expect(tree.nodes.map(node => `${node.kind}:${node.name}`)).toEqual(["folder:empty-folder", "folder:guides", "file:README.md"]);
      expect(tree.truncated).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("builds a tree from browser webkitRelativePath entries", () => {
    const tree = buildBrowserWorkspaceTree([
      { name: "b.md", relativePath: "docs/sub/b.md" },
      { name: "a.md", relativePath: "docs/a.md" },
      { name: "pic.png", relativePath: "docs/pic.png" },
      { name: "secret.md", relativePath: "docs/.hidden/secret.md" },
    ], "docs");
    expect(tree.rootName).toBe("docs");
    expect(tree.files.map(file => file.relativePath)).toEqual(["a.md", "sub/b.md"]);
    expect(tree.nodes.map(node => `${node.kind}:${node.name}`)).toEqual(["folder:sub", "file:a.md"]);
  });

  it("validates new Markdown file names", () => {
    expect(normalizeNewMarkdownFileName("notes")).toBe("notes.md");
    expect(normalizeNewMarkdownFileName("journal.markdown")).toBe("journal.markdown");
    expect(normalizeNewMarkdownFileName("  ")).toBeNull();
    expect(normalizeNewMarkdownFileName("../escape.md")).toBeNull();
    expect(normalizeNewMarkdownFileName("sub/file.md")).toBeNull();
    expect(normalizeNewMarkdownFileName(".hidden")).toBeNull();
  });

  it("ranks prefix, substring, and fuzzy matches for Ctrl+P quick open", () => {
    const items: QuickOpenItem[] = [
      { name: "meeting-notes.md", path: "/w/meeting-notes.md", subtitle: "w", source: "workspace" },
      { name: "quarterly-notes.md", path: "/w/quarterly-notes.md", subtitle: "w", source: "workspace" },
      { name: "notes.md", path: "/w/archive/notes.md", subtitle: "archive", source: "workspace" },
      { name: "roadmap.md", path: "/w/roadmap.md", subtitle: "w", source: "recent" },
    ];
    expect(filterQuickOpenItems(items, "notes").map(item => item.name)).toEqual([
      "notes.md",
      "meeting-notes.md",
      "quarterly-notes.md",
    ]);
    expect(filterQuickOpenItems(items, "qn").map(item => item.name)).toEqual(["quarterly-notes.md"]);
    expect(filterQuickOpenItems(items, "zzz")).toEqual([]);
  });
});

describe("HTML block preview sanitizer", () => {
  it("keeps safe allowlisted markup and strips scripts, handlers, and disallowed tags", () => {
    const fragment = renderHtmlBlockPreview({
      kind: "html-block",
      ownerDocument: document,
      signal: new AbortController().signal,
      source: '<div class="x" onclick="evil()"><p>Safe <strong>text</strong></p><script>alert(1)</script><img src="x" onerror="alert(2)"><table><tr><td colspan="2">ok</td><td colspan="bad">fixed</td></tr></table></div>',
    });
    const host = document.createElement("div");
    host.append(fragment);
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("strong")?.textContent).toBe("text");
    expect(host.querySelector("div")?.hasAttribute("onclick")).toBe(false);
    expect(host.querySelectorAll("td")[0].getAttribute("colspan")).toBe("2");
    expect(host.querySelectorAll("td")[1].hasAttribute("colspan")).toBe(false);
  });
});
