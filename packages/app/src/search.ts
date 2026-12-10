import type { Node as MarkdownNode } from "markora/extension-api";
export type SearchOptions = Readonly<{ query: string; caseSensitive: boolean; wholeWord: boolean }>;
export type SearchMatch = Readonly<{ from: number; to: number }>;
export type SearchResults = Readonly<{ matches: readonly SearchMatch[]; truncated: boolean }>;
export const SEARCH_LIMIT = 10_000;
const wordEnd = /[\p{L}\p{N}\p{M}_]$/u;
const wordStart = /^[\p{L}\p{N}\p{M}_]/u;

function compileSearchPattern(options: SearchOptions): RegExp | null {
  if (!options.query || options.query.includes("\0")) return null;
  const escaped = options.query.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(escaped, options.caseSensitive ? "gu" : "giu");
}

function collectPatternMatches(
  text: string,
  pattern: RegExp,
  wholeWord: boolean,
  offset: number,
  limit: number,
  matches: SearchMatch[],
): boolean {
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const from = match.index;
    const length = match[0].length;
    const to = from + length;
    if (length === 0) {
      pattern.lastIndex += 1;
      continue;
    }
    if (
      wholeWord
      && (wordEnd.test(text.slice(Math.max(0, from - 2), from)) || wordStart.test(text.slice(to, to + 2)))
    ) {
      continue;
    }
    if (matches.length === limit) return true;
    matches.push({ from: from + offset, to: to + offset });
  }
  return false;
}

export function findTextMatches(text: string, options: SearchOptions, offset = 0, limit = SEARCH_LIMIT): SearchResults {
  const matches: SearchMatch[] = [];
  const pattern = compileSearchPattern(options);
  if (!pattern) return { matches, truncated: false };
  const truncated = collectPatternMatches(text, pattern, options.wholeWord, offset, limit, matches);
  return { matches, truncated };
}

/** Inline mark boundaries remain searchable; block and atom boundaries do not. */
export function findRichMatches(doc: MarkdownNode, options: SearchOptions): SearchResults {
  const matches: SearchMatch[] = [];
  const pattern = compileSearchPattern(options);
  if (!pattern) return { matches, truncated: false };
  let truncated = false;
  const wholeWord = options.wholeWord;
  const needleLower = options.caseSensitive ? options.query : options.query.toLowerCase();
  const caseSensitive = options.caseSensitive;
  doc.descendants((node, position) => {
    if (truncated) return false;
    if (!node.isTextblock) return true;
    if (node.content.size === 0) return false;
    let text = "";
    if (node.childCount === 1 && node.firstChild?.isText) {
      text = node.firstChild.text ?? "";
    } else {
      node.forEach(child => { text += child.isText ? child.text : "\0".repeat(child.nodeSize); });
    }
    if (caseSensitive ? !text.includes(needleLower) : !text.toLowerCase().includes(needleLower)) {
      return false;
    }
    truncated = collectPatternMatches(text, pattern, wholeWord, position + 1, SEARCH_LIMIT, matches);
    return false;
  });
  return { matches, truncated };
}
