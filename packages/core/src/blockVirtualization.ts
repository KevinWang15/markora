import { DOMSerializer, type Node as ProseMirrorNode, type Schema } from "prosemirror-model";
import { Plugin, PluginKey, type EditorState, type Selection, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView, type NodeView, type NodeViewConstructor } from "prosemirror-view";
import {
  setBuiltinMarkdownEditorTransactionOrigin,
  setMarkdownEditorSilentViewTransaction,
  setMarkdownEditorTransactionEmitChange,
} from "./transactionOrigin";

export type MarkdownEditorVirtualizationOptions = Readonly<{
  /** Minimum top-level block count before off-screen virtualization activates. Default: 120. */
  minBlocks?: number;
  /** Vertical overscan margin in pixels above and below the scroll viewport. Default: 1200. */
  overscanPx?: number;
}>;

type NormalizedVirtualizationConfig = Readonly<{
  enabled: boolean;
  minBlocks: number;
  overscanPx: number;
}>;

type BlockRange = Readonly<{
  start: number;
  end: number;
}>;

type PosInterval = Readonly<{
  from: number;
  to: number;
}>;

type VirtualMeta = Readonly<{
  viewportRange?: BlockRange;
  forceMaterializeAll?: boolean;
  flushPending?: boolean;
}>;

type VirtualState = Readonly<{
  active: boolean;
  forceMaterializeAll: boolean;
  viewportRange: BlockRange;
  liveRanges: readonly BlockRange[];
  /** Target liveRanges deferred to pass 2 so no single ProseMirror update flips
   *  more than MAX_CONSECUTIVE_TRANSITIONS adjacent blocks (preventing ViewTreeUpdater's
   *  5-sibling lookahead window from cascading DOM recreation across untouched blocks). */
  pendingLiveRanges: readonly BlockRange[] | null;
  livePosIntervals: readonly PosInterval[];
  liveCount: number;
  decorations: DecorationSet;
}>;

const DEFAULT_MIN_BLOCKS = 120;
const DEFAULT_OVERSCAN_PX = 1200;
const INITIAL_WINDOW_PX = 2400;
const SELECTION_MARGIN_BLOCKS = 6;
const LARGE_SELECTION_THRESHOLD = 40;
const MAX_CONSECUTIVE_TRANSITIONS = 3;
const LIVE_DECO_SPEC = Object.freeze({ mdwVLive: true });

export function normalizeVirtualizationOptions(
  option: boolean | MarkdownEditorVirtualizationOptions | undefined,
): NormalizedVirtualizationConfig {
  if (!option) {
    return Object.freeze({ enabled: false, minBlocks: DEFAULT_MIN_BLOCKS, overscanPx: DEFAULT_OVERSCAN_PX });
  }
  if (option === true) {
    return Object.freeze({ enabled: true, minBlocks: DEFAULT_MIN_BLOCKS, overscanPx: DEFAULT_OVERSCAN_PX });
  }
  const minBlocks = option.minBlocks ?? DEFAULT_MIN_BLOCKS;
  const overscanPx = option.overscanPx ?? DEFAULT_OVERSCAN_PX;
  if (!Number.isSafeInteger(minBlocks) || minBlocks < 1) {
    throw new RangeError("Virtualization minBlocks must be a positive integer.");
  }
  if (typeof overscanPx !== "number" || !Number.isFinite(overscanPx) || overscanPx < 0) {
    throw new RangeError("Virtualization overscanPx must be a non-negative finite number.");
  }
  return Object.freeze({ enabled: true, minBlocks, overscanPx });
}

function estimateBlockHeight(node: ProseMirrorNode): number {
  const name = node.type.name;
  switch (name) {
    case "heading": {
      const level = typeof node.attrs.level === "number" ? node.attrs.level : 2;
      return level === 1 ? 52 : level === 2 ? 40 : level === 3 ? 34 : 28;
    }
    case "horizontal_rule":
      return 24;
    case "code_block": {
      const text = node.textContent;
      let lines = 1;
      for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) lines += 1;
      return 44 + Math.min(lines, 120) * 21;
    }
    case "table":
      return 36 + Math.max(1, node.childCount) * 38;
    case "bullet_list":
    case "ordered_list":
      return Math.max(32, node.childCount * 30 + Math.floor(node.nodeSize / 100) * 16);
    case "blockquote":
    case "alert":
      return Math.max(44, Math.ceil(node.nodeSize / 85) * 26 + 16);
    case "diagram":
      return 200;
    case "math_block":
      return 88;
    case "frontmatter":
      return 120;
    case "html_block":
      return 110;
    case "toc":
      return 160;
    case "raw_block":
      return 80;
    case "paragraph":
      if (node.childCount === 1 && node.firstChild?.type.name === "image") return 220;
      return Math.max(26, Math.ceil(Math.max(1, node.content.size) / 80) * 26);
    default:
      return Math.max(36, Math.ceil(node.nodeSize / 80) * 24);
  }
}

function getBlockHeight(node: ProseMirrorNode, cache: WeakMap<ProseMirrorNode, number>): number {
  return cache.get(node) ?? estimateBlockHeight(node);
}

