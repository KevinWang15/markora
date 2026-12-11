import { MarkdownIt } from "markora/extension-api";
import { documentNameFromPath, extractOpenPath, isMarkdownPath } from "./markdownPath";

export { documentNameFromPath, extractOpenPath, isMarkdownPath };

export type DocumentOutlineItem = Readonly<{
  id: string;
  level: number;
  offset: number;
  position?: number;
  text: string;
}>;

export type RecentDocument = Readonly<{
  name: string;
  path: string;
  touchedAt: number;
}>;

const outlineParser = new MarkdownIt("commonmark");

function findLeadingFrontmatterEndOffset(markdown: string): number {
  const lineBreak = /\r\n|\r|\n/gu;
  const firstMatch = lineBreak.exec(markdown);
  if (!firstMatch) return 0;
  const opener = markdown.slice(0, firstMatch.index).replace(/^\uFEFF/u, "");
  if (!/^---[ \t]*$/u.test(opener)) return 0;

  let pos = firstMatch.index + firstMatch[0].length;
  let hasYamlMappingEntry = false;

  while (pos < markdown.length) {
    lineBreak.lastIndex = pos;
    const match = lineBreak.exec(markdown);
    const lineEnd = match ? match.index : markdown.length;
    const lineText = markdown.slice(pos, lineEnd);
    const nextPos = match ? match.index + match[0].length : markdown.length;

    if (/^(?:---|\.\.\.)[ \t]*$/u.test(lineText)) {
      return hasYamlMappingEntry ? nextPos : 0;
    }
    if (/^(?:[A-Za-z_][A-Za-z0-9_.-]*|["'][^"']+["']):(?:[ \t]|$)/u.test(lineText.trimStart())) {
      hasYamlMappingEntry = true;
    }
    pos = nextPos;
  }

  return 0;
}

export function parseDocumentOutline(markdown: string): readonly DocumentOutlineItem[] {
  const headings: DocumentOutlineItem[] = [];
  const frontmatterEnd = findLeadingFrontmatterEndOffset(markdown);
  const body = frontmatterEnd > 0 ? markdown.slice(frontmatterEnd) : markdown;
  const starts = [frontmatterEnd];
  for (const match of body.matchAll(/\r\n|\r|\n/gu)) {
    starts.push(frontmatterEnd + match.index! + match[0].length);
  }
  const tokens = outlineParser.parse(body, {});
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== "heading_open" || !token.map) continue;
    const inline = tokens[index + 1];
    const text = (inline?.children ?? []).map(child => {
      if (child.type === "text" || child.type === "code_inline" || child.type === "image") return child.content;
      if (child.type === "softbreak" || child.type === "hardbreak") return " ";
      return "";
    }).join("").trim();
    headings.push({ id: `heading-${headings.length + 1}`, level: Number(token.tag.slice(1)), offset: starts[token.map[0]] ?? frontmatterEnd, text });
  }
  return headings;
}

export function countDocumentCharacters(markdown: string) {
  return Array.from(markdown.replace(/\s/gu, "")).length;
}

export function countDocumentWords(markdown: string) {
  const Segmenter = Intl.Segmenter;
  if (Segmenter) {
    const segments = new Segmenter(undefined, { granularity: "word" }).segment(markdown);
    let count = 0;
    for (const segment of segments) {
      if (segment.isWordLike) count += 1;
    }
    return count;
  }

  return markdown.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
}

export function upsertRecentDocument(
  recents: readonly RecentDocument[],
  path: string,
  touchedAt = Date.now(),
  limit = 8,
) {
  const comparablePath = path.toLocaleLowerCase();
  return [
    { name: documentNameFromPath(path), path, touchedAt },
    ...recents.filter((item) => item.path.toLocaleLowerCase() !== comparablePath),
  ].slice(0, limit);
}

export function parseCommandLineArguments(commandLine: string) {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < commandLine.length; index += 1) {
    const character = commandLine[index];
    const next = commandLine[index + 1];
    if (character === "\\" && quote !== "'" && (next === '"' || next === "\\" || /\s/u.test(next ?? ""))) {
      current += next;
      index += 1;
      continue;
    }
    if (quote) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (/\s/u.test(character)) {
      if (current) args.push(current);
      current = "";
      continue;
    }
    current += character;
  }

  if (current) args.push(current);
  return args;
}
