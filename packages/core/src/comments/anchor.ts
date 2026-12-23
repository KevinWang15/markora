import type { Node as ProseMirrorNode } from "prosemirror-model";
import {
  HIGHLIGHT_COLOR_PRESETS,
  type CommentQuote,
  type CommentThread,
  type HighlightColor,
  type HighlightColorPreset,
  type HighlightSegment,
  type OverlappingHighlightPolicy,
} from "./types";

export const DEFAULT_QUOTE_CONTEXT_CHARS = 128;

const PRESET_SET = new Set<string>(HIGHLIGHT_COLOR_PRESETS);
const SAFE_HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const SAFE_RGB_RE = /^rgba?\(\s*(?:\d+(?:\.\d+)?%?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%?)(?:\s*(?:,|\/)\s*(?:\d+(?:\.\d+)?%?|\.\d+))?\s*\)$/i;
const SAFE_HSL_RE = /^hsla?\(\s*(?:\d+(?:\.\d+)?(?:deg)?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%)(?:\s*(?:,|\/)\s*(?:\d+(?:\.\d+)?%?|\.\d+))?\s*\)$/i;

/**
 * Validate a highlight color (built-in preset or safe CSS color) so untrusted
 * remote or persisted thread data can never inject arbitrary inline CSS.
 */
