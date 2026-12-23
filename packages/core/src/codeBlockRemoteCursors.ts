import { PluginKey } from "prosemirror-state";

export type CodeBlockRemoteCursor = Readonly<{
  clientId: number;
  name: string;
  color: string;
  colorLight?: string;
  /** Contrasting text color (`#ffffff` or `#000000`) for the floating name pill. */
  labelTextColor?: string;
  /** Whether the floating name pill is currently active/visible (false when idle-faded). */
  labelVisible?: boolean;
  /** Outer ProseMirror document anchor position. */
  anchor: number;
  /** Outer ProseMirror document head (caret) position. */
  head: number;
}>;

/**
 * Plugin key read by active CodeMirror code-block views to render remote
 * collaborator carets and selections inside fenced code blocks.
 *
 * Extensions (such as `markora/collab`) register a ProseMirror plugin under
 * this key whose state is the current list of remote cursors in outer
 * ProseMirror document coordinates.
 */
export const codeBlockRemoteCursorsPluginKey = new PluginKey<
  readonly CodeBlockRemoteCursor[]
>("markoraCodeBlockRemoteCursors");
