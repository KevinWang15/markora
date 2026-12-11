import { defaultKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  HighlightStyle,
  indentOnInput,
  Language,
  LanguageDescription,
  LanguageSupport,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import { ChangeSet, EditorState, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { createDefaultCodeBlockLanguageRegistry } from "markora";
import type { SearchMatch } from "./search";
import { mapTextPosition, textChange } from "./textChanges";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

const searchEffect = StateEffect.define<{ matches: readonly SearchMatch[]; index: number }>();
const searchField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) if (effect.is(searchEffect)) {
      const { matches, index } = effect.value;
      const visible = matches.slice(0, 1000);
      if (index >= 1000 && matches[index]) visible.push(matches[index]);
      value = Decoration.set(visible.map(match => Decoration.mark({
        class: match === matches[index] ? "app-search-match app-search-current" : "app-search-match",
      }).range(match.from, match.to)), true);
    }
    return value;
  },
  provide: field => EditorView.decorations.from(field),
});

export type SourceViewState = Readonly<{
  markdown: string;
  selection: { anchor: number; head: number };
  scroll: ReturnType<EditorView["scrollSnapshot"]>;
  cursorViewportY?: number;
}>;

export type SourceSyncTarget = Readonly<{
  selection: { anchor: number; head: number };
  cursorViewportY?: number;
}>;

export type SourceEditorHandle = Readonly<{
  isComposing: () => boolean;
  getMarkdown: () => string;
  setSearch: (matches: readonly SearchMatch[], index: number) => void;
  selectMatch: (match: SearchMatch) => void;
  replaceMatches: (matches: readonly SearchMatch[], replacement: string) => void;
  captureView: () => SourceViewState | undefined;
  getSelection: () => { anchor: number; head: number } | undefined;
  setMarkdown: (markdown: string, selection?: { anchor: number; head: number }) => void;
  focus: () => void;
  revealOffset: (offset: number) => void;
}>;

type SourceEditorProps = Readonly<{
  markdown: string;
  savedView?: SourceViewState;
  syncTarget?: SourceSyncTarget;
  onChange: (markdown: string) => void;
  onHistoryChange: () => void;
}>;

const defaultCodeRegistry = createDefaultCodeBlockLanguageRegistry();
const sourceCodeLanguages: readonly LanguageDescription[] = Object.entries(defaultCodeRegistry).map(
  ([name, loader]) =>
    LanguageDescription.of({
      name,
      alias: [name],
      load: async () => {
        const ext = typeof loader === "function" ? await loader() : loader;
        if (ext instanceof LanguageSupport) return ext;
        return new LanguageSupport(ext as Language);
      },
    }),
);

// Theme-tokened Markdown + embedded code syntax palette.
// Ordered from broad block/inline content to specific Markdown syntax markers
// (`processingInstruction` / `meta`) so `#`, `**`, `*`, `` ` ``, `>`, `-`, `[]()`
// stand out crisply against the text they format.
const sourceHighlightStyle = HighlightStyle.define([
  // Headings
  { tag: tags.heading1, color: "var(--mdw-syntax-literal, #0550ae)", fontWeight: "700", fontSize: "1.18em" },
  { tag: tags.heading2, color: "var(--mdw-syntax-literal, #0550ae)", fontWeight: "700", fontSize: "1.1em" },
  {
    tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6, tags.heading],
    color: "var(--mdw-syntax-literal, #0550ae)",
    fontWeight: "700",
  },
  // Inline emphasis & structure
  { tag: tags.strong, color: "var(--mdw-syntax-type, #953800)", fontWeight: "700" },
  { tag: tags.emphasis, color: "var(--mdw-syntax-property, #8250df)", fontStyle: "italic" },
  { tag: tags.strikethrough, color: "var(--mdw-syntax-comment, #6e7781)", textDecoration: "line-through" },
  { tag: tags.quote, color: "var(--mdw-syntax-comment, #6e7781)", fontStyle: "italic" },
  { tag: tags.monospace, color: "var(--mdw-syntax-string, #0a3069)" },
  { tag: tags.link, color: "var(--mdw-syntax-literal, #0550ae)", fontWeight: "550" },
  { tag: tags.url, color: "var(--mdw-syntax-string, #0a3069)", textDecoration: "underline" },
  { tag: tags.contentSeparator, color: "var(--mdw-syntax-comment, #6e7781)", fontWeight: "700" },
  { tag: tags.labelName, color: "var(--mdw-syntax-property, #8250df)", fontWeight: "600" },
  // Embedded fenced code block tokens
  { tag: tags.comment, color: "var(--mdw-syntax-comment, #6e7781)", fontStyle: "italic" },
  { tag: tags.keyword, color: "var(--mdw-syntax-keyword, #cf222e)" },
  {
    tag: [tags.string, tags.regexp, tags.escape, tags.special(tags.string)],
    color: "var(--mdw-syntax-string, #0a3069)",
  },
  { tag: [tags.number, tags.bool, tags.atom], color: "var(--mdw-syntax-type, #953800)" },
  {
    tag: [tags.propertyName, tags.definition(tags.propertyName), tags.macroName],
    color: "var(--mdw-syntax-property, #8250df)",
  },
  { tag: [tags.typeName, tags.className, tags.namespace], color: "var(--mdw-syntax-type, #953800)" },
  {
    tag: [tags.function(tags.variableName), tags.definition(tags.variableName)],
    color: "var(--mdw-syntax-literal, #0550ae)",
  },
  { tag: [tags.operator, tags.punctuation], color: "var(--mdw-syntax-operator, #57606a)" },
  { tag: tags.invalid, color: "var(--app-danger)" },
  // Markdown syntax markers (`#`, `**`, `*`, `` ` ``, ``` ``` ```, `>`, `-`, `[]()`)
  {
    tag: [tags.processingInstruction, tags.meta],
    color: "var(--mdw-syntax-keyword, #cf222e)",
    fontWeight: "600",
    opacity: "0.84",
  },
]);