export function sanitizeHighlightColor(
  raw: unknown,
  fallback: HighlightColor = "yellow",
): HighlightColor {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return fallback;
  const lower = trimmed.toLowerCase();
  if (PRESET_SET.has(lower)) return lower as HighlightColorPreset;
  if (SAFE_HEX_RE.test(trimmed) || SAFE_RGB_RE.test(trimmed) || SAFE_HSL_RE.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

export function isHighlightColorPreset(color: string): color is HighlightColorPreset {
  return PRESET_SET.has(color.trim().toLowerCase());
}

/** Normalize text identically to `@notelix/web-marker` (strip whitespace, lowercase). */
export function normalizeQuoteText(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/** Slice a string without splitting UTF-16 surrogate pairs at either boundary. */
function safeSlice(str: string, start: number, end: number): string {
  let s = Math.max(0, Math.min(str.length, start));
  let e = Math.max(s, Math.min(str.length, end));
  if (s > 0 && s < str.length && isLowSurrogate(str.charCodeAt(s)) && isHighSurrogate(str.charCodeAt(s - 1))) {
    s += 1;
  }
  if (e > s && e < str.length && isLowSurrogate(str.charCodeAt(e)) && isHighSurrogate(str.charCodeAt(e - 1))) {
    e -= 1;
  }
  return str.slice(s, e);
}

export type DocTextIndex = Readonly<{
  /** Raw document text with `\n` between distinct textblocks. */
  rawText: string;
  /** Parallel ProseMirror start position for each character in `rawText` (-1 for synthetic `\n`). */
  rawPmStart: readonly number[];
  /** Parallel ProseMirror end position for each character in `rawText` (-1 for synthetic `\n`). */
  rawPmEnd: readonly number[];
  /** Whitespace-stripped lowercase text (exact `web-marker` normalization). */
  normText: string;
  /** ProseMirror start pos of each UTF-16 code unit in `normText`. */
  normPmStart: readonly number[];
  /** ProseMirror end pos of each UTF-16 code unit in `normText`. */
  normPmEnd: readonly number[];
  /** Raw text character index corresponding to each UTF-16 code unit in `normText`. */
  normRawIndex: readonly number[];
}>;

/**
 * Build a flat character-level mapping between a ProseMirror document's linear
 * text (or a sub-range `[rangeFrom, rangeTo]`) and exact ProseMirror positions.
 * Skips non-text atoms/chrome cleanly and keeps UTF-16 case-folding expansions
 * (such as `İ` -> `i\u0307`) strictly aligned 1:1 with `normText` indices.
 */
export function buildDocTextIndex(
  doc: ProseMirrorNode,
  range?: Readonly<{ from: number; to: number }>,
): DocTextIndex {
  const boundFrom = range ? Math.max(0, Math.min(doc.content.size, range.from)) : 0;
  const boundTo = range ? Math.max(boundFrom, Math.min(doc.content.size, range.to)) : doc.content.size;

  const rawChars: string[] = [];
  const rawPmStart: number[] = [];
  const rawPmEnd: number[] = [];
  const normChars: string[] = [];
  const normPmStart: number[] = [];
  const normPmEnd: number[] = [];
  const normRawIndex: number[] = [];

  let seenTextblock = false;

  const visit = (node: ProseMirrorNode, pos: number): boolean => {
    if (node.isTextblock) {
      if (seenTextblock && rawChars.length > 0) {
        rawChars.push("\n");
        rawPmStart.push(-1);
        rawPmEnd.push(-1);
      }
      seenTextblock = true;
      return true;
    }

    if (node.isText && node.text) {
      const text = node.text;
      const startOffset = Math.max(0, boundFrom - pos);
      const endOffset = Math.min(text.length, boundTo - pos);
      for (let i = startOffset; i < endOffset; i += 1) {
        const ch = text[i]!;
        const pmStart = pos + i;
        const pmEnd = pmStart + 1;
        const rawIdx = rawChars.length;
        rawChars.push(ch);
        rawPmStart.push(pmStart);
        rawPmEnd.push(pmEnd);

        if (!/\s/.test(ch)) {
          const lowered = ch.toLowerCase();
          for (let j = 0; j < lowered.length; j += 1) {
            normChars.push(lowered[j]!);
            normPmStart.push(pmStart);
            normPmEnd.push(pmEnd);
            normRawIndex.push(rawIdx);
          }
        }
      }
      return false;
    }

    if (node.type.name === "hard_break") {
      if (pos >= boundFrom && pos + node.nodeSize <= boundTo) {
        rawChars.push("\n");
        rawPmStart.push(pos);
        rawPmEnd.push(pos + node.nodeSize);
      }
      return false;
    }

    return true;
  };

  if (range) {
    doc.nodesBetween(boundFrom, boundTo, visit);
  } else {
    doc.descendants(visit);
  }

  return {
    rawText: rawChars.join(""),
    rawPmStart,
    rawPmEnd,
    normText: normChars.join(""),
    normPmStart,
    normPmEnd,
    normRawIndex,
  };
}

/**
 * Trim leading and trailing whitespace characters from a ProseMirror range
 * (matching `web-marker`'s `trimRangeSpaces` + boundary normalization).
 * Uses local `doc.nodesBetween` (O(selection)) when no pre-built index is passed.
 */
export function trimRangeWhitespace(
  doc: ProseMirrorNode,
  from: number,
  to: number,
  index?: DocTextIndex,
): Readonly<{ from: number; to: number }> | null {
  const clampedFrom = Math.max(0, Math.min(doc.content.size, Math.min(from, to)));
  const clampedTo = Math.max(clampedFrom, Math.min(doc.content.size, Math.max(from, to)));
  if (clampedTo <= clampedFrom) return null;

  if (index) {
    let firstNorm = -1;
    let lastNorm = -1;
    for (let i = 0; i < index.normPmStart.length; i += 1) {
      const charStart = index.normPmStart[i]!;
      const charEnd = index.normPmEnd[i]!;
      if (charEnd <= clampedFrom) continue;
      if (charStart >= clampedTo) break;
      if (firstNorm === -1) firstNorm = i;
      lastNorm = i;
    }
    if (firstNorm === -1 || lastNorm === -1) return null;
    return Object.freeze({
      from: index.normPmStart[firstNorm]!,
      to: index.normPmEnd[lastNorm]!,
    });
  }

  let firstPos = -1;
  let lastEnd = -1;
  doc.nodesBetween(clampedFrom, clampedTo, (node, pos) => {
    if (!node.isText || !node.text) return true;
    const text = node.text;
    const startOffset = Math.max(0, clampedFrom - pos);
    const endOffset = Math.min(text.length, clampedTo - pos);
    for (let i = startOffset; i < endOffset; i += 1) {
      if (!/\s/.test(text[i]!)) {
        if (firstPos === -1) firstPos = pos + i;
        lastEnd = pos + i + 1;
      }
    }
    return false;
  });

  if (firstPos === -1 || lastEnd <= firstPos) {
    return null;
  }

  return Object.freeze({ from: firstPos, to: lastEnd });
}

const LEAF_TEXT = (node: ProseMirrorNode) => (node.type.name === "hard_break" ? "\n" : "");

/**
 * Extract a portable `web-marker`-style text quote (`{ text, textBefore, textAfter }`)
 * and approximate plain-text `offsetHint` from a ProseMirror range.
 * Runs in O(selection + contextChars) when no pre-built index is passed.
 */
export function extractCommentQuote(
  doc: ProseMirrorNode,
  from: number,
  to: number,
  options?: Readonly<{ contextChars?: number; index?: DocTextIndex }>,
): Readonly<{ quote: CommentQuote; offsetHint: number }> | null {
  const contextChars = options?.contextChars ?? DEFAULT_QUOTE_CONTEXT_CHARS;
  const clampedFrom = Math.max(0, Math.min(doc.content.size, Math.min(from, to)));
  const clampedTo = Math.max(clampedFrom, Math.min(doc.content.size, Math.max(from, to)));
  if (clampedTo <= clampedFrom) return null;

  if (options?.index) {
    const textIndex = options.index;
    let firstRaw = -1;
    let lastRaw = -1;

    for (let i = 0; i < textIndex.rawPmStart.length; i += 1) {
      const start = textIndex.rawPmStart[i]!;
      const end = textIndex.rawPmEnd[i]!;
      if (start < 0) continue;
      if (end <= clampedFrom) continue;
      if (start >= clampedTo) break;
      if (firstRaw === -1) firstRaw = i;
      lastRaw = i;
    }

    if (firstRaw === -1 || lastRaw === -1) return null;
    const text = textIndex.rawText.slice(firstRaw, lastRaw + 1);
    if (!normalizeQuoteText(text)) return null;

    const textBefore = safeSlice(textIndex.rawText, firstRaw - contextChars, firstRaw);
    const textAfter = safeSlice(textIndex.rawText, lastRaw + 1, lastRaw + 1 + contextChars);

    return Object.freeze({
      quote: Object.freeze({ text, textBefore, textAfter }),
      offsetHint: firstRaw,
    });
  }

  // Fast O(selection + contextChars) path avoiding full-doc indexing on every selection/scroll frame.
  const text = doc.textBetween(clampedFrom, clampedTo, "\n", LEAF_TEXT);
  if (!normalizeQuoteText(text)) {
    return null;
  }

  // ProseMirror pos distance is >= character count (block/node tokens add +2 each),
  // so scanning a bounded window of `contextChars * 3 + 64` positions reliably covers `contextChars` chars.
  const windowPad = contextChars * 3 + 64;
  const beforeWindowStart = Math.max(0, clampedFrom - windowPad);
  const afterWindowEnd = Math.min(doc.content.size, clampedTo + windowPad);

  const rawBefore = doc.textBetween(beforeWindowStart, clampedFrom, "\n", LEAF_TEXT);
  const rawAfter = doc.textBetween(clampedTo, afterWindowEnd, "\n", LEAF_TEXT);

  const textBefore = rawBefore.length > contextChars
    ? safeSlice(rawBefore, rawBefore.length - contextChars, rawBefore.length)
    : rawBefore;
  const textAfter = rawAfter.length > contextChars
    ? safeSlice(rawAfter, 0, contextChars)
    : rawAfter;

  return Object.freeze({
    quote: Object.freeze({ text, textBefore, textAfter }),
    offsetHint: clampedFrom,
  });
}

function commonSuffixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let count = 0;
  while (count < max && a[a.length - 1 - count] === b[b.length - 1 - count]) {
    count += 1;
  }
  return count;
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let count = 0;
  while (count < max && a[count] === b[count]) {
    count += 1;
  }
  return count;
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  if (!needle) return [];
  const results: number[] = [];
  let start = 0;
  while (start <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, start);
    if (idx < 0) break;
    results.push(idx);
    start = idx + 1;
  }
  return results;
}

const QUOTE_STRATEGIES = [
  { useBefore: true, useAfter: true },
  { useBefore: false, useAfter: true },
  { useBefore: true, useAfter: false },
  { useBefore: false, useAfter: false },
] as const;

/**
 * Re-anchor a portable `CommentQuote` onto a ProseMirror document (or a bounded
 * sub-range) using `@notelix/web-marker`'s whitespace-normalized 4-tier cascading
 * strategy, enhanced with multi-occurrence context-overlap & `offsetHint` disambiguation.
 */
export function reanchorQuoteInDoc(
  doc: ProseMirrorNode,
  quote: CommentQuote,
  options?: Readonly<{
    offsetHint?: number;
    index?: DocTextIndex;
    range?: Readonly<{ from: number; to: number }>;
  }>,
): Readonly<{ from: number; to: number; offsetHint: number }> | null {
  const normExact = normalizeQuoteText(quote.text);
  if (!normExact) return null;

  const textIndex = options?.index ?? buildDocTextIndex(doc, options?.range);
  if (!textIndex.normText || normExact.length > textIndex.normText.length) {
    return null;
  }

  const normBefore = normalizeQuoteText(quote.textBefore);
  const normAfter = normalizeQuoteText(quote.textAfter);
  const offsetHint = typeof options?.offsetHint === "number" && Number.isFinite(options.offsetHint)
    ? options.offsetHint
    : null;

  let candidateNormStarts: number[] = [];

  for (const strategy of QUOTE_STRATEGIES) {
    if (strategy.useBefore && !normBefore) continue;
    if (strategy.useAfter && !normAfter) continue;

    const prefix = strategy.useBefore ? normBefore : "";
    const suffix = strategy.useAfter ? normAfter : "";
    const needle = `${prefix}${normExact}${suffix}`;
    const hits = findAllOccurrences(textIndex.normText, needle);
    if (hits.length > 0) {
      candidateNormStarts = hits.map((hit) => hit + prefix.length);
      break;
    }
  }

  if (candidateNormStarts.length === 0) {
    return null;
  }

  let bestNormStart = candidateNormStarts[0]!;

  if (candidateNormStarts.length > 1) {
    let bestContextScore = -1;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (const normStart of candidateNormStarts) {
      const normEnd = normStart + normExact.length;
      const docBefore = textIndex.normText.slice(
        Math.max(0, normStart - normBefore.length),
        normStart,
      );
      const docAfter = textIndex.normText.slice(
        normEnd,
        normEnd + normAfter.length,
      );
      const contextScore =
        commonSuffixLength(docBefore, normBefore)
        + commonPrefixLength(docAfter, normAfter);
      const pmPos = textIndex.normPmStart[normStart] ?? 0;
      const distance = offsetHint !== null ? Math.abs(pmPos - offsetHint) : pmPos;

      if (
        contextScore > bestContextScore
        || (contextScore === bestContextScore && distance < bestDistance)
      ) {
        bestContextScore = contextScore;
        bestDistance = distance;
        bestNormStart = normStart;
      }
    }
  }

  const normEndInclusive = bestNormStart + normExact.length - 1;
  const pmFrom = textIndex.normPmStart[bestNormStart];
  const pmTo = textIndex.normPmEnd[normEndInclusive];
  if (pmFrom === undefined || pmTo === undefined || pmTo <= pmFrom) {
    return null;
  }

  return Object.freeze({
    from: pmFrom,
    to: pmTo,
    offsetHint: pmFrom,
  });
}

export function rangesOverlap(aFrom: number, aTo: number, bFrom: number, bTo: number): boolean {
  return aFrom < bTo && bFrom < aTo;
}

export type OverlapResolutionResult = Readonly<{
  accepted: boolean;
  from: number;
  to: number;
  deletedThreads: readonly CommentThread[];
}>;

/**
 * Apply `@notelix/web-marker`'s four overlapping-highlight policies
 * (`allow`, `dontCreateNewHighlight`, `deleteOverlappedHighlight`, `merge`)
 * against open, non-orphaned threads.
 */
export function resolveOverlapPolicy(
  existingThreads: readonly CommentThread[],
  from: number,
  to: number,
  policy: OverlappingHighlightPolicy,
): OverlapResolutionResult {
  if (policy === "allow") {
    return Object.freeze({ accepted: true, from, to, deletedThreads: Object.freeze([]) });
  }

  const activeThreads = existingThreads.filter(
    (thread) => thread.status === "open" && !thread.orphaned && thread.to > thread.from,
  );

  if (policy === "dontCreateNewHighlight") {
    const hasOverlap = activeThreads.some((thread) => rangesOverlap(from, to, thread.from, thread.to));
    return Object.freeze({
      accepted: !hasOverlap,
      from,
      to,
      deletedThreads: Object.freeze([]),
    });
  }

  if (policy === "deleteOverlappedHighlight") {
    const deleted = activeThreads.filter((thread) => rangesOverlap(from, to, thread.from, thread.to));
    return Object.freeze({
      accepted: true,
      from,
      to,
      deletedThreads: Object.freeze(deleted),
    });
  }

  // "merge": iteratively expand outward until no additional highlights intersect
  // (exact fixed-point expansion from `@notelix/web-marker`).
  let mergedFrom = from;
  let mergedTo = to;
  const mergedSet = new Set<string>();
  const deleted: CommentThread[] = [];
  let expanded = true;

  while (expanded) {
    expanded = false;
    for (const thread of activeThreads) {
      if (mergedSet.has(thread.id)) continue;
      if (rangesOverlap(mergedFrom, mergedTo, thread.from, thread.to)) {
        mergedSet.add(thread.id);
        deleted.push(thread);
        if (thread.from < mergedFrom) mergedFrom = thread.from;
        if (thread.to > mergedTo) mergedTo = thread.to;
        expanded = true;
      }
    }
  }

  return Object.freeze({
    accepted: true,
    from: mergedFrom,
    to: mergedTo,
    deletedThreads: Object.freeze(deleted),
  });
}

/**
 * Decompose arbitrarily overlapping/nested highlights into disjoint atomic
 * segments via an O(N log N) event-sorted sweep-line pass.
 */
export function computeHighlightSegments(
  threads: readonly CommentThread[],
  options: Readonly<{
    activeThreadId: string | null;
    hoveredThreadId: string | null;
    showResolved: boolean;
  }>,
): readonly HighlightSegment[] {
  type SweepEvent = { pos: number; delta: 1 | -1; thread: CommentThread };
  const events: SweepEvent[] = [];

  for (const thread of threads) {
    if (thread.orphaned || thread.to <= thread.from) continue;
    if (!options.showResolved && thread.status !== "open") continue;
    events.push({ pos: thread.from, delta: 1, thread });
    events.push({ pos: thread.to, delta: -1, thread });
  }

  if (events.length === 0) {
    return Object.freeze([]);
  }

  // Process end events (-1) before start events (+1) at the same coordinate.
  events.sort((a, b) => a.pos - b.pos || a.delta - b.delta);

  const activeSet = new Set<CommentThread>();
  const segments: HighlightSegment[] = [];
  let idx = 0;

  while (idx < events.length) {
    const pos = events[idx]!.pos;
    while (idx < events.length && events[idx]!.pos === pos) {
      const evt = events[idx]!;
      if (evt.delta === 1) {
        activeSet.add(evt.thread);
      } else {
        activeSet.delete(evt.thread);
      }
      idx += 1;
    }

    if (idx >= events.length || activeSet.size === 0) continue;
    const nextPos = events[idx]!.pos;
    if (nextPos <= pos) continue;

    // Canonical, stable ordering (narrowest span first, then newest, then ID)
    // so repeated clicks on 3+ overlapping highlights cycle through EVERY thread.
    const covering = [...activeSet].sort((a, b) => {
      const spanDiff = (a.to - a.from) - (b.to - b.from);
      if (spanDiff !== 0) return spanDiff;
      return b.createdAt - a.createdAt || a.id.localeCompare(b.id);
    });

    const ids = Object.freeze(covering.map((thread) => thread.id));
    const activeThread = options.activeThreadId
      ? covering.find((t) => t.id === options.activeThreadId) ?? null
      : null;
    const hoveredThread = options.hoveredThreadId
      ? covering.find((t) => t.id === options.hoveredThreadId) ?? null
      : null;
    const visualPrimary = activeThread ?? hoveredThread ?? covering[0]!;
    const hasComments = covering.some((thread) => thread.comments.length > 0);

    segments.push(Object.freeze({
      from: pos,
      to: nextPos,
      ids,
      primaryId: visualPrimary.id,
      count: covering.length,
      active: activeThread !== null,
      hovered: hoveredThread !== null,
      color: visualPrimary.color,
      hasComments,
    }));
  }

  return Object.freeze(segments);
}