function clampBlockIndex(index: number, childCount: number): number {
  if (childCount <= 0) return 0;
  return Math.max(0, Math.min(childCount - 1, index));
}

function selectionBlockRanges(doc: ProseMirrorNode, selection: Selection): BlockRange[] {
  const count = doc.childCount;
  if (count === 0) return [];
  const fromIdx = clampBlockIndex(selection.$from.index(0), count);
  const toIdx = clampBlockIndex(selection.$to.index(0), count);
  const low = Math.min(fromIdx, toIdx);
  const high = Math.max(fromIdx, toIdx);
  if (high - low <= LARGE_SELECTION_THRESHOLD) {
    return [{ start: clampBlockIndex(low - SELECTION_MARGIN_BLOCKS, count), end: clampBlockIndex(high + SELECTION_MARGIN_BLOCKS, count) }];
  }
  return [
    { start: clampBlockIndex(low - SELECTION_MARGIN_BLOCKS, count), end: clampBlockIndex(low + SELECTION_MARGIN_BLOCKS, count) },
    { start: clampBlockIndex(high - SELECTION_MARGIN_BLOCKS, count), end: clampBlockIndex(high + SELECTION_MARGIN_BLOCKS, count) },
  ];
}

function estimateInitialViewportRange(
  doc: ProseMirrorNode,
  selection: Selection,
  cache: WeakMap<ProseMirrorNode, number>,
  targetPx: number,
): BlockRange {
  const count = doc.childCount;
  if (count === 0) return { start: 0, end: 0 };
  const center = clampBlockIndex(selection.$from.index(0), count);
  let start = center;
  let end = center;
  let above = 0;
  let below = getBlockHeight(doc.child(center), cache);
  const half = targetPx / 2;
  while (start > 0 && above < half) {
    start -= 1;
    above += getBlockHeight(doc.child(start), cache) + 12;
  }
  while (end < count - 1 && below < targetPx - above) {
    end += 1;
    below += getBlockHeight(doc.child(end), cache) + 12;
  }
  return { start, end };
}

function mergeBlockRanges(ranges: BlockRange[], childCount: number): BlockRange[] {
  if (childCount <= 0 || ranges.length === 0) return [];
  const normalized = ranges
    .map((r) => ({ start: clampBlockIndex(r.start, childCount), end: clampBlockIndex(r.end, childCount) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: { start: number; end: number }[] = [normalized[0]!];
  for (let i = 1; i < normalized.length; i += 1) {
    const next = normalized[i]!;
    const prev = merged[merged.length - 1]!;
    if (next.start <= prev.end + 1) {
      if (next.end > prev.end) prev.end = next.end;
    } else {
      merged.push({ ...next });
    }
  }
  return merged;
}

function blockRangesEqual(a: readonly BlockRange[], b: readonly BlockRange[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.start !== b[i]!.start || a[i]!.end !== b[i]!.end) return false;
  }
  return true;
}

function rangesContain(ranges: readonly BlockRange[], target: BlockRange): boolean {
  for (const r of ranges) {
    if (target.start >= r.start && target.end <= r.end) return true;
  }
  return false;
}

function isIndexInRanges(index: number, ranges: readonly BlockRange[]): boolean {
  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i]!;
    if (index >= r.start && index <= r.end) return true;
    if (index < r.start) return false;
  }
  return false;
}

function getMustBeLiveIndices(doc: ProseMirrorNode, selection: Selection): Set<number> {
  const count = doc.childCount;
  const set = new Set<number>();
  if (count <= 0) return set;
  set.add(clampBlockIndex(selection.$from.index(0), count));
  set.add(clampBlockIndex(selection.$to.index(0), count));
  return set;
}

function mapIntervalsToBlockRanges(
  doc: ProseMirrorNode,
  intervals: readonly PosInterval[],
  tr: Transaction,
): BlockRange[] {
  const count = doc.childCount;
  if (count === 0 || intervals.length === 0) return [];
  const maxPos = doc.content.size;
  const mapped: BlockRange[] = [];
  for (let i = 0; i < intervals.length; i += 1) {
    const iv = intervals[i]!;
    const from = Math.max(0, Math.min(maxPos, tr.mapping.map(iv.from, -1)));
    const to = Math.max(from, Math.min(maxPos, tr.mapping.map(iv.to, 1)));
    const start = clampBlockIndex(doc.resolve(from).index(0), count);
    const endPos = to > from ? to - 1 : to;
    const end = clampBlockIndex(doc.resolve(endPos).index(0), count);
    mapped.push({ start: Math.min(start, end), end: Math.max(start, end) });
  }
  return mergeBlockRanges(mapped, count);
}

/**
 * ProseMirror's ViewTreeUpdater.findNodeMatch only scans 5 siblings ahead.
 * If >= 5 consecutive top-level blocks return `false` from NodeView.update()
 * in a single update (live <-> hollow transitions), ViewTreeUpdater loses
 * alignment and destroys/recreates every subsequent sibling in the document
 * (causing visible math, diagrams, and code blocks to flash).
 *
 * Splitting transitions so at most MAX_CONSECUTIVE_TRANSITIONS (3) adjacent
 * blocks flip per pass guarantees every flip run is followed by an unchanged
 * anchor block within lookahead distance, completing cleanly in 2 passes with
 * zero collateral DOM destruction.
 */
