import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { MarkdownEditor } from "markora";
import { Selection, TextSelection } from "markora/extension-api";
import type { DocumentController } from "./DocumentController";
import type { SourceEditorHandle, SourceSyncTarget, SourceViewState } from "./SourceEditor";

function computeRichCursorViewportY(editor: MarkdownEditor, viewport: HTMLDivElement | null, pos: number): number | undefined {
  if (!viewport) return undefined;
  try {
    const coords = editor.view.coordsAtPos(pos);
    const vpRect = viewport.getBoundingClientRect();
    const relY = coords.top - vpRect.top;
    if (relY >= 0 && relY <= viewport.clientHeight) return relY;
  } catch { /* ignore */ }
  return undefined;
}

function alignRichScrollToCaret(editor: MarkdownEditor, viewport: HTMLDivElement, pos: number, preferredViewportY?: number) {
  try {
    const coords = editor.view.coordsAtPos(pos);
    const vpRect = viewport.getBoundingClientRect();
    const targetY = preferredViewportY !== undefined
      ? Math.max(24, Math.min(viewport.clientHeight - 48, preferredViewportY))
      : Math.round(viewport.clientHeight * 0.35);
    const delta = coords.top - (vpRect.top + targetY);
    if (Math.abs(delta) > 4) {
      viewport.scrollTop = Math.max(0, viewport.scrollTop + delta);
    }
  } catch { /* ignore */ }
}

/** Owns the rich/source transition and its view checkpoint. Failed parsing and
 * conversion review leave the current editing surface active. */
export function useSourceMode({ controller, editorRef, sourceEditorRef, viewportRef,
  finishEditing, onSourceEntry, onError }: {
  controller: DocumentController;
  editorRef: RefObject<MarkdownEditor | null>;
  sourceEditorRef: RefObject<SourceEditorHandle | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  finishEditing(): boolean;
  onSourceEntry(markdown: string): void;
  onError(cause: unknown, fallback: string): void;
}) {
  const sourceModeRef = useRef(false);
  const baseline = useRef(controller.markdown);
  const savedView = useRef<SourceViewState | undefined>(undefined);
  const syncTarget = useRef<SourceSyncTarget | undefined>(undefined);
  const richScroll = useRef(0);
  const focusFrame = useRef<number | null>(null);
  const [sourceMode, setSourceMode] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  useEffect(() => () => {
    if (focusFrame.current !== null) window.cancelAnimationFrame(focusFrame.current);
  }, []);

  const toggleSourceMode = useCallback((acceptConversion = false) => {
    acceptConversion = acceptConversion === true;
    if (editorRef.current?.view.composing || sourceEditorRef.current?.isComposing()) return;
    if (document.querySelector("dialog[open]") && !acceptConversion) return;
    controller.history.breakGroup();
    if (sourceModeRef.current) {
      const captured = sourceEditorRef.current?.captureView();
      savedView.current = captured;
      const editor = editorRef.current;
      try {
        if (controller.markdown !== baseline.current) {
          editor?.commands.reconcileMarkdown(controller.markdown);
        }
      } catch (cause) {
        onError(cause, "The Markdown source could not be rendered.");
        return;
      }

      // Sync Source cursor -> Rich ProseMirror selection via core's MarkdownSourceMap.
      let syncedRichHead: number | null = null;
      if (captured && editor && !editor.isDestroyed && typeof editor.getMarkdownWithSourceMap === "function") {
        try {
          const sourceMap = editor.getMarkdownWithSourceMap();
          const pmAnchor = sourceMap.markdownOffsetToPos(captured.selection.anchor, captured.markdown);
          const pmHead = sourceMap.markdownOffsetToPos(captured.selection.head, captured.markdown);
          const doc = editor.view.state.doc;
          const clampPos = (p: number) => Math.max(0, Math.min(doc.content.size, p));
          const $anchor = doc.resolve(clampPos(pmAnchor));
          const $head = doc.resolve(clampPos(pmHead));
          const nextSelection = pmAnchor === pmHead
            ? ($head.parent.inlineContent ? TextSelection.create(doc, $head.pos) : Selection.near($head, 1))
            : TextSelection.between($anchor, $head);
          syncedRichHead = nextSelection.head;
          if (!editor.view.state.selection.eq(nextSelection)) {
            editor.view.dispatch(editor.view.state.tr.setSelection(nextSelection).setMeta("addToHistory", false));
          }
        } catch { /* fall back to existing rich selection */ }
      }

      sourceModeRef.current = false;
      setSourceMode(false);
      if (focusFrame.current !== null) window.cancelAnimationFrame(focusFrame.current);
      const preferredY = captured?.cursorViewportY;
      focusFrame.current = window.requestAnimationFrame(() => {
        focusFrame.current = null;
        if (sourceModeRef.current) return;
        const currentEditor = editorRef.current;
        const viewport = viewportRef.current;
        if (syncedRichHead !== null && currentEditor && !currentEditor.isDestroyed && viewport) {
          currentEditor.focus();
          alignRichScrollToCaret(currentEditor, viewport, syncedRichHead, preferredY);
        } else {
          if (viewport) viewport.scrollTop = richScroll.current;
          currentEditor?.focus();
        }
      });
      return;
    }
    const editor = editorRef.current;
    if (!finishEditing()) return;
    const issues = editor?.state.tableIssues() ?? [];
    if (issues.length && !acceptConversion) {
      setWarning([...new Set(issues.map(issue => issue.message))].join(" "));
      return;
    }
    richScroll.current = viewportRef.current?.scrollTop ?? 0;
    editor?.flushChange();

    // Sync Rich ProseMirror selection -> Source Markdown offset via core's MarkdownSourceMap.
    let nextSyncTarget: SourceSyncTarget | undefined;
    if (editor && !editor.isDestroyed && typeof editor.getMarkdownWithSourceMap === "function") {
      try {
        const sourceMap = editor.getMarkdownWithSourceMap();
        const { anchor, head } = editor.view.state.selection;
        nextSyncTarget = {
          selection: {
            anchor: sourceMap.posToMarkdownOffset(anchor),
            head: sourceMap.posToMarkdownOffset(head),
          },
          cursorViewportY: computeRichCursorViewportY(editor, viewportRef.current, head),
        };
      } catch { /* fall back to savedView / start */ }
    }
    syncTarget.current = nextSyncTarget;

    onSourceEntry(controller.markdown);
    baseline.current = controller.markdown;
    sourceModeRef.current = true;
    setSourceMode(true);
  }, [controller, editorRef, sourceEditorRef, viewportRef, finishEditing, onSourceEntry, onError]);

  return {
    sourceMode, sourceModeRef, savedView: savedView.current, syncTarget: syncTarget.current,
    warning, dismissWarning: () => setWarning(null), toggleSourceMode,
    resetDocument(markdown: string) {
      baseline.current = markdown;
      savedView.current = undefined;
      syncTarget.current = undefined;
      richScroll.current = 0;
    },
    setRichBaseline(markdown: string) { baseline.current = markdown; },
    setMode(enabled: boolean, markdown: string) {
      baseline.current = markdown;
      savedView.current = undefined;
      syncTarget.current = undefined;
      richScroll.current = 0;
      if (sourceModeRef.current !== enabled) {
        sourceModeRef.current = enabled;
        setSourceMode(enabled);
      }
    },
    restoreSource(markdown: string, savedMarkdown: string) {
      sourceModeRef.current = true;
      syncTarget.current = undefined;
      onSourceEntry(markdown);
      baseline.current = savedMarkdown;
      setSourceMode(true);
    },
  };
}
