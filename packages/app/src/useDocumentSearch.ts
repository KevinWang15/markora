import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import type { MarkdownEditor } from "markora";
import type { DocumentController } from "./DocumentController";
import type { SourceEditorHandle } from "./SourceEditor";
import type { createSearchExtension } from "./searchExtension";
import { findTextMatches, type SearchMatch, type SearchOptions, type SearchResults } from "./search";

const EMPTY_SEARCH: SearchResults = { matches: [], truncated: false };

/** Scroll a rich-mode search match into view even while DOM focus remains in the
 * Find bar (where ProseMirror's built-in `scrollToSelection()` is a no-op). */
export function scrollRichMatchIntoView(
  editor: MarkdownEditor,
  viewport: HTMLElement | null,
  match: SearchMatch,
) {
  if (!viewport || editor.isDestroyed) return;
  const { view } = editor;

  let targetEl: HTMLElement | null = view.dom.querySelector<HTMLElement>(".app-search-current");
  let targetRect: Readonly<{ top: number; bottom: number; left: number; right: number }> | null = null;

  if (targetEl) {
    const rect = targetEl.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      targetRect = rect;
    } else {
      targetEl = null;
    }
  }

  if (!targetRect) {
    try {
      const coords = view.coordsAtPos(match.from);
      if (coords.bottom > coords.top || coords.right > coords.left) {
        targetRect = coords;
      }
    } catch {
      // Fall through to block DOM fallback below.
    }
  }

  if (!targetRect) {
    const doc = view.state.doc;
    const clampedPos = Math.max(0, Math.min(match.from, doc.content.size));
    const $pos = doc.resolve(clampedPos);
    const blockDom = $pos.depth >= 1 ? view.nodeDOM($pos.before(1)) : null;
    if (blockDom instanceof HTMLElement) {
      const rect = blockDom.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        targetEl = blockDom;
        targetRect = rect;
      }
    }
  }

  if (!targetRect) return;

  const vpRect = viewport.getBoundingClientRect();
  if (vpRect.height <= 0) return;

  // Keep a generous top safe margin so matches never hide underneath the floating Find bar.
  const topMargin = Math.min(120, vpRect.height * 0.3);
  const bottomMargin = Math.min(80, vpRect.height * 0.25);
  const outsideComfortBand =
    targetRect.top < vpRect.top + topMargin || targetRect.bottom > vpRect.bottom - bottomMargin;

  if (outsideComfortBand) {
    const targetMidY = (targetRect.top + targetRect.bottom) / 2;
    const vpMidY = vpRect.top + vpRect.height / 2;
    const delta = targetMidY - vpMidY;
    const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    viewport.scrollTop = Math.max(0, Math.min(maxScroll, viewport.scrollTop + delta));
  }

  if (targetEl) {
    let ancestor = targetEl.parentElement;
    while (ancestor && ancestor !== viewport) {
      if (ancestor.scrollWidth > ancestor.clientWidth + 1) {
        const ancRect = ancestor.getBoundingClientRect();
        const elRect = targetEl.getBoundingClientRect();
        if (elRect.left < ancRect.left + 16 || elRect.right > ancRect.right - 16) {
          const deltaX = (elRect.left + elRect.right) / 2 - (ancRect.left + ancRect.right) / 2;
          ancestor.scrollLeft = Math.max(0, ancestor.scrollLeft + deltaX);
        }
        break;
      }
      ancestor = ancestor.parentElement;
    }
  }
}

