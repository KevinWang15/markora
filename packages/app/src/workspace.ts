import { isMarkdownPath } from "./markdownPath";
import type { FileSystem, PathModule } from "./persistence";

export type WorkspaceFileNode = Readonly<{
  kind: "file";
  name: string;
  path: string;
  relativePath: string;
}>;

export type WorkspaceFolderNode = Readonly<{
  kind: "folder";
  name: string;
  path: string;
  relativePath: string;
  children: readonly WorkspaceNode[];
}>;

export type WorkspaceNode = WorkspaceFileNode | WorkspaceFolderNode;

export type WorkspaceTree = Readonly<{
  rootPath: string;
  rootName: string;
  nodes: readonly WorkspaceNode[];
  files: readonly WorkspaceFileNode[];
  truncated: boolean;
}>;

const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", ".hg", ".svn", "dist", "build", "release"]);
const MAX_DEPTH = 6;
const MAX_ENTRIES = 1500;

function compareNames(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function shouldSkipDirectory(name: string) {
  return name.startsWith(".") || name.endsWith(".assets") || SKIPPED_DIRECTORIES.has(name);
}

/** Walk a folder for Markdown files, skipping hidden/build/asset directories. */
export async function scanWorkspaceFolder(
  fs: FileSystem,
  path: PathModule,
  rootPath: string,
): Promise<WorkspaceTree> {
  const files: WorkspaceFileNode[] = [];
  let visited = 0;
  let truncated = false;

  async function walk(directory: string, relativeBase: string, depth: number): Promise<{ nodes: WorkspaceNode[]; empty: boolean }> {
    if (depth > MAX_DEPTH || visited >= MAX_ENTRIES) {
      truncated = true;
      return { nodes: [], empty: false };
    }
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      return { nodes: [], empty: false };
    }
    // A folder with nothing visible in it (for example one just created from the tree)
    // is kept so it can be used as a drop/creation target; folders holding only
    // non-Markdown files stay hidden to keep the tree focused on documents.
    const empty = !entries.some(entry => !entry.name.startsWith("."));

    const folders: WorkspaceFolderNode[] = [];
    const markdownFiles: WorkspaceFileNode[] = [];
    for (const entry of entries) {
      if (visited >= MAX_ENTRIES) {
        truncated = true;
        break;
      }
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(directory, entry.name);
      const relativePath = relativeBase ? `${relativeBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (shouldSkipDirectory(entry.name)) continue;
        visited += 1;
        const child = await walk(fullPath, relativePath, depth + 1);
        if (child.nodes.length > 0 || child.empty) {
          folders.push({ kind: "folder", name: entry.name, path: fullPath, relativePath, children: child.nodes });
        }
      } else if (entry.isFile() && isMarkdownPath(entry.name)) {
        visited += 1;
        const node: WorkspaceFileNode = { kind: "file", name: entry.name, path: fullPath, relativePath };
        markdownFiles.push(node);
        files.push(node);
      }
    }
    folders.sort((a, b) => compareNames(a.name, b.name));
    markdownFiles.sort((a, b) => compareNames(a.name, b.name));
    return { nodes: [...folders, ...markdownFiles], empty };
  }

  const { nodes } = await walk(rootPath, "", 0);
  files.sort((a, b) => compareNames(a.relativePath, b.relativePath));
  const rootName = path.basename(rootPath) || rootPath;
  return { rootPath, rootName, nodes, files, truncated };
}

/** Build a WorkspaceTree from browser FileList entries (webkitdirectory). */
export function buildBrowserWorkspaceTree(
  fileList: readonly { name: string; relativePath: string }[],
  rootName: string,
): WorkspaceTree {
  type FolderBucket = { name: string; path: string; relativePath: string; folders: Map<string, FolderBucket>; files: WorkspaceFileNode[] };
  const root: FolderBucket = { name: rootName, path: rootName, relativePath: "", folders: new Map(), files: [] };
  const flatFiles: WorkspaceFileNode[] = [];

  for (const item of fileList) {
    const clean = item.relativePath.replace(/^\/+|\/+$/gu, "");
    const parts = clean.split("/").filter(Boolean);
    // Strip the leading root directory name reported by webkitRelativePath.
    const inner = parts.length > 1 && parts[0] === rootName ? parts.slice(1) : parts;
    if (!inner.length || inner.some(part => part.startsWith(".") || shouldSkipDirectory(part))) continue;
    const fileName = inner[inner.length - 1];
    if (!isMarkdownPath(fileName)) continue;

    let bucket = root;
    for (let i = 0; i < inner.length - 1; i++) {
      const seg = inner[i];
      const rel = inner.slice(0, i + 1).join("/");
      let child = bucket.folders.get(seg);
      if (!child) {
        child = { name: seg, path: `${rootName}/${rel}`, relativePath: rel, folders: new Map(), files: [] };
        bucket.folders.set(seg, child);
      }
      bucket = child;
    }
    const relativePath = inner.join("/");
    const fileNode: WorkspaceFileNode = { kind: "file", name: fileName, path: item.relativePath, relativePath };
    bucket.files.push(fileNode);
    flatFiles.push(fileNode);
  }

  function finalize(bucket: FolderBucket): WorkspaceNode[] {
    const folders: WorkspaceFolderNode[] = [...bucket.folders.values()]
      .sort((a, b) => compareNames(a.name, b.name))
      .map(child => ({ kind: "folder" as const, name: child.name, path: child.path, relativePath: child.relativePath, children: finalize(child) }))
      .filter(folder => folder.children.length > 0);
    const files = [...bucket.files].sort((a, b) => compareNames(a.name, b.name));
    return [...folders, ...files];
  }

  flatFiles.sort((a, b) => compareNames(a.relativePath, b.relativePath));
  return { rootPath: rootName, rootName, nodes: finalize(root), files: flatFiles, truncated: false };
}

/** Normalize a new filename entered by the user; rejects path traversal. */
export function normalizeNewMarkdownFileName(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("/") || trimmed.includes("\\") || trimmed === "." || trimmed === ".." || trimmed.startsWith(".")) {
    return null;
  }
  return isMarkdownPath(trimmed) ? trimmed : `${trimmed}.md`;
}

export type QuickOpenItem = Readonly<{
  name: string;
  path: string;
  subtitle: string;
  source: "workspace" | "recent";
}>;

/** Score a candidate against a query for Ctrl+P Quick Open (higher is better, -1 = no match). */
export function scoreQuickOpenMatch(item: QuickOpenItem, rawQuery: string): number {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return item.source === "workspace" ? 1 : 0;

  const name = item.name.toLowerCase();
  const full = `${item.subtitle}/${item.name}`.toLowerCase();

  if (name === query) return 1000;
  if (name.startsWith(query)) return 800 - name.length;
  const nameIndex = name.indexOf(query);
  if (nameIndex >= 0) return 600 - nameIndex * 2 - name.length;
  const fullIndex = full.indexOf(query);
  if (fullIndex >= 0) return 400 - fullIndex;

  // Subsequence fuzzy match across name first, then full path.
  let qi = 0;
  let score = 200;
  let lastMatch = -1;
  for (let i = 0; i < full.length && qi < query.length; i++) {
    if (full[i] === query[qi]) {
      if (lastMatch === i - 1) score += 10;
      else if (i === 0 || full[i - 1] === "/" || full[i - 1] === "-" || full[i - 1] === "_") score += 6;
      lastMatch = i;
      qi += 1;
    }
  }
  return qi === query.length ? score : -1;
}

export function filterQuickOpenItems(items: readonly QuickOpenItem[], query: string, limit = 40): readonly QuickOpenItem[] {
  const scored: { item: QuickOpenItem; score: number }[] = [];
  for (const item of items) {
    const score = scoreQuickOpenMatch(item, query);
    if (score >= 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || compareNames(a.item.name, b.item.name));
  return scored.slice(0, limit).map(entry => entry.item);
}