function splitTransitionRanges(
  prevRanges: readonly BlockRange[],
  targetRanges: readonly BlockRange[],
  mustBeLive: ReadonlySet<number>,
  childCount: number,
): Readonly<{ stepRanges: BlockRange[]; hasPending: boolean }> {
  if (childCount <= 0) {
    return { stepRanges: [], hasPending: false };
  }

  const union = mergeBlockRanges([...prevRanges, ...targetRanges], childCount);
  const stepIndices: number[] = [];
  let hasPending = false;

  for (const u of union) {
    let consecutiveFlips = 0;
    for (let i = u.start; i <= u.end; i += 1) {
      const wasLive = isIndexInRanges(i, prevRanges);
      const wantLive = isIndexInRanges(i, targetRanges);

      if (wasLive === wantLive) {
        consecutiveFlips = 0;
        if (wantLive) stepIndices.push(i);
        continue;
      }

      if (consecutiveFlips < MAX_CONSECUTIVE_TRANSITIONS) {
        consecutiveFlips += 1;
        if (wantLive) stepIndices.push(i);
        continue;
      }

      if (wantLive && mustBeLive.has(i)) {
        if (i > u.start && !mustBeLive.has(i - 1)) {
          const prevWasLive = isIndexInRanges(i - 1, prevRanges);
          if (prevWasLive) {
            stepIndices.push(i - 1);
          } else if (stepIndices.length > 0 && stepIndices[stepIndices.length - 1] === i - 1) {
            stepIndices.pop();
          }
          hasPending = true;
          consecutiveFlips = 1;
          stepIndices.push(i);
          continue;
        }
        stepIndices.push(i);
        consecutiveFlips += 1;
        continue;
      }

      hasPending = true;
      consecutiveFlips = 0;
      if (wasLive) stepIndices.push(i);
    }
  }

  if (!hasPending) {
    return { stepRanges: [...targetRanges], hasPending: false };
  }

  stepIndices.sort((a, b) => a - b);
  const stepRanges: BlockRange[] = [];
  for (let k = 0; k < stepIndices.length; k += 1) {
    const idx = stepIndices[k]!;
    const last = stepRanges[stepRanges.length - 1];
    if (last && idx <= last.end + 1) {
      if (idx > last.end) stepRanges[stepRanges.length - 1] = { start: last.start, end: idx };
    } else {
      stepRanges.push({ start: idx, end: idx });
    }
  }
  return { stepRanges, hasPending: true };
}

function buildDecorationsForRanges(
  doc: ProseMirrorNode,
  ranges: readonly BlockRange[],
): Readonly<{ decorations: DecorationSet; livePosIntervals: PosInterval[]; liveCount: number }> {
  const count = doc.childCount;
  if (count === 0 || ranges.length === 0) {
    return { decorations: DecorationSet.empty, livePosIntervals: [], liveCount: 0 };
  }
  const decos: Decoration[] = [];
  const intervals: PosInterval[] = [];
  let rangeIdx = 0;
  let pos = 0;
  let currentIntervalStart = -1;

  for (let i = 0; i < count && rangeIdx < ranges.length; i += 1) {
    const child = doc.child(i);
    const size = child.nodeSize;
    const range = ranges[rangeIdx]!;
    if (i >= range.start && i <= range.end) {
      if (currentIntervalStart < 0) currentIntervalStart = pos;
      decos.push(Decoration.node(pos, pos + size, {}, LIVE_DECO_SPEC));
      if (i === range.end) {
        intervals.push({ from: currentIntervalStart, to: pos + size });
        currentIntervalStart = -1;
        rangeIdx += 1;
      }
    }
    pos += size;
  }

  return {
    decorations: decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty,
    livePosIntervals: intervals,
    liveCount: decos.length,
  };
}

function hasLiveDecoration(decorations: readonly Decoration[]): boolean {
  for (let i = 0; i < decorations.length; i += 1) {
    if ((decorations[i]!.spec as { mdwVLive?: boolean } | undefined)?.mdwVLive) {
      return true;
    }
  }
  return false;
}

function isStrictlyInsideIntervals(pos: number, intervals: readonly PosInterval[]): boolean {
  for (let i = 0; i < intervals.length; i += 1) {
    const interval = intervals[i]!;
    if (pos > interval.from && pos < interval.to) return true;
    if (pos <= interval.from) return false;
  }
  return false;
}

function findScrollContainer(element: HTMLElement): HTMLElement | null {
  const win = element.ownerDocument.defaultView;
  if (!win) return null;
  let current = element.parentElement;
  while (current && current !== element.ownerDocument.body && current !== element.ownerDocument.documentElement) {
    const overflowY = win.getComputedStyle(current).overflowY;
    if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function getBlockElements(view: EditorView): HTMLElement[] | HTMLCollection {
  const children = view.dom.children;
  if (children.length === view.state.doc.childCount) {
    return children;
  }
  const elements: HTMLElement[] = [];
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i] as HTMLElement;
    if (child.classList.contains("ProseMirror-gapcursor") || child.classList.contains("ProseMirror-widget")) {
      continue;
    }
    elements.push(child);
  }
  return elements;
}