/** Search state belongs to the document; adapters apply it to the active view. */
export function useDocumentSearch({ controller, editorRef, sourceEditorRef, viewportRef, sourceMode,
  sourceModeRef, searchExtension, markdown, documentRevision, savingCopy }: {
  controller: DocumentController;
  editorRef: RefObject<MarkdownEditor | null>;
  sourceEditorRef: RefObject<SourceEditorHandle | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  sourceMode: boolean;
  sourceModeRef: RefObject<boolean>;
  searchExtension: ReturnType<typeof createSearchExtension>;
  markdown: string;
  documentRevision: number;
  savingCopy: boolean;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchOptions, setSearchOptions] = useState<SearchOptions>({ query: "", caseSensitive: false, wholeWord: false });
  const [replacement, setReplacement] = useState("");
  const [searchIndex, setSearchIndex] = useState(-1);
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const [revealRequest, setRevealRequest] = useState<Readonly<{ index: number; token: number }> | null>(null);
  const sourceMatches = useMemo(() => searchOpen && sourceMode
    ? findTextMatches(markdown.replace(/\r\n?/gu, "\n"), searchOptions) : EMPTY_SEARCH,
  [markdown, searchOptions, searchOpen, sourceMode]);
  const searchResults = sourceMode ? sourceMatches : editorRef.current?.extensions.get(searchExtension).state.getMatches() ?? EMPTY_SEARCH;

  useEffect(() => {
    editorRef.current?.extensions.get(searchExtension).commands.configure(searchOpen && !sourceMode ? searchOptions : null);
    setSearchIndex(-1);
  }, [searchOpen, sourceMode, searchOptions]);
  useEffect(() => {
    if (sourceMode) sourceEditorRef.current?.setSearch(searchOpen ? sourceMatches.matches : [], searchIndex);
  }, [sourceMode, searchOpen, sourceMatches, searchIndex, documentRevision]);

  // Jump to a specific occurrence once the document and options have settled (used by
  // "Search in Folder" results). Declared after the configure effect so it wins.
  useEffect(() => {
    if (!revealRequest || !searchOpen) return;
    const handle = editorRef.current?.extensions.get(searchExtension);
    if (!sourceModeRef.current) handle?.commands.configure(searchOptions);
    const result = sourceModeRef.current ? sourceMatches : handle?.state.getMatches() ?? EMPTY_SEARCH;
    setRevealRequest(null);
    if (!result.matches.length) return;
    const index = Math.min(revealRequest.index, result.matches.length - 1);
    setSearchIndex(index);
    if (sourceModeRef.current) {
      sourceEditorRef.current?.selectMatch(result.matches[index]);
    } else {
      handle?.commands.select(index);
      if (editorRef.current) scrollRichMatchIntoView(editorRef.current, viewportRef.current, result.matches[index]);
    }
  }, [revealRequest, searchOpen, searchOptions, sourceMatches, documentRevision]);

  const revealMatch = useCallback((options: SearchOptions, index: number) => {
    setSearchOptions(options);
    setSearchOpen(true);
    setRevealRequest(current => ({ index, token: (current?.token ?? 0) + 1 }));
  }, []);

  const openSearch = useCallback(() => {
    if (document.querySelector("dialog[open]")) return;
    setSearchOpen(true);
    setSearchFocusRequest(value => value + 1);
  }, []);
  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    if (sourceModeRef.current) sourceEditorRef.current?.focus();
    else editorRef.current?.focus();
  }, []);
  const nextMatch = (direction: 1 | -1) => {
    const handle = editorRef.current?.extensions.get(searchExtension);
    if (!sourceModeRef.current) handle?.commands.configure(searchOptions);
    const result = sourceModeRef.current ? sourceMatches : handle?.state.getMatches() ?? EMPTY_SEARCH;
    if (!result.matches.length) return;
    const index = (searchIndex < 0 ? direction > 0 ? 0 : result.matches.length - 1 : searchIndex + direction + result.matches.length) % result.matches.length;
    setSearchIndex(index);
    if (sourceModeRef.current) {
      sourceEditorRef.current?.selectMatch(result.matches[index]);
    } else {
      handle?.commands.select(index);
      if (editorRef.current) scrollRichMatchIntoView(editorRef.current, viewportRef.current, result.matches[index]);
    }
  };
  const replaceMatches = (all: boolean) => {
    if (savingCopy || sourceEditorRef.current?.isComposing() || editorRef.current?.view.composing) return;
    controller.history.breakGroup();
    if (sourceModeRef.current) {
      const matches = findTextMatches(sourceEditorRef.current?.getMarkdown() ?? "", searchOptions);
      if (all && matches.truncated) return;
      sourceEditorRef.current?.replaceMatches(all ? matches.matches : matches.matches.slice(searchIndex, searchIndex + 1), replacement);
    } else {
      const handle = editorRef.current?.extensions.get(searchExtension);
      handle?.commands.configure(searchOptions);
      handle?.commands.replace(replacement, all ? undefined : searchIndex);
      editorRef.current?.flushChange();
    }
    controller.history.breakGroup();
    setSearchIndex(-1);
  };

  return { searchOpen, searchOptions, setSearchOptions, replacement, setReplacement,
    searchIndex, setSearchIndex, searchFocusRequest, searchResults, openSearch,
    closeSearch, nextMatch, replaceMatches, revealMatch };
}
