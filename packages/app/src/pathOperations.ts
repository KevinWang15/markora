/** Pure path helpers shared by the Electron main process (file operations) and the
 * renderer (keeping open tabs, recents and selection in sync after a move/rename).
 * Paths are native OS paths; both separators are understood. */

const FORBIDDEN_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/u;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/iu;

/** Validate a single file or folder name typed by the user. Returns the trimmed name or
 * null when it is empty, a path, a dot-segment, or invalid on any desktop platform. */
export function validateEntryName(raw: string): string | null {
  const name = raw.trim();
  if (!name || name === "." || name === "..") return null;
  if (FORBIDDEN_NAME_CHARS.test(name) || WINDOWS_RESERVED.test(name)) return null;
  if (/[. ]$/u.test(name)) return null;
  return name;
}

function isSeparator(char: string | undefined) {
  return char === "/" || char === "\\";
}

/** True when `candidate` is `root` itself or lies inside it. */
export function isSameOrInside(root: string, candidate: string): boolean {
  if (candidate === root) return true;
  return candidate.length > root.length && candidate.startsWith(root) && isSeparator(candidate[root.length]);
}

/** Map a path through a move/rename of `from` → `to` (files or whole folders).
 * Returns null when the path is unaffected. */
export function remapMovedPath(path: string, from: string, to: string): string | null {
  if (path === from) return to;
  if (isSameOrInside(from, path)) return to + path.slice(from.length);
  return null;
}

/** Apply a batch of moves to a path, returning the new location (or the original). */
export function applyMoves(path: string, moves: readonly Readonly<{ from: string; to: string }>[]): string {
  for (const move of moves) {
    const mapped = remapMovedPath(path, move.from, move.to);
    if (mapped !== null) return mapped;
  }
  return path;
}

/** Collapse a selection to its top-most entries (a folder already covers its children). */
export function topLevelPaths(paths: readonly string[]): string[] {
  const sorted = [...new Set(paths)].sort((a, b) => a.length - b.length);
  const result: string[] = [];
  for (const path of sorted) {
    if (!result.some(parent => isSameOrInside(parent, path))) result.push(path);
  }
  return result;
}

export function basenameOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return index >= 0 ? trimmed.slice(index + 1) : trimmed;
}

export function dirnameOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (index < 0) return trimmed;
  if (index === 0) return trimmed[0];
  if (index === 2 && /^[A-Za-z]:/u.test(trimmed)) return `${trimmed.slice(0, 2)}\\`;
  return trimmed.slice(0, index);
}

/** Relative path from a workspace root, always with forward slashes. */
export function relativeToRoot(root: string, path: string): string {
  if (!isSameOrInside(root, path)) return path;
  return path.slice(root.length).replace(/^[\\/]+/u, "").replace(/\\/gu, "/");
}
