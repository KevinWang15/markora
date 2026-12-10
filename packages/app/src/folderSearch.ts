/** Literal, multi-file text search used by "Search in Folder". Pure: the caller supplies
 * the file list and a reader, so the same logic runs in Electron's main process (disk)
 * and in the browser build (files picked with a folder input). */

export type FolderSearchOptions = Readonly<{
  query: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  /** Stop collecting after this many matching lines in total. */
  maxLines?: number;
}>;

export type FolderSearchLine = Readonly<{
  /** 1-based line number in the file. */
  line: number;
  /** Line preview, cropped around the first match for long lines. */
  text: string;
  /** [start, end) offsets of each match inside `text`. */
  ranges: readonly (readonly [number, number])[];
  /** 0-based occurrence index of this line's first match within the whole file. */
  occurrence: number;
}>;

export type FolderSearchFile = Readonly<{
  path: string;
  relativePath: string;
  name: string;
  matchCount: number;
  lines: readonly FolderSearchLine[];
}>;

export type FolderSearchResult = Readonly<{
  files: readonly FolderSearchFile[];
  totalMatches: number;
  searchedFiles: number;
  truncated: boolean;
}>;

export type SearchableFile = Readonly<{ path: string; relativePath: string; name: string }>;

const PREVIEW_LIMIT = 160;
const PREVIEW_LEAD = 36;

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function buildSearchPattern(options: FolderSearchOptions): RegExp | null {
  const query = options.query;
  if (!query.trim()) return null;
  let source = escapeRegExp(query);
  if (options.wholeWord) source = `(?<![\\p{L}\\p{N}_])${source}(?![\\p{L}\\p{N}_])`;
  return new RegExp(source, options.caseSensitive ? "gu" : "giu");
}

function previewLine(line: string, ranges: [number, number][]): { text: string; ranges: [number, number][] } {
  const normalized = line.replace(/\t/gu, "  ");
  const shift = normalized.length - line.length;
  const adjusted = shift === 0 ? ranges : ranges.map(([start, end]) => {
    const before = line.slice(0, start).split("\t").length - 1;
    const inside = line.slice(start, end).split("\t").length - 1;
    return [start + before, end + before + inside] as [number, number];
  });
  if (normalized.length <= PREVIEW_LIMIT) return { text: normalized, ranges: adjusted };
  const first = adjusted[0]?.[0] ?? 0;
  const start = Math.max(0, Math.min(first - PREVIEW_LEAD, normalized.length - PREVIEW_LIMIT));
  const end = Math.min(normalized.length, start + PREVIEW_LIMIT);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < normalized.length ? "…" : "";
  const offset = prefix.length - start;
  return {
    text: `${prefix}${normalized.slice(start, end)}${suffix}`,
    ranges: adjusted
      .filter(([s, e]) => s >= start && e <= end)
      .map(([s, e]) => [s + offset, e + offset] as [number, number]),
  };
}

export function searchText(text: string, pattern: RegExp, maxLines = Number.POSITIVE_INFINITY) {
  const lines: FolderSearchLine[] = [];
  let count = 0;
  const rows = text.split(/\r?\n/u);
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    pattern.lastIndex = 0;
    const ranges: [number, number][] = [];
    for (let match = pattern.exec(row); match; match = pattern.exec(row)) {
      if (match[0].length === 0) { pattern.lastIndex += 1; continue; }
      ranges.push([match.index, match.index + match[0].length]);
    }
    if (!ranges.length) continue;
    const occurrence = count;
    count += ranges.length;
    if (lines.length < maxLines) {
      const preview = previewLine(row, ranges);
      lines.push({ line: index + 1, text: preview.text, ranges: preview.ranges, occurrence });
    }
  }
  return { lines, count };
}

export async function searchFiles(
  files: readonly SearchableFile[],
  read: (path: string) => Promise<string | null>,
  options: FolderSearchOptions,
): Promise<FolderSearchResult> {
  const pattern = buildSearchPattern(options);
  if (!pattern) return { files: [], totalMatches: 0, searchedFiles: 0, truncated: false };
  const maxLines = options.maxLines ?? 2000;
  const results: FolderSearchFile[] = [];
  let totalMatches = 0;
  let collectedLines = 0;
  let searchedFiles = 0;
  let truncated = false;
  for (const file of files) {
    if (collectedLines >= maxLines) { truncated = true; break; }
    let text: string | null = null;
    try { text = await read(file.path); } catch { text = null; }
    if (text === null) continue;
    searchedFiles += 1;
    const found = searchText(text, pattern, maxLines - collectedLines);
    if (!found.count) continue;
    if (found.lines.length < found.count && collectedLines + found.lines.length >= maxLines) truncated = true;
    totalMatches += found.count;
    collectedLines += found.lines.length;
    results.push({ ...file, matchCount: found.count, lines: found.lines });
  }
  return { files: results, totalMatches, searchedFiles, truncated };
}
