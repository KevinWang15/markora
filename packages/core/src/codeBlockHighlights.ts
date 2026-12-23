import { PluginKey } from "prosemirror-state";

export type CodeBlockHighlightRange = Readonly<{
  /** Outer ProseMirror document start position (inclusive). */
  from: number;
  /** Outer ProseMirror document end position (exclusive). */
  to: number;
  /** Ordered highlight/thread IDs covering this atomic segment. */
  ids: readonly string[];
  /** Primary highlight/thread ID for this segment. */
  primaryId: string;
  /** Number of overlapping highlights on this segment. */
  count: number;
  /** Whether the currently active thread covers this segment. */
  active: boolean;
  /** Whether the currently hovered thread covers this segment. */
  hovered: boolean;
  /** Highlight color preset or sanitized CSS color. */
  color?: string;
  /** Whether any covering thread has at least one comment message. */
  hasComments: boolean;
}>;

/**
 * Plugin key read by active CodeMirror code-block views to render highlight
 * decorations (such as `markora/comments`) inside fenced code blocks.
 */
export const codeBlockHighlightsPluginKey = new PluginKey<
  readonly CodeBlockHighlightRange[]
>("markoraCodeBlockHighlights");

type CodeBlockDomPositionResolver = (node: Node, offset: number) => number | null;

const activeCodeBlockResolvers = new WeakMap<HTMLElement, CodeBlockDomPositionResolver>();

/**
 * Register a DOM-point-to-outer-ProseMirror-position resolver for an active
 * CodeMirror host so read-only / native browser selections inside a code block
 * can be mapped accurately to ProseMirror document offsets.
 */
export function registerCodeBlockDomPositionResolver(
  host: HTMLElement,
  resolver: CodeBlockDomPositionResolver,
): () => void {
  activeCodeBlockResolvers.set(host, resolver);
  return () => {
    if (activeCodeBlockResolvers.get(host) === resolver) {
      activeCodeBlockResolvers.delete(host);
    }
  };
}

/**
 * If `node` lies inside an active CodeMirror code block host, resolve `(node, offset)`
 * to its exact outer ProseMirror document position; otherwise return `null`.
 */
export function resolveCodeBlockDomPosition(node: Node, offset: number): number | null {
  let cursor: Node | null = node;
  while (cursor) {
    if (cursor.nodeType === 1) {
      const resolver = activeCodeBlockResolvers.get(cursor as HTMLElement);
      if (resolver) {
        try {
          return resolver(node, offset);
        } catch {
          return null;
        }
      }
    }
    cursor = cursor.parentNode;
  }
  return null;
}