const inlineCodeDeco = Decoration.mark({ class: "app-md-inline-code" });
const fencedCodeLineDeco = Decoration.line({ class: "app-md-code-line" });
const frontmatterLineDeco = Decoration.line({ class: "app-md-frontmatter-line" });
const fmMarkDeco = Decoration.mark({ class: "app-md-fm-mark" });
const fmKeyDeco = Decoration.mark({ class: "app-md-fm-key" });
const fmPunctDeco = Decoration.mark({ class: "app-md-fm-punct" });
const fmValueDeco = Decoration.mark({ class: "app-md-fm-value" });
const fmAtomDeco = Decoration.mark({ class: "app-md-fm-atom" });
const fmCommentDeco = Decoration.mark({ class: "app-md-fm-comment" });

function findLeadingFrontmatterEndLine(state: EditorState): number {
  const { doc } = state;
  if (doc.lines < 3) return 0;
  const first = doc.line(1).text.replace(/^\uFEFF/u, "");
  if (!/^---[ \t]*$/u.test(first)) return 0;
  const limit = Math.min(doc.lines, 120);
  let hasYamlMappingEntry = false;
  for (let lineNo = 2; lineNo <= limit; lineNo += 1) {
    const text = doc.line(lineNo).text;
    if (/^(?:---|\.\.\.)[ \t]*$/u.test(text)) return hasYamlMappingEntry ? lineNo : 0;
    if (/^(?:[A-Za-z_][A-Za-z0-9_.-]*|["'][^"']+["']):(?:[ \t]|$)/u.test(text.trimStart())) {
      hasYamlMappingEntry = true;
    }
  }
  return 0;
}

function pushFrontmatterLineMarks(
  items: Array<{ from: number; to: number; deco: Decoration }>,
  lineFrom: number,
  text: string,
  isDelimiter: boolean,
) {
  if (!text.length) return;
  if (isDelimiter) {
    items.push({ from: lineFrom, to: lineFrom + text.length, deco: fmMarkDeco });
    return;
  }
  if (/^[ \t]*#/u.test(text)) {
    items.push({ from: lineFrom, to: lineFrom + text.length, deco: fmCommentDeco });
    return;
  }
  const kvMatch = /^([ \t]*(?:-[ \t]+)?)([A-Za-z_][A-Za-z0-9_.-]*|["'][^"']+["'])(:)(.*)$/u.exec(text);
  if (kvMatch) {
    const [, lead, key, colon, rest] = kvMatch;
    const dashIndex = lead.indexOf("-");
    if (dashIndex >= 0) {
      items.push({ from: lineFrom + dashIndex, to: lineFrom + dashIndex + 1, deco: fmMarkDeco });
    }
    const keyStart = lineFrom + lead.length;
    const keyEnd = keyStart + key.length;
    items.push({ from: keyStart, to: keyEnd, deco: fmKeyDeco });
    items.push({ from: keyEnd, to: keyEnd + colon.length, deco: fmPunctDeco });
    const valueTrimStart = rest.search(/\S/u);
    if (valueTrimStart >= 0) {
      const valueStart = keyEnd + colon.length + valueTrimStart;
      const valueText = rest.slice(valueTrimStart).trimEnd();
      const valueEnd = valueStart + valueText.length;
      const isAtom = /^(?:true|false|null|~|[+-]?(?:\d+\.?\d*|\.\d+))$/iu.test(valueText);
      items.push({ from: valueStart, to: valueEnd, deco: isAtom ? fmAtomDeco : fmValueDeco });
    }
    return;
  }
  const listMatch = /^([ \t]*)(-)([ \t]+)(.+)$/u.exec(text);
  if (listMatch) {
    const [, indent, dash, space, value] = listMatch;
    const dashStart = lineFrom + indent.length;
    items.push({ from: dashStart, to: dashStart + dash.length, deco: fmMarkDeco });
    const valueStart = dashStart + dash.length + space.length;
    items.push({ from: valueStart, to: valueStart + value.length, deco: fmValueDeco });
  }
}

function buildMarkdownSurfaceDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const items: Array<{ from: number; to: number; deco: Decoration }> = [];
  const fmEndLine = findLeadingFrontmatterEndLine(state);
  const decoratedLines = new Set<number>();

  const fmEndPos = fmEndLine > 0 ? state.doc.line(fmEndLine).to : -1;
  if (fmEndLine > 0) {
    for (const range of view.visibleRanges) {
      if (range.from > fmEndPos) continue;
      const startLine = state.doc.lineAt(range.from).number;
      const endLine = Math.min(fmEndLine, state.doc.lineAt(Math.min(range.to, fmEndPos)).number);
      for (let lineNo = startLine; lineNo <= endLine; lineNo += 1) {
        const line = state.doc.line(lineNo);
        if (!decoratedLines.has(line.from)) {
          decoratedLines.add(line.from);
          items.push({ from: line.from, to: line.from, deco: frontmatterLineDeco });
          pushFrontmatterLineMarks(items, line.from, line.text, lineNo === 1 || lineNo === fmEndLine);
        }
      }
    }
  }

  const tree = syntaxTree(state);
  for (const range of view.visibleRanges) {
    const scanFrom = fmEndPos >= 0 ? Math.max(range.from, fmEndPos + 1) : range.from;
    if (scanFrom >= range.to) continue;
    tree.iterate({
      from: scanFrom,
      to: range.to,
      enter(node) {
        if (node.name === "InlineCode") {
          const from = Math.max(node.from, scanFrom);
          const to = Math.min(node.to, range.to);
          if (to > from) items.push({ from, to, deco: inlineCodeDeco });
          return false;
        }
        if (node.name === "FencedCode") {
          const fromLine = state.doc.lineAt(Math.max(node.from, scanFrom)).number;
          const toLine = state.doc.lineAt(Math.min(node.to, range.to)).number;
          for (let lineNo = fromLine; lineNo <= toLine; lineNo += 1) {
            const line = state.doc.line(lineNo);
            if (!decoratedLines.has(line.from)) {
              decoratedLines.add(line.from);
              items.push({ from: line.from, to: line.from, deco: fencedCodeLineDeco });
            }
          }
          return false;
        }
        return undefined;
      },
    });
  }

  items.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const item of items) {
    builder.add(item.from, item.to, item.deco);
  }
  return builder.finish();
}

const markdownSurfaceDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildMarkdownSurfaceDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = buildMarkdownSurfaceDecorations(update.view);
      }
    }
  },
  { decorations: (value) => value.decorations },
);

