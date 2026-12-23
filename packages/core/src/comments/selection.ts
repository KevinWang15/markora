import type { EditorView } from "prosemirror-view";
import { resolveCodeBlockDomPosition } from "../codeBlockHighlights";
import { extractCommentQuote, trimRangeWhitespace } from "./anchor";
import type { CommentSelectionRect, CommentSelectionSnapshot } from "./types";

function getRootSelection(view: EditorView): Selection | null {
  const root = view.dom.getRootNode() as Document | (ShadowRoot & {
    getSelection?: () => Selection | null;
  });
  if (typeof root.getSelection === "function") {
    return root.getSelection();
  }
  return view.dom.ownerDocument.getSelection();
}

function resolveDomPointToDocPos(view: EditorView, node: Node, offset: number): number | null {
  if (!view.dom.contains(node)) {
    return null;
  }

  // First check if the DOM point lies inside an active CodeMirror code block
  // (whose DOM is contenteditable="false" to ProseMirror).
  const codeBlockPos = resolveCodeBlockDomPosition(node, offset);
  if (codeBlockPos !== null) {
    return Math.max(0, Math.min(view.state.doc.content.size, codeBlockPos));
  }

  try {
    const pos = view.posAtDOM(node, offset);
    if (Number.isInteger(pos) && pos >= 0 && pos <= view.state.doc.content.size) {
      return pos;
    }
  } catch {
    return null;
  }

  return null;
}

function isNonZeroRect(rect: { left: number; top: number; right: number; bottom: number }): boolean {
  return (rect.right - rect.left) > 0 || (rect.bottom - rect.top) > 0 || rect.left !== 0 || rect.top !== 0;
}

function measureSelectionRect(
  view: EditorView,
  from: number,
  to: number,
  domRange: Range | null,
): CommentSelectionRect {
  if (domRange && typeof domRange.getBoundingClientRect === "function") {
    const rect = domRange.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return Object.freeze({
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      });
    }
  }

  try {
    const start = view.coordsAtPos(from);
    const end = view.coordsAtPos(to);
    const candidate = {
      left: Math.min(start.left, end.left),
      top: Math.min(start.top, end.top),
      right: Math.max(start.right, end.right),
      bottom: Math.max(start.bottom, end.bottom),
    };
    if (isNonZeroRect(candidate)) {
      return Object.freeze(candidate);
    }
  } catch {
    // Fall back to editor host rect below.
  }

  const box = view.dom.getBoundingClientRect();
  return Object.freeze({
    left: box.left,
    top: box.top,
    right: box.left,
    bottom: box.top,
  });
}

/**
 * Resolve the user's currently selected annotatable text range in BOTH editing
 * mode (`editable: true`) and read-only mode (`editable: false`), including
 * native browser drags across paragraphs, tables, callouts, links, and
 * passive/active CodeMirror code blocks.
 */
export function resolveAnnotatableSelection(
  view: EditorView,
  options?: Readonly<{ trimWhitespace?: boolean; allowModelFallback?: boolean }>,
): CommentSelectionSnapshot | null {
  if (view.isDestroyed || view.composing) {
    return null;
  }

  const trim = options?.trimWhitespace !== false;
  const domSelection = getRootSelection(view);
  let domRange: Range | null = null;
  let from: number | null = null;
  let to: number | null = null;
  let suppressModelFallback = false;

  if (domSelection && domSelection.rangeCount > 0) {
    const candidate = domSelection.getRangeAt(0);
    const startInside = view.dom.contains(candidate.startContainer);
    const endInside = view.dom.contains(candidate.endContainer);

    if (startInside && endInside) {
      if (!domSelection.isCollapsed) {
        const startPos = resolveDomPointToDocPos(view, candidate.startContainer, candidate.startOffset);
        const endPos = resolveDomPointToDocPos(view, candidate.endContainer, candidate.endOffset);
        if (startPos !== null && endPos !== null && startPos !== endPos) {
          from = Math.min(startPos, endPos);
          to = Math.max(startPos, endPos);
          domRange = candidate;
        }
      }
    } else if (
      !startInside
      && !endInside
      && !domSelection.isCollapsed
      && candidate.startContainer.isConnected
      && candidate.endContainer.isConnected
    ) {
      // User has an active non-collapsed selection outside the editor (e.g. in a sidebar).
      suppressModelFallback = true;
    }
  }

  // Fallback to ProseMirror model selection when DOM selection is empty/unavailable
  // (programmatic setSelection, keyboard selection, external toolbar actions, jsdom tests),
  // unless the user actively selected text outside the editor.
  if (
    from === null
    && to === null
    && !suppressModelFallback
    && options?.allowModelFallback !== false
  ) {
    const pmSel = view.state.selection;
    if (!pmSel.empty && pmSel.to > pmSel.from) {
      from = pmSel.from;
      to = pmSel.to;
    }
  }

  if (from === null || to === null || to <= from) {
    return null;
  }

  if (trim) {
    const trimmed = trimRangeWhitespace(view.state.doc, from, to);
    if (!trimmed) return null;
    from = trimmed.from;
    to = trimmed.to;
  }

  const extracted = extractCommentQuote(view.state.doc, from, to);
  if (!extracted) {
    return null;
  }

  return Object.freeze({
    from,
    to,
    text: extracted.quote.text,
    quote: extracted.quote,
    rect: measureSelectionRect(view, from, to, domRange),
  });
}

export function sameSelectionSnapshot(
  a: CommentSelectionSnapshot | null,
  b: CommentSelectionSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.from === b.from
    && a.to === b.to
    && a.text === b.text
    && Math.round(a.rect.left) === Math.round(b.rect.left)
    && Math.round(a.rect.top) === Math.round(b.rect.top)
  );
}