function findFirstBlockBelowY(elements: HTMLElement[] | HTMLCollection, targetY: number): number {
  let low = 0;
  let high = elements.length - 1;
  let result = elements.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const rect = (elements[mid] as HTMLElement).getBoundingClientRect();
    if (rect.bottom >= targetY) {
      result = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return result;
}

function findLastBlockAboveY(elements: HTMLElement[] | HTMLCollection, targetY: number): number {
  let low = 0;
  let high = elements.length - 1;
  let result = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const rect = (elements[mid] as HTMLElement).getBoundingClientRect();
    if (rect.top <= targetY) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
}

function wrapLiveNodeView(
  node: ProseMirrorNode,
  inner: NodeView,
): NodeView {
  let currentNode = node;
  const origUpdate = typeof inner.update === "function" ? inner.update.bind(inner) : null;

  const wrapper: NodeView = {
    dom: inner.dom,
    ...(inner.contentDOM !== undefined ? { contentDOM: inner.contentDOM } : {}),
    update(nextNode, decorations, innerDecorations) {
      if (!hasLiveDecoration(decorations)) {
        return false;
      }
      if (origUpdate) {
        const ok = origUpdate(nextNode, decorations, innerDecorations);
        if (ok) currentNode = nextNode;
        return ok;
      }
      if (!nextNode.sameMarkup(currentNode)) return false;
      currentNode = nextNode;
      return true;
    },
  };

  if (typeof inner.selectNode === "function") wrapper.selectNode = () => inner.selectNode!();
  if (typeof inner.deselectNode === "function") wrapper.deselectNode = () => inner.deselectNode!();
  if (typeof inner.setSelection === "function") {
    wrapper.setSelection = (anchor, head, root) => inner.setSelection!(anchor, head, root);
  }
  if (typeof inner.stopEvent === "function") wrapper.stopEvent = (event) => inner.stopEvent!(event);
  if (typeof inner.ignoreMutation === "function") {
    wrapper.ignoreMutation = (mutation) => inner.ignoreMutation!(mutation);
  }
  if (typeof inner.destroy === "function") wrapper.destroy = () => inner.destroy!();

  return wrapper;
}

function createNativeLiveBlockView(
  node: ProseMirrorNode,
  ownerDocument: Document,
): NodeView {
  let currentNode = node;
  const spec = node.type.spec.toDOM!(node);
  const rendered = DOMSerializer.renderSpec(ownerDocument, spec);
  const dom = rendered.dom as HTMLElement;
  const contentDOM = rendered.contentDOM ?? undefined;

  return {
    dom,
    ...(contentDOM !== undefined ? { contentDOM } : {}),
    update(nextNode, decorations) {
      if (!hasLiveDecoration(decorations)) {
        return false;
      }
      if (!nextNode.sameMarkup(currentNode)) {
        return false;
      }
      currentNode = nextNode;
      return true;
    },
  };
}

function createHollowBlockView(
  node: ProseMirrorNode,
  view: EditorView,
  pluginKey: PluginKey<VirtualState>,
  heightCache: WeakMap<ProseMirrorNode, number>,
): NodeView {
  let currentNode = node;
  const dom = view.dom.ownerDocument.createElement("div");
  dom.className = "mdw-vblock";
  dom.setAttribute("data-mdw-vblock", node.type.name);
  dom.contentEditable = "false";
  let currentHeight = Math.round(getBlockHeight(node, heightCache));
  dom.style.height = `${currentHeight}px`;

  return {
    dom,
    update(nextNode, decorations) {
      const vState = pluginKey.getState(view.state);
      if (!vState?.active || hasLiveDecoration(decorations)) {
        return false;
      }
      if (nextNode === currentNode) {
        return true;
      }
      if (nextNode.type !== currentNode.type) {
        return false;
      }
      currentNode = nextNode;
      const nextHeight = Math.round(getBlockHeight(nextNode, heightCache));
      if (nextHeight !== currentHeight) {
        currentHeight = nextHeight;
        dom.style.height = `${nextHeight}px`;
      }
      return true;
    },
    ignoreMutation() {
      return true;
    },
  };
}

export function createBlockVirtualization(options: {
  option: boolean | MarkdownEditorVirtualizationOptions | undefined;
  schema: Schema;
}) {
  const config = normalizeVirtualizationOptions(options.option);
  if (!config.enabled) {
    return null;
  }

  const pluginKey = new PluginKey<VirtualState>("markoraBlockVirtualization");
  const heightCache = new WeakMap<ProseMirrorNode, number>();
  const triggerMarginPx = Math.max(200, Math.floor(config.overscanPx * 0.35));

  function createStateFromLiveRanges(
    doc: ProseMirrorNode,
    viewportRange: BlockRange,
    liveRanges: readonly BlockRange[],
    pendingLiveRanges: readonly BlockRange[] | null,
    forceMaterializeAll: boolean,
  ): VirtualState {
    const count = doc.childCount;
    const clampedViewport: BlockRange = {
      start: clampBlockIndex(viewportRange.start, count),
      end: clampBlockIndex(viewportRange.end, count),
    };
    const built = buildDecorationsForRanges(doc, liveRanges);
    return {
      active: true,
      forceMaterializeAll,
      viewportRange: clampedViewport,
      liveRanges,
      pendingLiveRanges,
      livePosIntervals: built.livePosIntervals,
      liveCount: built.liveCount,
      decorations: built.decorations,
    };
  }

  function createState(
    doc: ProseMirrorNode,
    selection: Selection,
    viewportRange: BlockRange,
    wasActive: boolean,
    forceMaterializeAll: boolean,
    prevLiveRanges?: readonly BlockRange[] | null,
  ): VirtualState {
    const count = doc.childCount;
    const active = count >= config.minBlocks || (wasActive && count > 0);
    if (!active) {
      return {
        active: false,
        forceMaterializeAll: false,
        viewportRange: { start: 0, end: Math.max(0, count - 1) },
        liveRanges: [],
        pendingLiveRanges: null,
        livePosIntervals: [],
        liveCount: 0,
        decorations: DecorationSet.empty,
      };
    }

    // If a previously-virtualized document shrunk below minBlocks or print is active,
    // materialize every block cleanly in one pass so no block remains hollow. Preserve
    // viewportRange during print so afterprint immediately restores the prior window.
    if (forceMaterializeAll || count < config.minBlocks) {
      const fullRange: BlockRange = { start: 0, end: count - 1 };
      return createStateFromLiveRanges(
        doc,
        forceMaterializeAll ? viewportRange : fullRange,
        [fullRange],
        null,
        forceMaterializeAll,
      );
    }

    const clampedViewport: BlockRange = {
      start: clampBlockIndex(viewportRange.start, count),
      end: clampBlockIndex(viewportRange.end, count),
    };
    const selRanges = selectionBlockRanges(doc, selection);
    const targetLiveRanges = mergeBlockRanges([clampedViewport, ...selRanges], count);

    if (prevLiveRanges && prevLiveRanges.length > 0) {
      const { stepRanges, hasPending } = splitTransitionRanges(
        prevLiveRanges,
        targetLiveRanges,
        getMustBeLiveIndices(doc, selection),
        count,
      );
      if (hasPending) {
        return createStateFromLiveRanges(doc, clampedViewport, stepRanges, targetLiveRanges, false);
      }
    }

    return createStateFromLiveRanges(doc, clampedViewport, targetLiveRanges, null, false);
  }

  const plugin = new Plugin<VirtualState>({
    key: pluginKey,
    state: {
      init(_config, state) {
        if (state.doc.childCount < config.minBlocks) {
          return createState(state.doc, state.selection, { start: 0, end: Math.max(0, state.doc.childCount - 1) }, false, false);
        }
        const initialViewport = estimateInitialViewportRange(
          state.doc,
          state.selection,
          heightCache,
          Math.max(INITIAL_WINDOW_PX, config.overscanPx * 2 + 800),
        );
        return createState(state.doc, state.selection, initialViewport, false, false);
      },
      apply(tr: Transaction, prev: VirtualState, oldState: EditorState, newState: EditorState) {
        const meta = tr.getMeta(pluginKey) as VirtualMeta | undefined;
        const count = newState.doc.childCount;
        const nextForceAll = meta?.forceMaterializeAll ?? prev.forceMaterializeAll;

        if (!prev.active && count < config.minBlocks) {
          return prev;
        }

        if (!prev.active && count >= config.minBlocks) {
          const initialViewport = meta?.viewportRange ?? estimateInitialViewportRange(
            newState.doc,
            newState.selection,
            heightCache,
            Math.max(INITIAL_WINDOW_PX, config.overscanPx * 2 + 800),
          );
          return createState(newState.doc, newState.selection, initialViewport, false, nextForceAll);
        }

        if (meta?.flushPending) {
          if (!prev.pendingLiveRanges || count < config.minBlocks || prev.forceMaterializeAll) {
            return prev.pendingLiveRanges ? { ...prev, pendingLiveRanges: null } : prev;
          }
          const targetRanges = mergeBlockRanges(
            [...prev.pendingLiveRanges, ...selectionBlockRanges(newState.doc, newState.selection)],
            count,
          );
          return createStateFromLiveRanges(newState.doc, prev.viewportRange, targetRanges, null, false);
        }

        if (meta) {
          const nextViewport = meta.viewportRange ?? prev.viewportRange;
          const nextState = createState(
            newState.doc,
            newState.selection,
            nextViewport,
            true,
            nextForceAll,
            tr.docChanged ? null : prev.liveRanges,
          );
          if (
            !tr.docChanged
            && prev.forceMaterializeAll === nextState.forceMaterializeAll
            && prev.pendingLiveRanges === nextState.pendingLiveRanges
            && blockRangesEqual(prev.liveRanges, nextState.liveRanges)
          ) {
            return prev;
          }
          return nextState;
        }

        const selRanges = selectionBlockRanges(newState.doc, newState.selection);
        const selCovered = selRanges.every((r) => rangesContain(prev.liveRanges, r));

        // O(1) hot path for ordinary cursor movement inside an already-materialized block!
        if (!tr.docChanged) {
          if (selCovered) return prev;
          return createState(
            newState.doc,
            newState.selection,
            prev.viewportRange,
            true,
            prev.forceMaterializeAll,
            prev.liveRanges,
          );
        }

        if (count === oldState.doc.childCount && selCovered && !prev.forceMaterializeAll && count >= config.minBlocks) {
          const mappedDecos = prev.decorations.map(tr.mapping, newState.doc);
          if (mappedDecos.find().length === prev.liveCount) {
            const mappedIntervals = prev.livePosIntervals.map((iv) => ({
              from: tr.mapping.map(iv.from, -1),
              to: tr.mapping.map(iv.to, 1),
            }));
            return {
              ...prev,
              livePosIntervals: mappedIntervals,
              decorations: mappedDecos,
            };
          }
        }

        // Detect whole-document replacement steps (e.g. y-prosemirror remote Yjs
        // convergence) where `tr.mapping` would collapse every interval to [0, size].
        // Keep the user's clamped viewport window intact instead of materializing
        // the entire document or jumping back to selection on every remote edit.
        const isWholeDocReplace = tr.steps.some((step) => {
          const map = step.getMap();
          let spansWhole = false;
          map.forEach((oldStart, oldEnd) => {
            if (oldStart === 0 && oldEnd === oldState.doc.content.size && oldEnd > 0) {
              spansWhole = true;
            }
          });
          return spansWhole;
        });

        if (isWholeDocReplace && !prev.forceMaterializeAll && count >= config.minBlocks) {
          return createState(newState.doc, newState.selection, prev.viewportRange, true, false);
        }

        // Preserve all previously-live blocks across structural edits (Enter, Backspace,
        // Undo, Paste) by mapping their positions through `tr.mapping` instead of dropping
        // distant ranges simultaneously with the edit (which could trigger ViewTreeUpdater
        // cascade recreation on untouched visible blocks). Skip this path on whole-document
        // replacements (e.g. resetMarkdown) where mapped ranges would span the entire doc.
        if (!prev.forceMaterializeAll && count >= config.minBlocks && prev.livePosIntervals.length > 0) {
          const mappedRanges = mapIntervalsToBlockRanges(newState.doc, prev.livePosIntervals, tr);
          let mappedCount = 0;
          for (let i = 0; i < mappedRanges.length; i += 1) {
            mappedCount += mappedRanges[i]!.end - mappedRanges[i]!.start + 1;
          }
          const maxExpectedLive = prev.liveCount + Math.abs(count - oldState.doc.childCount) + 64;
          if (mappedCount <= maxExpectedLive) {
            const nextLive = mergeBlockRanges([...mappedRanges, ...selRanges], count);
            const countDelta = count - oldState.doc.childCount;
            const nextViewport: BlockRange = {
              start: clampBlockIndex(prev.viewportRange.start, count),
              end: clampBlockIndex(prev.viewportRange.end + Math.max(0, countDelta), count),
            };
            const { stepRanges, hasPending } = splitTransitionRanges(
              mappedRanges,
              nextLive,
              getMustBeLiveIndices(newState.doc, newState.selection),
              count,
            );
            return createStateFromLiveRanges(
              newState.doc,
              nextViewport,
              hasPending ? stepRanges : nextLive,
              hasPending ? nextLive : null,
              false,
            );
          }
          const resetViewport = estimateInitialViewportRange(
            newState.doc,
            newState.selection,
            heightCache,
            Math.max(INITIAL_WINDOW_PX, config.overscanPx * 2 + 800),
          );
          return createState(newState.doc, newState.selection, resetViewport, true, false);
        }

        return createState(newState.doc, newState.selection, prev.viewportRange, true, prev.forceMaterializeAll);
      },
    },
    props: {
      decorations(state) {
        const vState = pluginKey.getState(state);
        return vState?.active ? vState.decorations : null;
      },
    },
    view(editorView) {
      const ownerWindow = editorView.dom.ownerDocument.defaultView;
      if (!ownerWindow) return {};

      let scrollContainer: HTMLElement | null = null;
      let scrollTarget: EventTarget | null = null;
      let resizeObserver: ResizeObserver | null = null;
      let rafId = 0;
      let destroyed = false;
      let pendingFlushQueued = false;

      const dispatchVirtualMeta = (meta: VirtualMeta) => {
        const tr = editorView.state.tr
          .setMeta(pluginKey, meta)
          .setMeta("addToHistory", false);
        setBuiltinMarkdownEditorTransactionOrigin(tr, "command");
        setMarkdownEditorTransactionEmitChange(tr, false);
        setMarkdownEditorSilentViewTransaction(tr);
        editorView.dispatch(tr);
      };

      const flushPendingPass = () => {
        if (destroyed || editorView.isDestroyed || editorView.composing) return;
        const vState = pluginKey.getState(editorView.state);
        if (!vState?.pendingLiveRanges) return;
        dispatchVirtualMeta({ flushPending: true });
      };

      const schedulePendingFlush = () => {
        if (destroyed || pendingFlushQueued) return;
        pendingFlushQueued = true;
        Promise.resolve().then(() => {
          pendingFlushQueued = false;
          flushPendingPass();
        });
      };

      const ensureScrollListeners = () => {
        if (destroyed || scrollTarget) return;
        scrollContainer = findScrollContainer(editorView.dom);
        scrollTarget = scrollContainer ?? ownerWindow;
        scrollTarget.addEventListener("scroll", onScroll, { passive: true });
        if (scrollContainer && typeof ownerWindow.ResizeObserver === "function") {
          resizeObserver = new ownerWindow.ResizeObserver(() => scheduleSync(false));
          resizeObserver.observe(scrollContainer);
        }
      };

      const syncAttribute = () => {
        const vState = pluginKey.getState(editorView.state);
        if (vState?.active) {
          editorView.dom.setAttribute("data-mdw-virtualized", "true");
        } else {
          editorView.dom.removeAttribute("data-mdw-virtualized");
        }
      };

      const syncViewport = (force = false) => {
        rafId = 0;
        if (destroyed || editorView.isDestroyed || editorView.composing) return;
        ensureScrollListeners();
        const vState = pluginKey.getState(editorView.state);
        if (!vState || !vState.active || vState.forceMaterializeAll) return;

        const doc = editorView.state.doc;
        const docCount = doc.childCount;
        if (docCount < config.minBlocks) return;

        const container = scrollContainer && scrollContainer.isConnected
          ? scrollContainer
          : (scrollContainer = findScrollContainer(editorView.dom));

        const vpTop = container ? container.getBoundingClientRect().top : 0;
        const vpHeight = container ? container.clientHeight : ownerWindow.innerHeight;
        if (vpHeight <= 0) return;
        const vpBottom = vpTop + vpHeight;

        const elements = getBlockElements(editorView);
        if (elements.length !== docCount || elements.length === 0) return;

        // Hysteresis check: avoid dispatching transactions during small scroll steps
        // while the viewport is comfortably inside the current materialized window.
        if (!force) {
          const curStart = clampBlockIndex(vState.viewportRange.start, docCount);
          const curEnd = clampBlockIndex(vState.viewportRange.end, docCount);
          const firstRect = (elements[curStart] as HTMLElement).getBoundingClientRect();
          const lastRect = (elements[curEnd] as HTMLElement).getBoundingClientRect();
          const topOk = curStart === 0 || firstRect.top <= vpTop - triggerMarginPx;
          const bottomOk = curEnd === docCount - 1 || lastRect.bottom >= vpBottom + triggerMarginPx;
          if (topOk && bottomOk) return;
        }

        const nextStart = findFirstBlockBelowY(elements, vpTop - config.overscanPx);
        const nextEnd = findLastBlockAboveY(elements, vpBottom + config.overscanPx);
        const nextRange: BlockRange = {
          start: Math.min(nextStart, nextEnd),
          end: Math.max(nextStart, nextEnd),
        };

        if (nextRange.start === vState.viewportRange.start && nextRange.end === vState.viewportRange.end) {
          return;
        }

        // Batch-measure outgoing live blocks in ONE clean read pass BEFORE any DOM writes
        // so swapping live -> hollow causes zero read/write layout thrashing!
        for (const liveRange of vState.liveRanges) {
          for (let i = liveRange.start; i <= liveRange.end && i < docCount; i += 1) {
            if (i < nextRange.start || i > nextRange.end) {
              const el = elements[i] as HTMLElement | undefined;
              if (el && !el.hasAttribute("data-mdw-vblock")) {
                const h = el.getBoundingClientRect().height;
                if (h > 0) heightCache.set(doc.child(i), h);
              }
            }
          }
        }

        // Capture a scroll-compensation anchor whenever newly materializing blocks lie
        // above our visible reference block (e.g. scrolling upward OR jumping across a
        // long document to a search match / heading where surrounding blocks were hollow).
        // Prefer an already-visible selection block as the anchor so a jumped-to cursor
        // or search hit stays pinned to the exact pixel while neighboring blocks mount.
        let visibleIdx = -1;
        const selHeadIdx = clampBlockIndex(editorView.state.selection.$head.index(0), docCount);
        const selHeadEl = elements[selHeadIdx] as HTMLElement | undefined;
        if (selHeadEl) {
          const selRect = selHeadEl.getBoundingClientRect();
          if (selRect.bottom >= vpTop && selRect.top <= vpBottom) {
            visibleIdx = selHeadIdx;
          }
        }
        if (visibleIdx < 0) {
          visibleIdx = findFirstBlockBelowY(elements, vpTop);
        }

        const aboveEnd = Math.min(visibleIdx - 1, nextRange.end);
        const materializingAbove =
          (nextRange.start < vState.viewportRange.start)
          || (nextRange.start <= aboveEnd && !rangesContain(vState.liveRanges, { start: nextRange.start, end: aboveEnd }));

        let anchorTopBefore: number | null = null;
        if (materializingAbove && visibleIdx >= 0) {
          const anchorEl = elements[visibleIdx] as HTMLElement | undefined;
          anchorTopBefore = anchorEl ? anchorEl.getBoundingClientRect().top : null;
        }

        dispatchVirtualMeta({ viewportRange: nextRange });
        // Complete pass 2 synchronously inside the same animation frame (before browser
        // paint) so scroll compensation measures the fully materialized viewport.
        flushPendingPass();

        if (anchorTopBefore !== null && visibleIdx >= 0 && !editorView.isDestroyed) {
          const nextElements = getBlockElements(editorView);
          const nextAnchorEl = nextElements[visibleIdx] as HTMLElement | undefined;
          if (nextAnchorEl) {
            const delta = nextAnchorEl.getBoundingClientRect().top - anchorTopBefore;
            if (Math.abs(delta) > 0.5) {
              if (container) {
                container.scrollTop += delta;
              } else {
                ownerWindow.scrollBy(0, delta);
              }
            }
          }
        }
      };

      const scheduleSync = (force = false) => {
        if (destroyed) return;
        if (force) {
          if (rafId) {
            ownerWindow.cancelAnimationFrame(rafId);
            rafId = 0;
          }
          rafId = ownerWindow.requestAnimationFrame(() => syncViewport(true));
          return;
        }
        if (!rafId) {
          rafId = ownerWindow.requestAnimationFrame(() => syncViewport(false));
        }
      };

      const onScroll = () => scheduleSync(false);
      const onResize = () => scheduleSync(true);
      const onBeforePrint = () => {
        if (destroyed || editorView.isDestroyed) return;
        const vState = pluginKey.getState(editorView.state);
        if (!vState?.active || vState.forceMaterializeAll) return;
        dispatchVirtualMeta({ forceMaterializeAll: true });
      };
      const onAfterPrint = () => {
        if (destroyed || editorView.isDestroyed) return;
        const vState = pluginKey.getState(editorView.state);
        if (!vState?.forceMaterializeAll) return;
        dispatchVirtualMeta({ forceMaterializeAll: false });
        flushPendingPass();
        scheduleSync(true);
      };

      ownerWindow.addEventListener("resize", onResize, { passive: true });
      ownerWindow.addEventListener("beforeprint", onBeforePrint);
      ownerWindow.addEventListener("afterprint", onAfterPrint);

      syncAttribute();
      scheduleSync(true);

      return {
        update(view, prevState) {
          syncAttribute();
          const vState = pluginKey.getState(view.state);
          if (vState?.pendingLiveRanges) {
            schedulePendingFlush();
          }
          if (view.state.doc !== prevState.doc || !view.state.selection.eq(prevState.selection)) {
            if (vState?.active) {
              scheduleSync(false);
            }
          }
        },
        destroy() {
          destroyed = true;
          if (rafId) {
            ownerWindow.cancelAnimationFrame(rafId);
            rafId = 0;
          }
          scrollTarget?.removeEventListener("scroll", onScroll);
          scrollTarget = null;
          ownerWindow.removeEventListener("resize", onResize);
          ownerWindow.removeEventListener("beforeprint", onBeforePrint);
          ownerWindow.removeEventListener("afterprint", onAfterPrint);
          resizeObserver?.disconnect();
          resizeObserver = null;
          editorView.dom.removeAttribute("data-mdw-virtualized");
        },
      };
    },
  });

  function wrapNodeViews(baseNodeViews: Record<string, NodeViewConstructor>): Record<string, NodeViewConstructor> {
    const wrapped: Record<string, NodeViewConstructor> = { ...baseNodeViews };
    const topMatch = options.schema.topNodeType.contentMatch;

    for (const [name, nodeType] of Object.entries(options.schema.nodes)) {
      if (name === "doc" || !nodeType.isBlock || nodeType.isText) continue;
      if (!topMatch.matchType(nodeType)) continue;
      if (!baseNodeViews[name] && !nodeType.spec.toDOM) continue;

      const baseFactory = baseNodeViews[name];
      wrapped[name] = (node, view, getPos, decorations, innerDecorations) => {
        const vState = pluginKey.getState(view.state);
        if (!vState || !vState.active) {
          return baseFactory
            ? baseFactory(node, view, getPos, decorations, innerDecorations)
            : (undefined as unknown as NodeView);
        }

        if (hasLiveDecoration(decorations)) {
          if (baseFactory) {
            const inner = baseFactory(node, view, getPos, decorations, innerDecorations);
            return inner ? wrapLiveNodeView(node, inner) : (undefined as unknown as NodeView);
          }
          return createNativeLiveBlockView(node, view.dom.ownerDocument);
        }

        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos === "number" && isStrictlyInsideIntervals(pos, vState.livePosIntervals)) {
          return baseFactory
            ? baseFactory(node, view, getPos, decorations, innerDecorations)
            : (undefined as unknown as NodeView);
        }

        return createHollowBlockView(node, view, pluginKey, heightCache);
      };
    }

    return wrapped;
  }

  return Object.freeze({
    plugin,
    pluginKey,
    wrapNodeViews,
  });
}