export const SourceEditor = forwardRef<SourceEditorHandle, SourceEditorProps>(function SourceEditor(
  { markdown: initialMarkdown, savedView, syncTarget, onChange, onHistoryChange },
  forwardedRef,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onHistoryChangeRef = useRef(onHistoryChange);

  onChangeRef.current = onChange;
  onHistoryChangeRef.current = onHistoryChange;

  useImperativeHandle(forwardedRef, () => ({
    captureView: () => {
      const view = viewRef.current;
      if (!view) return;
      const { anchor, head } = view.state.selection.main;
      let cursorViewportY: number | undefined;
      try {
        const coords = view.coordsAtPos(head);
        if (coords) {
          const rect = view.scrollDOM.getBoundingClientRect();
          const relY = coords.top - rect.top;
          if (relY >= 0 && relY <= view.scrollDOM.clientHeight) cursorViewportY = relY;
        }
      } catch { /* ignore */ }
      return {
        markdown: view.state.doc.toString(),
        selection: { anchor, head },
        scroll: view.scrollSnapshot(),
        cursorViewportY,
      };
    },
    getMarkdown: () => viewRef.current?.state.doc.toString() ?? "",
    setSearch: (matches, index) => viewRef.current?.dispatch({ effects: searchEffect.of({ matches, index }) }),
    selectMatch: match => viewRef.current?.dispatch({ selection: { anchor: match.from, head: match.to }, effects: EditorView.scrollIntoView(match.from, { y: "center" }) }),
    replaceMatches: (matches, replacement) => {
      const view = viewRef.current;
      if (!view || view.composing) return;
      view.dispatch({ changes: matches.map(match => ({ from: match.from, to: match.to, insert: replacement })) });
    },
    isComposing: () => viewRef.current?.composing ?? false,
    getSelection: () => {
      const selection = viewRef.current?.state.selection.main;
      return selection ? { anchor: selection.anchor, head: selection.head } : undefined;
    },
    setMarkdown: (markdown, selection) => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      const bound = (position: number) => Math.max(0, Math.min(markdown.length, position));
      if (current !== markdown || selection) view.dispatch({
        changes: current !== markdown ? textChange(current, markdown) : undefined,
        selection: selection ? { anchor: bound(selection.anchor), head: bound(selection.head) } : undefined,
      });
    },
    focus: () => viewRef.current?.focus(),
    revealOffset: (offset) => {
      const view = viewRef.current;
      if (!view) return;
      const anchor = Math.max(0, Math.min(offset, view.state.doc.length));
      view.dispatch({
        selection: { anchor },
        effects: EditorView.scrollIntoView(anchor, { y: "center" }),
      });
      view.focus();
    },
  }), []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const sourceMarkdown = initialMarkdown.replace(/\r\n?/gu, "\n");
    const bound = (pos: number) => Math.max(0, Math.min(sourceMarkdown.length, pos));
    const change = !syncTarget && savedView ? textChange(savedView.markdown, sourceMarkdown) : undefined;
    const selection = syncTarget
      ? { anchor: bound(syncTarget.selection.anchor), head: bound(syncTarget.selection.head) }
      : savedView && change
        ? {
            anchor: bound(mapTextPosition(savedView.selection.anchor, change)),
            head: bound(mapTextPosition(savedView.selection.head, change)),
          }
        : undefined;
    const initialScrollTo = syncTarget
      ? EditorView.scrollIntoView(
          bound(syncTarget.selection.head),
          syncTarget.cursorViewportY !== undefined
            ? { y: "start", yMargin: Math.max(16, Math.round(syncTarget.cursorViewportY)) }
            : { y: "center" },
        )
      : savedView && change
        ? savedView.scroll.map(ChangeSet.of(change, savedView.markdown.length))
        : undefined;

    const view = new EditorView({
      parent: host,
      scrollTo: initialScrollTo,
      state: EditorState.create({
        doc: sourceMarkdown,
        selection,
        extensions: [
          searchField,
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          drawSelection(),
          dropCursor(),
          indentOnInput(),
          markdown({ base: markdownLanguage, codeLanguages: sourceCodeLanguages }),
          syntaxHighlighting(sourceHighlightStyle),
          markdownSurfaceDecorations,
          highlightActiveLine(),
          EditorView.lineWrapping,
          EditorState.tabSize.of(2),
          EditorView.contentAttributes.of({ "aria-label": "Markdown source" }),
          EditorView.editorAttributes.of({ "data-markora-source-editor": "true" }),
          keymap.of([...defaultKeymap, indentWithTab]),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            onChangeRef.current(update.state.doc.toString());
            onHistoryChangeRef.current();
          }),
        ],
      }),
    });
    viewRef.current = view;
    const focusEditorFromScroller = (event: FocusEvent) => {
      if (event.target === view.scrollDOM) view.focus();
    };
    view.scrollDOM.tabIndex = 0;
    view.scrollDOM.addEventListener("focus", focusEditorFromScroller);
    const frame = window.requestAnimationFrame(() => {
      if (syncTarget) {
        const targetHead = bound(syncTarget.selection.head);
        const y = syncTarget.cursorViewportY;
        view.dispatch({
          effects: EditorView.scrollIntoView(
            targetHead,
            y !== undefined ? { y: "start", yMargin: Math.max(16, Math.round(y)) } : { y: "center" },
          ),
        });
      }
      view.focus();
    });

    return () => {
      cancelAnimationFrame(frame);
      view.scrollDOM.removeEventListener("focus", focusEditorFromScroller);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  return <div className="app-source-editor" ref={hostRef} />;
});
