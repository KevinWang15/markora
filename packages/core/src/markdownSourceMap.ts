import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { getBufferedOutputLength } from "./markdownSerializerBuffer";

export type MarkdownSourceMapSpan = Readonly<{
  pmFrom: number;
  pmTo: number;
  mdFrom: number;
  mdTo: number;
  isText: boolean;
}>;

export type MarkdownSourceMap = Readonly<{
  markdown: string;
  spans: readonly MarkdownSourceMapSpan[];
  posToMarkdownOffset(pos: number): number;
  markdownOffsetToPos(offset: number, sourceMarkdown?: string): number;
}>;

type SerializerStateInternal = MarkdownSerializerState & {
  out: string;
  closed: ProseMirrorNode | null;
  flushClose(size?: number): void;
  render(node: ProseMirrorNode, parent: ProseMirrorNode, index: number): void;
  renderContent(parent: ProseMirrorNode): void;
  renderInline(parent: ProseMirrorNode, fromBlockStart?: boolean): void;
  text(text: string, escape?: boolean): void;
  write(content?: string): void;
};

type DeferredCodeBlock = Readonly<{
  kind: "code_block";
  insertAt: number;
  pmContentStart: number;
  text: string;
  mdStart: number;
  mdEnd: number;
}>;

type DeferredTable = Readonly<{
  kind: "table";
  insertAt: number;
  tableNode: ProseMirrorNode;
  tablePos: number;
  mdStart: number;
  mdEnd: number;
}>;

type DeferredEntry = DeferredCodeBlock | DeferredTable;

type InlineTrackingFrame = {
  parent: ProseMirrorNode;
  childOffsets: number[];
  codeChildren: Array<{ pmFrom: number; pmTo: number; text: string; consumed: boolean }>;
  inRenderDepth: number;
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function normalizeNewlinesWithOffset(source: string, rawOffset: number): { text: string; offset: number } {
  const clamped = clamp(rawOffset, 0, source.length);
  if (!source.includes("\r")) return { text: source, offset: clamped };
  let out = "";
  let mapped = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (i === clamped) mapped = out.length;
    const ch = source.charCodeAt(i);
    if (ch === 13) {
      out += "\n";
      if (i + 1 < source.length && source.charCodeAt(i + 1) === 10) {
        if (i + 1 === clamped) mapped = out.length;
        i += 1;
      }
    } else {
      out += source[i];
    }
  }
  if (clamped >= source.length) mapped = out.length;
  return { text: out, offset: mapped };
}

function lineIndexAndColumn(text: string, offset: number): { line: number; col: number; lineStart: number; lineEnd: number } {
  const pos = clamp(offset, 0, text.length);
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < pos; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  const nextNl = text.indexOf("\n", pos);
  const lineEnd = nextNl < 0 ? text.length : nextNl;
  return { line, col: pos - lineStart, lineStart, lineEnd };
}

function offsetAtLineAndColumn(text: string, targetLine: number, targetCol: number): number {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < text.length && line < targetLine; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  const nextNl = text.indexOf("\n", lineStart);
  const lineEnd = nextNl < 0 ? text.length : nextNl;
  return clamp(lineStart + targetCol, lineStart, lineEnd);
}

function findNearestOccurrence(
  haystack: string,
  needle: string,
  approxOffset: number,
  windowRadius: number,
): number {
  if (!needle) return -1;
  const searchStart = Math.max(0, approxOffset - windowRadius);
  const searchEnd = Math.min(haystack.length, approxOffset + windowRadius + needle.length);
  let best = -1;
  let bestDist = Infinity;
  let cursor = searchStart;
  while (cursor <= searchEnd - needle.length) {
    const idx = haystack.indexOf(needle, cursor);
    if (idx < 0 || idx > searchEnd - needle.length) break;
    const dist = Math.abs(idx - approxOffset);
    if (dist < bestDist) {
      bestDist = dist;
      best = idx;
    }
    cursor = idx + 1;
  }
  return best;
}

/**
 * Map a character offset from an edited or non-canonical Markdown string into
 * its corresponding offset inside the canonical serialized Markdown string.
 */
export function mapMarkdownOffsetBetweenSources(
  fromSource: string,
  toSource: string,
  rawOffset: number,
): number {
  const { text: from, offset } = normalizeNewlinesWithOffset(fromSource, rawOffset);
  if (from === toSource) return clamp(offset, 0, toSource.length);
  if (toSource.length === 0) return 0;
  if (from.length === 0) return 0;

  const approx = Math.round((offset / from.length) * toSource.length);
  const radius = Math.max(4096, Math.round(toSource.length * 0.08));
  const { line, col, lineStart, lineEnd } = lineIndexAndColumn(from, offset);
  const lineText = from.slice(lineStart, lineEnd);

  // Try matching progressively shorter local context anchors around the caret on its line.
  if (lineText.trim().length > 0) {
    const beforeLen = Math.min(col, 24);
    const afterLen = Math.min(lineEnd - offset, 24);
    const fullAnchor = from.slice(offset - beforeLen, offset + afterLen);
    if (fullAnchor.trim().length >= 3) {
      const idx = findNearestOccurrence(toSource, fullAnchor, approx - beforeLen, radius);
      if (idx >= 0) return clamp(idx + beforeLen, 0, toSource.length);
    }

    // Try stripping leading Markdown block markers on the current line (e.g. `* ` -> `- `).
    const strippedLead = lineText.replace(/^\s*(?:>+\s*|#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/u, "");
    const leadDiff = lineText.length - strippedLead.length;
    if (strippedLead.trim().length >= 2) {
      const relCol = Math.max(0, col - leadDiff);
      const bLen = Math.min(relCol, 20);
      const aLen = Math.min(strippedLead.length - relCol, 20);
      const strippedAnchor = strippedLead.slice(relCol - bLen, relCol + aLen);
      if (strippedAnchor.trim().length >= 2) {
        const idx = findNearestOccurrence(toSource, strippedAnchor, approx - bLen, radius);
        if (idx >= 0) return clamp(idx + bLen, 0, toSource.length);
      }
    }

    // Fallback: try left or right half individually.
    if (beforeLen >= 3) {
      const leftAnchor = from.slice(offset - beforeLen, offset);
      if (leftAnchor.trim().length >= 2) {
        const idx = findNearestOccurrence(toSource, leftAnchor, approx - beforeLen, radius);
        if (idx >= 0) return clamp(idx + beforeLen, 0, toSource.length);
      }
    }
    if (afterLen >= 3) {
      const rightAnchor = from.slice(offset, offset + afterLen);
      if (rightAnchor.trim().length >= 2) {
        const idx = findNearestOccurrence(toSource, rightAnchor, approx, radius);
        if (idx >= 0) return clamp(idx, 0, toSource.length);
      }
    }
  }

  return offsetAtLineAndColumn(toSource, line, col);
}

function extractCodeBlockSpans(
  markdown: string,
  entry: DeferredCodeBlock,
): MarkdownSourceMapSpan[] {
  const slice = markdown.slice(entry.mdStart, entry.mdEnd);
  const firstNl = slice.indexOf("\n");
  if (firstNl < 0) {
    return [{
      pmFrom: entry.pmContentStart,
      pmTo: entry.pmContentStart + entry.text.length,
      mdFrom: entry.mdStart,
      mdTo: entry.mdEnd,
      isText: true,
    }];
  }

  const lines = entry.text.split("\n");
  const spans: MarkdownSourceMapSpan[] = [];
  let pmCursor = entry.pmContentStart;
  let mdLineStart = entry.mdStart + firstNl + 1;

  for (let i = 0; i < lines.length; i += 1) {
    const codeLine = lines[i]!;
    const nlPos = markdown.indexOf("\n", mdLineStart);
    const mdLineEnd = nlPos < 0 || nlPos > entry.mdEnd ? entry.mdEnd : nlPos;
    // Account for container prefix (e.g. `> ` or list indentation) at the start of the line.
    const rawMdLine = markdown.slice(mdLineStart, mdLineEnd);
    const contentOffsetInLine = codeLine.length > 0 && rawMdLine.endsWith(codeLine)
      ? rawMdLine.length - codeLine.length
      : rawMdLine.length - rawMdLine.trimStart().length;
    const lineMdFrom = clamp(mdLineStart + contentOffsetInLine, mdLineStart, mdLineEnd);
    const lineMdTo = codeLine.length > 0 && rawMdLine.endsWith(codeLine)
      ? mdLineEnd
      : Math.min(mdLineEnd, lineMdFrom + codeLine.length);
    spans.push({
      pmFrom: pmCursor,
      pmTo: pmCursor + codeLine.length,
      mdFrom: lineMdFrom,
      mdTo: lineMdTo,
      isText: true,
    });
    pmCursor += codeLine.length + 1;
    mdLineStart = Math.min(entry.mdEnd, mdLineEnd + 1);
  }

  return spans;
}

function splitMarkdownTableRowCells(rowLine: string, rowLineStart: number): Array<{ mdFrom: number; mdTo: number }> {
  const cells: Array<{ mdFrom: number; mdTo: number }> = [];
  let i = 0;
  // Skip leading block quote / list prefix up to first `|`.
  const firstPipe = rowLine.indexOf("|");
  if (firstPipe < 0) return cells;
  i = firstPipe + 1;

  while (i < rowLine.length) {
    let end = i;
    while (end < rowLine.length) {
      if (rowLine[end] === "\\" && end + 1 < rowLine.length) {
        end += 2;
        continue;
      }
      if (rowLine[end] === "|") break;
      end += 1;
    }
    if (end >= rowLine.length) break;
    let trimStart = i;
    let trimEnd = end;
    while (trimStart < trimEnd && rowLine[trimStart] === " ") trimStart += 1;
    while (trimEnd > trimStart && rowLine[trimEnd - 1] === " ") trimEnd -= 1;
    cells.push({ mdFrom: rowLineStart + trimStart, mdTo: rowLineStart + trimEnd });
    i = end + 1;
  }
  return cells;
}

function extractTableSpans(markdown: string, entry: DeferredTable): MarkdownSourceMapSpan[] {
  const spans: MarkdownSourceMapSpan[] = [];
  const rawLines: Array<{ text: string; start: number }> = [];
  let cursor = entry.mdStart;
  while (cursor <= entry.mdEnd) {
    const nl = markdown.indexOf("\n", cursor);
    const end = nl < 0 || nl > entry.mdEnd ? entry.mdEnd : nl;
    const text = markdown.slice(cursor, end);
    if (text.includes("|")) rawLines.push({ text, start: cursor });
    if (nl < 0 || nl >= entry.mdEnd) break;
    cursor = nl + 1;
  }

  // Row 0 in GFM tables is header, row 1 is delimiter (`| --- |`), rows 2..N are body rows.
  const dataLines = rawLines.length >= 2 ? [rawLines[0]!, ...rawLines.slice(2)] : rawLines;
  let rowIndex = 0;
  let rowPos = entry.tablePos + 1;

  entry.tableNode.forEach((row) => {
    const mdRow = dataLines[rowIndex];
    const mdCells = mdRow ? splitMarkdownTableRowCells(mdRow.text, mdRow.start) : [];
    let cellIndex = 0;
    let cellPos = rowPos + 1;
    row.forEach((cell) => {
      const mdCell = mdCells[cellIndex];
      // Find first textblock inside cell (paragraph) for accurate caret placement.
      let innerPmFrom = cellPos + 1;
      let innerPmTo = cellPos + cell.nodeSize - 1;
      if (cell.firstChild && cell.firstChild.isTextblock) {
        innerPmFrom = cellPos + 2;
        innerPmTo = innerPmFrom + cell.firstChild.content.size;
      }
      if (mdCell) {
        spans.push({
          pmFrom: innerPmFrom,
          pmTo: innerPmTo,
          mdFrom: mdCell.mdFrom,
          mdTo: mdCell.mdTo,
          isText: true,
        });
      }
      cellPos += cell.nodeSize;
      cellIndex += 1;
    });
    rowPos += row.nodeSize;
    rowIndex += 1;
  });

  if (spans.length === 0) {
    spans.push({
      pmFrom: entry.tablePos,
      pmTo: entry.tablePos + entry.tableNode.nodeSize,
      mdFrom: entry.mdStart,
      mdTo: entry.mdEnd,
      isText: false,
    });
  }
  return spans;
}

function extractInlineCodeWrapper(emitted: string, expectedText: string): { openLen: number; closeLen: number } | null {
  if (!expectedText || !emitted.startsWith("`") || !emitted.endsWith("`")) return null;
  let openTicks = 0;
  while (openTicks < emitted.length && emitted[openTicks] === "`") openTicks += 1;
  let closeTicks = 0;
  while (closeTicks < emitted.length && emitted[emitted.length - 1 - closeTicks] === "`") closeTicks += 1;
  if (openTicks === 0 || openTicks !== closeTicks || openTicks * 2 >= emitted.length) return null;
  let innerStart = openTicks;
  let innerEnd = emitted.length - closeTicks;
  if (emitted.slice(innerStart, innerEnd) === expectedText) {
    return { openLen: innerStart, closeLen: emitted.length - innerEnd };
  }
  // prosemirror-markdown pads code spans with one space on each side when starting/ending with space/backtick.
  if (
    innerEnd - innerStart >= 2
    && emitted[innerStart] === " "
    && emitted[innerEnd - 1] === " "
    && emitted.slice(innerStart + 1, innerEnd - 1) === expectedText
  ) {
    return { openLen: innerStart + 1, closeLen: emitted.length - (innerEnd - 1) };
  }
  return null;
}

function interpolatePosition(
  value: number,
  fromStart: number,
  fromEnd: number,
  toStart: number,
  toEnd: number,
): number {
  const fromLen = fromEnd - fromStart;
  const toLen = toEnd - toStart;
  if (fromLen <= 0 || toLen <= 0) return toStart;
  const delta = clamp(value - fromStart, 0, fromLen);
  if (fromLen === toLen) return toStart + delta;
  return toStart + Math.round((delta / fromLen) * toLen);
}

function buildSourceMapObject(
  markdown: string,
  spans: readonly MarkdownSourceMapSpan[],
  docSize: number,
): MarkdownSourceMap {
  const posToMarkdownOffset = (rawPos: number): number => {
    const pos = clamp(rawPos, 0, docSize);
    if (spans.length === 0) return 0;

    // Binary search for the last span with pmFrom <= pos.
    let lo = 0;
    let hi = spans.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (spans[mid]!.pmFrom <= pos) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (idx < 0) return clamp(spans[0]!.mdFrom, 0, markdown.length);

    const span = spans[idx]!;
    if (pos <= span.pmTo) {
      if (span.isText) {
        return clamp(
          span.pmFrom === span.pmTo
            ? span.mdTo
            : interpolatePosition(pos, span.pmFrom, span.pmTo, span.mdFrom, span.mdTo),
          0,
          markdown.length,
        );
      }
      return clamp(pos <= span.pmFrom ? span.mdFrom : span.mdTo, 0, markdown.length);
    }

    const next = spans[idx + 1];
    if (!next) return clamp(span.mdTo, 0, markdown.length);
    const distPrev = pos - span.pmTo;
    const distNext = next.pmFrom - pos;
    return clamp(distPrev <= distNext ? span.mdTo : next.mdFrom, 0, markdown.length);
  };

  const markdownOffsetToPos = (rawOffset: number, sourceMarkdown?: string): number => {
    const canonicalOffset = sourceMarkdown !== undefined && sourceMarkdown !== markdown
      ? mapMarkdownOffsetBetweenSources(sourceMarkdown, markdown, rawOffset)
      : clamp(rawOffset, 0, markdown.length);

    if (spans.length === 0) return 0;

    // Binary search for the last span with mdFrom <= canonicalOffset.
    let lo = 0;
    let hi = spans.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (spans[mid]!.mdFrom <= canonicalOffset) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (idx < 0) return clamp(spans[0]!.pmFrom, 0, docSize);

    const span = spans[idx]!;
    if (canonicalOffset <= span.mdTo) {
      if (span.isText) {
        return clamp(
          span.mdFrom === span.mdTo
            ? span.pmFrom
            : interpolatePosition(canonicalOffset, span.mdFrom, span.mdTo, span.pmFrom, span.pmTo),
          0,
          docSize,
        );
      }
      return clamp(span.pmFrom, 0, docSize);
    }

    const next = spans[idx + 1];
    if (!next) return clamp(span.pmTo, 0, docSize);

    // If the caret sits inside leading syntax markers on the same line as `next`
    // (e.g. `### |Heading`, `**|bold**`, `> |quote`, `- |item`), snap to `next.pmFrom`.
    const nlBeforeNext = markdown.indexOf("\n", canonicalOffset);
    if (nlBeforeNext < 0 || nlBeforeNext >= next.mdFrom) {
      return clamp(next.pmFrom, 0, docSize);
    }

    // If the caret sits inside trailing syntax markers on the same line as `span`
    // (e.g. `**bold**|`, `[link](url)|`, `` `code`| ``), snap to `span.pmTo`.
    const nlAfterPrev = markdown.indexOf("\n", span.mdTo);
    if (nlAfterPrev < 0 || nlAfterPrev >= canonicalOffset) {
      return clamp(span.pmTo, 0, docSize);
    }

    // Caret is on a blank separator line between blocks: snap to closer side.
    const distPrev = canonicalOffset - span.mdTo;
    const distNext = next.mdFrom - canonicalOffset;
    return clamp(distPrev < distNext ? span.pmTo : next.pmFrom, 0, docSize);
  };

  return Object.freeze({
    markdown,
    spans: Object.freeze(spans),
    posToMarkdownOffset,
    markdownOffsetToPos,
  });
}

type BlockTrackingFrame = {
  parent: ProseMirrorNode;
  contentStart: number;
  childOffsets: number[];
};

function computeChildOffsets(parent: ProseMirrorNode, contentStart: number): number[] {
  const offsets: number[] = [];
  let cursor = contentStart;
  parent.forEach((child) => {
    offsets.push(cursor);
    cursor += child.nodeSize;
  });
  return offsets;
}

/**
 * Serialize a ProseMirror document using an existing `MarkdownSerializerState`
 * while recording an O(N) bidirectional position source map with zero changes
 * to the serialized Markdown output.
 */
export function serializeStateWithSourceMap(
  state: MarkdownSerializerState,
  doc: ProseMirrorNode,
): MarkdownSourceMap {
  const runtime = state as SerializerStateInternal;
  const spans: MarkdownSourceMapSpan[] = [];
  const deferred: DeferredEntry[] = [];
  const blockStack: BlockTrackingFrame[] = [{
    parent: doc,
    contentStart: 0,
    childOffsets: computeChildOffsets(doc, 0),
  }];
  const inlineStack: InlineTrackingFrame[] = [];

  let flushSeq = 0;
  let lastFlushEnd = 0;
  let captureNextPrefixStart: ((pos: number) => void) | null = null;

  const baseFlushClose = runtime.flushClose.bind(runtime);
  runtime.flushClose = (size?: number) => {
    const hadClosed = Boolean(runtime.closed);
    baseFlushClose(size);
    if (hadClosed) {
      flushSeq += 1;
      lastFlushEnd = getBufferedOutputLength(runtime);
    }
  };

  const baseWrite = runtime.write.bind(runtime);
  runtime.write = (content?: string) => {
    baseWrite(content);
    if (!content && captureNextPrefixStart) {
      captureNextPrefixStart(getBufferedOutputLength(runtime));
    }
  };

  const baseRender = runtime.render.bind(runtime);
  const baseRenderInline = runtime.renderInline.bind(runtime);
  const baseText = runtime.text.bind(runtime);

  runtime.renderInline = (parent: ProseMirrorNode, fromBlockStart?: boolean) => {
    const topBlock = blockStack[blockStack.length - 1];
    const pmContentStart = topBlock && topBlock.parent === parent ? topBlock.contentStart : -1;
    if (pmContentStart < 0) {
      baseRenderInline(parent, fromBlockStart);
      return;
    }

    const outBefore = getBufferedOutputLength(runtime);
    const wasClosed = Boolean(runtime.closed);
    const seqBefore = flushSeq;

    if (parent.content.size === 0) {
      baseRenderInline(parent, fromBlockStart);
      const mdStart = wasClosed && flushSeq !== seqBefore ? Math.max(outBefore, lastFlushEnd) : outBefore;
      const mdEnd = getBufferedOutputLength(runtime);
      spans.push({
        pmFrom: pmContentStart,
        pmTo: pmContentStart,
        mdFrom: mdStart,
        mdTo: mdEnd,
        isText: true,
      });
      return;
    }

    const childOffsets: number[] = [];
    const codeChildren: InlineTrackingFrame["codeChildren"] = [];
    let cursor = pmContentStart;
    parent.forEach((child) => {
      childOffsets.push(cursor);
      if (child.isText && child.text && child.marks.some((mark) => mark.type.name === "code")) {
        codeChildren.push({
          pmFrom: cursor,
          pmTo: cursor + child.nodeSize,
          text: child.text,
          consumed: false,
        });
      }
      cursor += child.nodeSize;
    });

    const frame: InlineTrackingFrame = {
      parent,
      childOffsets,
      codeChildren,
      inRenderDepth: 0,
    };
    inlineStack.push(frame);
    try {
      baseRenderInline(parent, fromBlockStart);
    } finally {
      inlineStack.pop();
    }
  };

  runtime.render = (node: ProseMirrorNode, parent: ProseMirrorNode, index: number) => {
    const inlineFrame = inlineStack[inlineStack.length - 1];
    if (inlineFrame && parent === inlineFrame.parent) {
      const baseChildPos = inlineFrame.childOffsets[index];
      if (baseChildPos === undefined) {
        baseRender(node, parent, index);
        return;
      }

      let pmFrom = baseChildPos;
      let pmTo = baseChildPos + node.nodeSize;
      if (node.isText && node.text) {
        const original = parent.child(index);
        if (original.isText && original.text && original.text.length > node.text.length) {
          const shift = original.text.indexOf(node.text);
          if (shift > 0) {
            pmFrom = baseChildPos + shift;
            pmTo = pmFrom + node.text.length;
          }
        }
      }

      const outBefore = getBufferedOutputLength(runtime);
      const wasClosed = Boolean(runtime.closed);
      const seqBefore = flushSeq;
      let capturedStart = -1;
      const prevCapture = captureNextPrefixStart;
      captureNextPrefixStart = (pos) => {
        if (capturedStart < 0) capturedStart = pos;
      };
      inlineFrame.inRenderDepth += 1;
      try {
        baseRender(node, parent, index);
      } finally {
        inlineFrame.inRenderDepth -= 1;
        captureNextPrefixStart = prevCapture;
      }
      const mdFrom = capturedStart >= 0
        ? capturedStart
        : (wasClosed && flushSeq !== seqBefore ? Math.max(outBefore, lastFlushEnd) : outBefore);
      const mdTo = getBufferedOutputLength(runtime);
      spans.push({
        pmFrom,
        pmTo,
        mdFrom,
        mdTo,
        isText: node.isText,
      });
      return;
    }

    const blockFrame = blockStack[blockStack.length - 1];
    if (!blockFrame || parent !== blockFrame.parent) {
      baseRender(node, parent, index);
      return;
    }

    const childPos = blockFrame.childOffsets[index];
    if (childPos === undefined) {
      baseRender(node, parent, index);
      return;
    }
    const childEnd = childPos + node.nodeSize;
    const outBefore = getBufferedOutputLength(runtime);
    const wasClosed = Boolean(runtime.closed);
    const seqBefore = flushSeq;

    if (node.type.name === "code_block") {
      baseRender(node, parent, index);
      const mdStart = wasClosed && flushSeq !== seqBefore ? Math.max(outBefore, lastFlushEnd) : outBefore;
      const mdEnd = getBufferedOutputLength(runtime);
      deferred.push({
        kind: "code_block",
        insertAt: spans.length,
        pmContentStart: childPos + 1,
        text: node.textContent,
        mdStart,
        mdEnd,
      });
      return;
    }

    if (node.type.name === "table") {
      baseRender(node, parent, index);
      const mdStart = wasClosed && flushSeq !== seqBefore ? Math.max(outBefore, lastFlushEnd) : outBefore;
      const mdEnd = getBufferedOutputLength(runtime);
      deferred.push({
        kind: "table",
        insertAt: spans.length,
        tableNode: node,
        tablePos: childPos,
        mdStart,
        mdEnd,
      });
      return;
    }

    if (node.isLeaf) {
      baseRender(node, parent, index);
      const mdStart = wasClosed && flushSeq !== seqBefore ? Math.max(outBefore, lastFlushEnd) : outBefore;
      const mdEnd = getBufferedOutputLength(runtime);
      spans.push({
        pmFrom: childPos,
        pmTo: childEnd,
        mdFrom: mdStart,
        mdTo: mdEnd,
        isText: false,
      });
      return;
    }

    blockStack.push({
      parent: node,
      contentStart: childPos + 1,
      childOffsets: node.isTextblock ? [] : computeChildOffsets(node, childPos + 1),
    });
    try {
      baseRender(node, parent, index);
    } finally {
      blockStack.pop();
    }
  };

  runtime.text = (text: string, escape?: boolean) => {
    const frame = inlineStack[inlineStack.length - 1];
    if (!frame || frame.inRenderDepth > 0 || escape !== false || frame.codeChildren.length === 0) {
      baseText(text, escape);
      return;
    }

    const nextCode = frame.codeChildren.find((entry) => !entry.consumed);
    const wrapper = nextCode ? extractInlineCodeWrapper(text, nextCode.text) : null;
    const outBefore = getBufferedOutputLength(runtime);
    const wasClosed = Boolean(runtime.closed);
    const seqBefore = flushSeq;
    let capturedStart = -1;
    const prevCapture = captureNextPrefixStart;
    if (nextCode && wrapper) {
      captureNextPrefixStart = (pos) => {
        if (capturedStart < 0) capturedStart = pos;
      };
    }
    try {
      baseText(text, escape);
    } finally {
      captureNextPrefixStart = prevCapture;
    }
    if (nextCode && wrapper) {
      nextCode.consumed = true;
      const mdStart = capturedStart >= 0
        ? capturedStart
        : (wasClosed && flushSeq !== seqBefore ? Math.max(outBefore, lastFlushEnd) : outBefore);
      const mdEnd = getBufferedOutputLength(runtime);
      spans.push({
        pmFrom: nextCode.pmFrom,
        pmTo: nextCode.pmTo,
        mdFrom: mdStart + wrapper.openLen,
        mdTo: Math.max(mdStart + wrapper.openLen, mdEnd - wrapper.closeLen),
        isText: true,
      });
    }
  };

  // Run the top-level document render.
  runtime.renderContent(doc);
  const markdown = runtime.out;

  // Splice deferred code_block / table spans in exact document order.
  let finalSpans: MarkdownSourceMapSpan[];
  if (deferred.length === 0) {
    finalSpans = spans;
  } else {
    finalSpans = [];
    let spanCursor = 0;
    for (const entry of deferred) {
      while (spanCursor < entry.insertAt) {
        finalSpans.push(spans[spanCursor]!);
        spanCursor += 1;
      }
      const expanded = entry.kind === "code_block"
        ? extractCodeBlockSpans(markdown, entry)
        : extractTableSpans(markdown, entry);
      for (const s of expanded) finalSpans.push(s);
    }
    while (spanCursor < spans.length) {
      finalSpans.push(spans[spanCursor]!);
      spanCursor += 1;
    }
  }

  return buildSourceMapObject(markdown, finalSpans, doc.content.size);
}

/**
 * Remap a `MarkdownSourceMap` computed on a projected document (e.g. produced
 * by `markdown.serializer.transformDoc`) back into the live document's
 * ProseMirror position space so cursor sync and source mapping stay accurate.
 */
export function remapSourceMapToOriginalDoc(
  origDoc: ProseMirrorNode,
  projectedDoc: ProseMirrorNode,
  rawMap: MarkdownSourceMap,
): MarkdownSourceMap {
  if (origDoc === projectedDoc) {
    return rawMap;
  }

  type Anchor = Readonly<{ proj: number; orig: number }>;
  const anchors: Anchor[] = [{ proj: 0, orig: 0 }];

  const pushAnchor = (proj: number, orig: number) => {
    const last = anchors[anchors.length - 1]!;
    if (proj > last.proj || (proj === last.proj && orig > last.orig)) {
      anchors.push({ proj, orig });
    }
  };

  const walk = (origNode: ProseMirrorNode, origPos: number, projNode: ProseMirrorNode, projPos: number) => {
    if (origNode.type !== projNode.type) return;

    if (origNode.isTextblock && projNode.isTextblock) {
      const origStart = origPos + 1;
      const projStart = projPos + 1;
      const origEnd = origStart + origNode.content.size;
      const projEnd = projStart + projNode.content.size;
      pushAnchor(projStart, origStart);

      const diffStart = origNode.content.findDiffStart(projNode.content);
      if (diffStart === null) {
        pushAnchor(projEnd, origEnd);
      } else {
        pushAnchor(projStart + diffStart, origStart + diffStart);
        const diffEnd = origNode.content.findDiffEnd(projNode.content);
        if (diffEnd) {
          const origDiffEnd = Math.max(diffStart, diffEnd.a);
          const projDiffEnd = Math.max(diffStart, diffEnd.b);
          pushAnchor(projStart + projDiffEnd, origStart + origDiffEnd);
        }
        pushAnchor(projEnd, origEnd);
      }
      return;
    }

    if (origNode.childCount === projNode.childCount) {
      let oCursor = origPos + (origNode === origDoc ? 0 : 1);
      let pCursor = projPos + (projNode === projectedDoc ? 0 : 1);
      for (let i = 0; i < origNode.childCount; i += 1) {
        const oChild = origNode.child(i);
        const pChild = projNode.child(i);
        pushAnchor(pCursor, oCursor);
        walk(oChild, oCursor, pChild, pCursor);
        oCursor += oChild.nodeSize;
        pCursor += pChild.nodeSize;
        pushAnchor(pCursor, oCursor);
      }
    }
  };

  walk(origDoc, 0, projectedDoc, 0);
  pushAnchor(projectedDoc.content.size, origDoc.content.size);

  const mapProjToOrig = (projPos: number): number => {
    const target = clamp(projPos, 0, projectedDoc.content.size);
    let lo = 0;
    let hi = anchors.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (anchors[mid]!.proj <= target) lo = mid;
      else hi = mid - 1;
    }
    const cur = anchors[lo]!;
    const next = anchors[lo + 1];
    if (!next || next.proj === cur.proj) {
      return clamp(cur.orig, 0, origDoc.content.size);
    }
    const projDelta = next.proj - cur.proj;
    const origDelta = next.orig - cur.orig;
    const offset = target - cur.proj;
    if (projDelta === origDelta) {
      return clamp(cur.orig + offset, 0, origDoc.content.size);
    }
    const scaled = Math.round((offset / projDelta) * origDelta);
    return clamp(cur.orig + scaled, 0, origDoc.content.size);
  };

  const remappedSpans: MarkdownSourceMapSpan[] = rawMap.spans.map((span) => {
    const pmFrom = mapProjToOrig(span.pmFrom);
    const pmTo = Math.max(pmFrom, mapProjToOrig(span.pmTo));
    return {
      pmFrom,
      pmTo,
      mdFrom: span.mdFrom,
      mdTo: span.mdTo,
      isText: span.isText,
    };
  });

  return buildSourceMapObject(rawMap.markdown, remappedSpans, origDoc.content.size);
}
