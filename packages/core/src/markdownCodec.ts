import { registerManagedBlockTypes } from "./managedBlockCursor";
import MarkdownIt from "markdown-it";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";
import type Token from "markdown-it/lib/token.mjs";
import { Fragment, Schema, Slice, type Mark, type MarkSpec, type Node as ProseMirrorNode, type NodeSpec } from "prosemirror-model";
import {
  MarkdownParser,
  MarkdownSerializer,
  MarkdownSerializerState,
  defaultMarkdownParser,
  defaultMarkdownSerializer,
  schema as baseSchema,
  type ParseSpec,
} from "prosemirror-markdown";
import { Plugin } from "prosemirror-state";
import { codeBlockFenceTokenAttrs, serializeCodeBlock } from "./codeBlockMarkdown";
import {
  MarkdownEditorExtensionError,
  isValidMarkdownEditorLocalId,
} from "./extensionApi";
import type { ResolvedMarkdownEditorExtension } from "./extensionResolver";
import {
  combineMarkdownSerializerEscapePatterns,
  compileMarkdownEditorParserTokens,
  configureMarkdownTokenizerNesting,
  orderedMarkdownListTokenAttrs,
  registerMarkdownEditorTokenizerRules,
  renderCanonicalMarkdownList,
  renderCanonicalMarkdownListItem,
  selectCanonicalMarkdownListMarker,
  wrapMarkdownEditorExtensionRuntimeCallback,
} from "./markdownContributionCompiler";
import { createReadonlySet } from "./readonlySet";
import {
  codeBlockDomAttrs,
  compileMarkdownEditorSchemaEntries,
  constrainMarkdownHeadingContent,
  type MarkdownEditorOrderedSchemaMap,
} from "./schemaContributionOrder";
import {
  configureOpaqueMarkdown,
  getOpaqueTokenAttrs,
  normalizeOpaqueMarkdownKind,
  type OpaqueMarkdownKind,
} from "./opaqueMarkdown";
import { createMarkdownEditorSourceEnvironment } from "./markdownSource";
import {
  remapSourceMapToOriginalDoc,
  serializeStateWithSourceMap,
  type MarkdownSourceMap,
} from "./markdownSourceMap";
import {
  normalizeMarkdownEditorResources,
  sanitizeResourceUrl,
  type NormalizedMarkdownEditorResources,
} from "./resourcePolicy";
import {
  containsMarkdownEntityReference,
  createEntitySafeMarkdownSerializerState,
  encodeMarkdownAttributeText,
  escapeMarkdownEntityReferences,
  flattenMarkdownImageDescription,
  normalizeExpelledMarkdownWhitespace,
  serializeEntitySafeMarkdownImage,
  serializeEntitySafeMarkdownText,
} from "./markdownTextSerialization";
import type { TableAlignment } from "./tableNavigation";
import { widestRowTableRule } from "./raggedTableMarkdown";
import {
  defaultMarkdownEditorMessages,
  type MarkdownEditorMessages,
} from "./editorMessages";

type MarkdownSerializerStateWithInternals = MarkdownSerializerState & {
  closed: { type: ProseMirrorNode["type"] } | null;
  flushClose: (size: number) => void;
  inTightList: boolean;
};

function exactDoubleTildeStrikethroughRule(state: StateInline, silent: boolean) {
  const start = state.pos;

  if (silent || state.src.charCodeAt(start) !== 0x7e) {
    return false;
  }

  const scanned = state.scanDelims(start, true);

  // Markdown-it decomposes longer runs into double-tilde pairs. Markora's
  // exact-double dialect follows GFM's rule that three or more stay literal.
  if (scanned.length !== 2) {
    if (scanned.length < 3) {
      return false;
    }

    const token = state.push("text", "", 0);
    token.content = "~".repeat(scanned.length);
    state.pos += scanned.length;
    return true;
  }

  const token = state.push("text", "", 0);
  token.content = "~~";
  state.delimiters.push({
    marker: 0x7e,
    length: 0,
    token: state.tokens.length - 1,
    end: -1,
    open: scanned.can_open,
    close: scanned.can_close,
  });
  state.pos += 2;
  return true;
}

type MarkdownSerializerStateRuntime = MarkdownSerializerState & {
  bareAutolink?: boolean;
  escapeBareAutolinks?: boolean;
  inAutolink?: boolean;
  inMarkdownLink?: boolean;
  out: string;
  pendingBareAutolinkBoundary?: boolean;
  protectBareAutolinkBoundary?: boolean;
};
function createMarkdownSerializerState(
  nodes: MarkdownSerializer["nodes"],
  marks: MarkdownSerializer["marks"],
  options: MarkdownSerializer["options"] & { tightLists?: boolean },
  linkify: MarkdownIt["linkify"],
  unescapeAll: MarkdownIt["utils"]["unescapeAll"],
) {
  const state = createEntitySafeMarkdownSerializerState(
    nodes,
    marks,
    options,
    unescapeAll,
  ) as MarkdownSerializerStateRuntime;
  const baseEscape = state.esc.bind(state);

  const escapeFoundationText = (str: string, startOfLine = false) => {
    const escaped = baseEscape(str, startOfLine);
    if (!str.includes("~")) {
      return escaped;
    }
    return escaped.replace(
      /(?:\\~){3,}/g,
      (escapedRun, offset, escapedText) => (
        /\S/.test(escapedText.slice(0, offset))
          ? "~".repeat(escapedRun.length / 2)
          : escapedRun
      ),
    );
  };

  // ProseMirror escapes every tilde. Long runs are safe after ordinary inline
  // text, but a leading run must stay escaped so it cannot become a code fence.
  state.esc = (str: string, startOfLine = false) => {
    if (
      !state.escapeBareAutolinks
      || (!str.includes(":") && !str.includes(".") && !str.includes("@"))
    ) {
      return escapeFoundationText(str, startOfLine);
    }

    const matches = linkify.match(str);
    if (!matches) {
      return escapeFoundationText(str, startOfLine);
    }

    let cursor = 0;
    let result = "";
    for (const match of matches) {
      const punctuationOffset = match.raw.includes("@")
        ? match.raw.indexOf("@")
        : match.raw.includes("://")
          ? match.raw.indexOf(":")
          : match.raw.indexOf(".");

      if (punctuationOffset < 0) {
        continue;
      }

      const escapeAt = match.index + punctuationOffset;
      result += escapeFoundationText(str.slice(cursor, escapeAt), startOfLine && cursor === 0);
      result += `\\${str[escapeAt]}`;
      cursor = escapeAt + 1;
    }
    result += escapeFoundationText(str.slice(cursor), startOfLine && cursor === 0);
    return result;
  };
  return state;
}

class MarkoraMarkdownSerializer extends MarkdownSerializer {
  constructor(
    nodes: MarkdownSerializer["nodes"],
    marks: MarkdownSerializer["marks"],
    options: MarkdownSerializer["options"] & { tightLists?: boolean },
    private readonly linkify: MarkdownIt["linkify"],
    private readonly unescapeAll: MarkdownIt["utils"]["unescapeAll"],
  ) {
    super(nodes, marks, options);
  }

  override serialize(content: ProseMirrorNode, options: { tightLists?: boolean } = {}) {
    const state = createMarkdownSerializerState(
      this.nodes,
      this.marks,
      { ...this.options, ...options },
      this.linkify,
      this.unescapeAll,
    );
    state.renderContent(content);
    return state.out;
  }

  serializeWithSourceMap(content: ProseMirrorNode, options: { tightLists?: boolean } = {}): MarkdownSourceMap {
    const state = createMarkdownSerializerState(
      this.nodes,
      this.marks,
      { ...this.options, ...options },
      this.linkify,
      this.unescapeAll,
    );
    return serializeStateWithSourceMap(state, content);
  }
}

const listItemSpec = baseSchema.spec.nodes.get("list_item");
const codeBlockSpec = baseSchema.spec.nodes.get("code_block");
const linkMarkSpec = baseSchema.spec.marks.get("link");

function firstMeaningfulChild(node: Node) {
  let child = node.firstChild;
  while (child && (child.nodeType === 8 || (child.nodeType === 3 && !child.textContent?.trim()))) {
    child = child.nextSibling;
  }
  return child;
}

function leadingTaskCheckbox(item: HTMLElement) {
  let child = firstMeaningfulChild(item);
  if (child && isHTMLElementNode(child) && child.nodeName === "P") {
    child = firstMeaningfulChild(child);
  }
  return child && isHTMLElementNode(child)
    && child.nodeName === "INPUT"
    && child.getAttribute("type")?.toLowerCase() === "checkbox"
    ? child as HTMLInputElement
    : null;
}

const editableCodeBlockSpec = codeBlockSpec
  ? {
      ...codeBlockSpec,
      selectable: true,
      createGapCursor: true,
      parseDOM: [{
        tag: "pre",
        preserveWhitespace: "full" as const,
        getAttrs: codeBlockDomAttrs,
      }],
    }
  : undefined;
function createTaskListItemSpec(messages: MarkdownEditorMessages): NodeSpec | undefined {
  return listItemSpec
    ? {
        ...listItemSpec,
        attrs: {
          ...(listItemSpec.attrs ?? {}),
          checked: { default: null },
        },
        parseDOM: [
          {
            tag: '[data-mdw-task-control="true"]',
            ignore: true,
            priority: 100,
          },
          {
            tag: "li",
            getAttrs(dom: Node | string) {
              if (!isHTMLElementNode(dom)) {
                return { checked: null };
              }

              const task = dom.getAttribute("data-task");
              const checked = dom.getAttribute("data-checked");

              if (task === "true") {
                return { checked: checked === "true" };
              }

              const checkbox = leadingTaskCheckbox(dom);
              return { checked: checkbox ? checkbox.checked : null };
            },
          },
        ],
        toDOM(node: ProseMirrorNode) {
          const checked = node.attrs.checked;

          if (typeof checked === "boolean") {
            return [
              "li",
              {
                "data-task": "true",
                "data-checked": checked ? "true" : "false",
              },
              [
                "input",
                {
                  ...(checked ? { checked: "" } : {}),
                  "aria-label": node.textBetween(0, node.content.size, " ").trim()
                    || messages.taskFallbackLabel,
                  disabled: "",
                  type: "checkbox",
                },
              ],
              ["div", 0],
            ] as const;
          }

          return ["li", 0] as const;
        },
      }
    : undefined;
}

function isHTMLElementNode(dom: Node | string): dom is HTMLElement {
  // ProseMirror parses external clipboard HTML in a detached HTML document,
  // whose defaultView is null. Tag-specific parse rules still receive real
  // HTML elements there, so use their stable DOM shape rather than a realm
  // constructor that is unavailable for that document.
  return typeof dom !== "string"
    && dom.nodeType === 1
    && typeof (dom as HTMLElement).getAttribute === "function";
}

function getOpaqueDOMAttrs(dom: Node | string, fallback: OpaqueMarkdownKind) {
  if (!isHTMLElementNode(dom)) {
    return false;
  }

  return {
    kind: normalizeOpaqueMarkdownKind(dom.getAttribute("data-markora-opaque-kind"), fallback),
    source: dom.textContent ?? "",
  };
}

function getOpaqueDOMAttributes(
  kind: OpaqueMarkdownKind,
  display: "block" | "inline",
  messages: MarkdownEditorMessages,
) {
  const kindLabel = messages.opaqueKindLabels[kind];
  return {
    "aria-label": messages.opaqueSourceLabel(Object.freeze({ kind, kindLabel })),
    "class": `mdw-opaque-source mdw-opaque-source-${display}`,
    "contenteditable": "false",
    "data-markora-opaque": display,
    "data-markora-opaque-kind": kind,
  };
}

function createRawBlockSpec(messages: MarkdownEditorMessages): NodeSpec {
  return {
    attrs: {
      kind: { default: "unknown-fence" },
      source: { default: "" },
    },
    atom: true,
    createGapCursor: true,
    defining: true,
    draggable: true,
    group: "block",
    isolating: true,
    leafText(node) {
      return typeof node.attrs.source === "string" ? node.attrs.source : "";
    },
    parseDOM: [{
      tag: '[data-markora-opaque="block"]',
      priority: 60,
      preserveWhitespace: "full",
      getAttrs(dom) {
        return getOpaqueDOMAttrs(dom, "unknown-fence");
      },
    }],
    selectable: true,
    toDOM(node) {
      const kind = normalizeOpaqueMarkdownKind(node.attrs.kind, "unknown-fence");
      const source = typeof node.attrs.source === "string" ? node.attrs.source : "";
      return ["pre", getOpaqueDOMAttributes(kind, "block", messages), ["code", source]] as const;
    },
  };
}

function createRawInlineSpec(messages: MarkdownEditorMessages): NodeSpec {
  return {
    attrs: {
      kind: { default: "inline-html" },
      source: { default: "" },
    },
    atom: true,
    draggable: true,
    group: "inline",
    inline: true,
    leafText(node) {
      return typeof node.attrs.source === "string" ? node.attrs.source : "";
    },
    parseDOM: [{
      tag: '[data-markora-opaque="inline"]',
      preserveWhitespace: "full",
      getAttrs(dom) {
        return getOpaqueDOMAttrs(dom, "inline-html");
      },
    }],
    selectable: true,
    toDOM(node) {
      const kind = normalizeOpaqueMarkdownKind(node.attrs.kind, "inline-html");
      const source = typeof node.attrs.source === "string" ? node.attrs.source : "";
      return ["span", getOpaqueDOMAttributes(kind, "inline", messages), ["code", source]] as const;
    },
  };
}

export function normalizeTableAlignment(value: unknown): TableAlignment | null {
  return value === "left" || value === "center" || value === "right" ? value : null;
}

function readTableAlignmentFromString(value: string | null | undefined): TableAlignment | null {
  if (!value) {
    return null;
  }

  if (/\bcenter\b/i.test(value)) {
    return "center";
  }

  if (/\bright\b/i.test(value)) {
    return "right";
  }

  if (/\bleft\b/i.test(value)) {
    return "left";
  }

  return null;
}

function getTableCellDOMAttrs(node: ProseMirrorNode) {
  const align = normalizeTableAlignment(node.attrs.align);
  const colspan = Number.isInteger(node.attrs.colspan) && node.attrs.colspan > 1
    ? node.attrs.colspan as number
    : 1;
  const rowspan = Number.isInteger(node.attrs.rowspan) && node.attrs.rowspan > 1
    ? node.attrs.rowspan as number
    : 1;
  const colwidth = Array.isArray(node.attrs.colwidth)
    && node.attrs.colwidth.length === colspan
    && node.attrs.colwidth.every((width: unknown) => Number.isInteger(width) && (width as number) > 0)
    ? node.attrs.colwidth as number[]
    : null;

  return {
    ...(align ? { align, style: `text-align: ${align};` } : {}),
    ...(colspan > 1 ? { colspan } : {}),
    ...(rowspan > 1 ? { rowspan } : {}),
    ...(colwidth ? { "data-colwidth": colwidth.join(",") } : {}),
  };
}

function normalizeTableHeaderScope(value: unknown): "col" | "row" | null {
  return value === "col" || value === "row" ? value : null;
}

function getTableCellParseDOMAttrs(dom: Node | string) {
  if (!isHTMLElementNode(dom)) {
    return { align: null, colspan: 1, rowspan: 1, colwidth: null };
  }

  const styleAlign = readTableAlignmentFromString(dom.style.textAlign || dom.getAttribute("style") || undefined);
  const attrAlign = readTableAlignmentFromString(dom.getAttribute("align"));
  const colspan = Math.min(100, Math.max(1, Number.parseInt(dom.getAttribute("colspan") ?? "1", 10) || 1));
  const rowspan = Math.min(100, Math.max(1, Number.parseInt(dom.getAttribute("rowspan") ?? "1", 10) || 1));
  const rawColwidth = dom.getAttribute("data-colwidth");
  const colwidth = rawColwidth && /^\d+(?:,\d+)*$/.test(rawColwidth)
    ? rawColwidth.split(",").map(Number)
    : null;

  return {
    align: attrAlign ?? styleAlign ?? null,
    colspan,
    rowspan,
    colwidth: colwidth?.length === colspan && colwidth.every((width) => width > 0 && width <= 4096)
      ? colwidth
      : null,
  };
}

function getTableHeaderParseDOMAttrs(dom: Node | string) {
  return {
    ...getTableCellParseDOMAttrs(dom),
    scope: isHTMLElementNode(dom) ? normalizeTableHeaderScope(dom.getAttribute("scope")) : null,
  };
}

function getTableCellTokenAttrs(token: { attrGet?: (name: string) => string | null }) {
  const align = readTableAlignmentFromString(token.attrGet?.("align") ?? token.attrGet?.("style") ?? undefined);
  return { align };
}

function getTableHeaderTokenAttrs(token: { attrGet?: (name: string) => string | null }) {
  return { ...getTableCellTokenAttrs(token), scope: "col" };
}

function createTableDividerCell(align: TableAlignment | null) {
  switch (align) {
    case "left":
      return ":---";
    case "center":
      return ":---:";
    case "right":
      return "---:";
    default:
      return "---";
  }
}

function validateTableColwidth(value: unknown) {
  if (value === null) return;
  if (
    !Array.isArray(value)
    || value.length > 100
    || value.some((width) => !Number.isInteger(width) || width < 1 || width > 4096)
  ) {
    throw new RangeError("Table colwidth must be null or an array of 1–4096 pixel integers.");
  }
}

function validateTableSpan(value: unknown) {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 100) {
    throw new RangeError("Table spans must be integers between 1 and 100.");
  }
}

const tableNodeSpecs = {
  table: {
    content: "table_row+",
    group: "block",
    isolating: true,
    tableRole: "table",
    parseDOM: [{ tag: "table" }],
    toDOM() {
      return ["table", ["tbody", 0]] as const;
    },
  },
  table_row: {
    content: "(table_cell | table_header)+",
    tableRole: "row",
    parseDOM: [{ tag: "tr" }],
    toDOM() {
      return ["tr", 0] as const;
    },
  },
  table_cell: {
    attrs: {
      align: { default: null },
      colspan: { default: 1, validate: validateTableSpan },
      rowspan: { default: 1, validate: validateTableSpan },
      colwidth: { default: null, validate: validateTableColwidth },
    },
    content: "block+",
    isolating: true,
    tableRole: "cell",
    parseDOM: [{ tag: "td", getAttrs: getTableCellParseDOMAttrs }],
    toDOM(node: ProseMirrorNode) {
      return ["td", getTableCellDOMAttrs(node), 0] as const;
    },
  },
  table_header: {
    attrs: {
      align: { default: null },
      scope: { default: null },
      colspan: { default: 1, validate: validateTableSpan },
      rowspan: { default: 1, validate: validateTableSpan },
      colwidth: { default: null, validate: validateTableColwidth },
    },
    content: "block+",
    isolating: true,
    tableRole: "header_cell",
    parseDOM: [{ tag: "th", getAttrs: getTableHeaderParseDOMAttrs }],
    toDOM(node: ProseMirrorNode) {
      const scope = normalizeTableHeaderScope(node.attrs.scope);
      return ["th", { ...getTableCellDOMAttrs(node), ...(scope ? { scope } : {}) }, 0] as const;
    },
  },
};

const strikeMarkSpec = {
  parseDOM: [
    { tag: "del" },
    { tag: "s" },
    { tag: "strike" },
  ],
  toDOM() {
    return ["del", 0] as const;
  },
};

function createSchemaNodes(messages: MarkdownEditorMessages) {
  const taskListItemSpec = createTaskListItemSpec(messages);
  return (
    editableCodeBlockSpec ? baseSchema.spec.nodes.update("code_block", editableCodeBlockSpec) : baseSchema.spec.nodes
  )
    .update("list_item", taskListItemSpec ?? listItemSpec!)
    .addBefore("image", "raw_inline", createRawInlineSpec(messages))
    .addToEnd("raw_block", createRawBlockSpec(messages))
    .addToEnd("table", tableNodeSpecs.table)
    .addToEnd("table_row", tableNodeSpecs.table_row)
    .addToEnd("table_cell", tableNodeSpecs.table_cell)
    .addToEnd("table_header", tableNodeSpecs.table_header);
}

function extensionCodecError(options: {
  code?: string;
  phase: "schema" | "tokenizer" | "codec" | "parse" | "serialize";
  message: string;
  extension?: string;
  contribution?: string;
  participants?: readonly string[];
  cause?: unknown;
}): never {
  throw new MarkdownEditorExtensionError({
    code: options.code ?? "EXTENSION_CONTRIBUTION_CONFLICT",
    ...options,
  });
}

const tokenizerFoundationAnchors = [
  {
    id: "@markora/opaque/frontmatter",
    phase: "block",
    markdownItName: "markora_frontmatter",
  },
  { id: "@markora/table/table", phase: "block", markdownItName: "table" },
  {
    id: "@markora/opaque/display-math",
    phase: "block",
    markdownItName: "markora_display_math",
  },
  {
    id: "@markora/opaque/directive",
    phase: "block",
    markdownItName: "markora_directive_container",
  },
  { id: "@markora/foundation/block/fence", phase: "block", markdownItName: "fence" },
  {
    id: "@markora/foundation/block/blockquote",
    phase: "block",
    markdownItName: "blockquote",
  },
  { id: "@markora/foundation/block/hr", phase: "block", markdownItName: "hr" },
  {
    id: "@markora/foundation/block/reference",
    phase: "block",
    markdownItName: "reference",
  },
  {
    id: "@markora/foundation/block/paragraph",
    phase: "block",
    markdownItName: "paragraph",
  },
  {
    id: "@markora/opaque/inline-directive",
    phase: "inline",
    markdownItName: "markora_inline_directive",
  },
  { id: "@markora/foundation/inline/text", phase: "inline", markdownItName: "text" },
  {
    id: "@markora/foundation/inline/emphasis",
    phase: "inline",
    markdownItName: "emphasis",
  },
  { id: "@markora/foundation/core/block", phase: "core", markdownItName: "block" },
  {
    id: "@markora/opaque/html-source",
    phase: "core",
    markdownItName: "markora_html_source",
  },
  { id: "@markora/foundation/core/inline", phase: "core", markdownItName: "inline" },
  {
    id: "@markora/opaque/inline-source",
    phase: "core",
    markdownItName: "markora_inline_source",
  },
] as const;

function qualifyMarkdownToken(extensionName: string, localId: string) {
  const suffix = localId.match(/_(open|close)$/)?.[0] ?? "";
  const root = suffix ? localId.slice(0, -suffix.length) : localId;

  if (!isValidMarkdownEditorLocalId(root)) {
    extensionCodecError({
      code: "EXTENSION_INVALID_DEFINITION",
      phase: "tokenizer",
      message: `Markdown token local ID "${localId}" is invalid.`,
      extension: extensionName,
      contribution: localId,
    });
  }

  return `${extensionName}/${root}${suffix}`;
}

export type MarkdownEditorCodec = Readonly<{
  schema: Schema;
  tokenizer: MarkdownIt;
  parser: MarkdownParser;
  serializer: MarkdownSerializer;
  parse(markdown: string): ProseMirrorNode | null;
  projectDoc(doc: ProseMirrorNode): ProseMirrorNode;
  serialize(doc: ProseMirrorNode): string;
  serializeWithSourceMap(doc: ProseMirrorNode): MarkdownSourceMap;
  createImportedContentSanitizerPlugin(): Plugin;
  createTableCellContentFromMarkdown(text: string): Fragment;
  managedBlocks: ReadonlySet<string>;
}>;

/** Build the current Markora Markdown dialect as one isolated codec graph. */
export function createMarkdownCodec(
  resolvedExtensions: readonly ResolvedMarkdownEditorExtension[] = [],
  resources: NormalizedMarkdownEditorResources = normalizeMarkdownEditorResources(undefined),
  messages: MarkdownEditorMessages = defaultMarkdownEditorMessages,
): MarkdownEditorCodec {
  const foundationNodes = createSchemaNodes(messages) as MarkdownEditorOrderedSchemaMap<NodeSpec>;
  const foundationMarks = baseSchema.spec.marks.update("link", {
    ...linkMarkSpec,
    attrs: {
      ...(linkMarkSpec?.attrs ?? {}),
      autolink: { default: false },
    },
    parseDOM: [{
      tag: "a[href]",
      getAttrs(dom: Node | string) {
        return isHTMLElementNode(dom)
          ? {
              autolink: dom.getAttribute("data-markora-autolink") === "true",
              href: dom.getAttribute("href"),
              title: dom.getAttribute("title"),
            }
          : false;
      },
    }],
    toDOM(mark: Mark) {
      return ["a", {
        ...(mark.attrs.autolink === true ? { "data-markora-autolink": "true" } : {}),
        href: mark.attrs.href,
        ...(mark.attrs.title ? { title: mark.attrs.title } : {}),
      }];
    },
  }).addToEnd(
    "strike",
    strikeMarkSpec,
  ) as MarkdownEditorOrderedSchemaMap<MarkSpec>;
  const nodeEntries = resolvedExtensions.flatMap(({ definition }) => (
    (definition.schema?.nodes ?? []).map((entry) => ({
      owner: definition.name,
      entry,
    }))
  ));
  const markEntries = resolvedExtensions.flatMap(({ definition }) => (
    (definition.schema?.marks ?? []).map((entry) => ({
      owner: definition.name,
      entry,
    }))
  ));
  const nodes = constrainMarkdownHeadingContent(compileMarkdownEditorSchemaEntries({
    foundation: foundationNodes,
    entries: nodeEntries,
    kind: "node",
    missingTargetCode: "EXTENSION_MISSING_DEPENDENCY",
    fail: (failure) => extensionCodecError({ phase: "schema", ...failure }),
  }));
  const marks = compileMarkdownEditorSchemaEntries({
    foundation: foundationMarks,
    entries: markEntries,
    kind: "mark",
    missingTargetCode: "EXTENSION_MISSING_DEPENDENCY",
    fail: (failure) => extensionCodecError({ phase: "schema", ...failure }),
  });
  const nodeOwners = new Map<string, string>();
  const markOwners = new Map<string, string>();
  foundationNodes.forEach((name) => nodeOwners.set(name, "@markora/foundation"));
  foundationMarks.forEach((name) => markOwners.set(name, "@markora/foundation"));

  for (const { definition } of resolvedExtensions) {
    for (const entry of definition.schema?.nodes ?? []) {
      nodeOwners.set(entry.name, definition.name);
    }

    for (const entry of definition.schema?.marks ?? []) {
      markOwners.set(entry.name, definition.name);
    }
  }

  const schemaContributors = resolvedExtensions
    .filter(({ definition }) => (
      (definition.schema?.nodes?.length ?? 0) > 0
      || (definition.schema?.marks?.length ?? 0) > 0
    ))
    .map(({ definition }) => definition.name);
  let schema: Schema;

  try {
    schema = new Schema({ nodes, marks });
  } catch (cause) {
    extensionCodecError({
      code: "EXTENSION_INVALID_DEFINITION",
      phase: "schema",
      message: "The compiled Markdown editor schema is invalid.",
      ...(schemaContributors.length === 1
        ? { extension: schemaContributors[0] }
        : schemaContributors.length > 1
          ? { participants: schemaContributors }
          : {}),
      cause,
    });
  }
  const managedBlocks = new Set(["code_block", "table", "raw_block", "blockquote"]);

  for (const { definition } of resolvedExtensions) {
    for (const name of definition.schema?.managedBlocks ?? []) {
      const nodeType = schema.nodes[name];

      if (!nodeType || nodeOwners.get(name) !== definition.name || !nodeType.isBlock) {
        extensionCodecError({
          code: "EXTENSION_INVALID_DEFINITION",
          phase: "schema",
          message: `Managed block "${name}" must be a block node contributed by extension "${definition.name}".`,
          extension: definition.name,
          contribution: name,
        });
      }

      managedBlocks.add(name);
    }
  }

registerManagedBlockTypes(schema, managedBlocks);

const markdownTokenizer = new MarkdownIt("commonmark", { html: true, linkify: true })
  .enable("strikethrough")
  .enable("table")
  .enable("linkify");
// Replacing a rule resets what it may interrupt: a table, as in markdown-it and GFM, starts right
// after a paragraph's line or a reference definition, without a blank line between them.
markdownTokenizer.block.ruler.at("table", widestRowTableRule, { alt: ["paragraph", "reference"] });
markdownTokenizer.inline.ruler.at("strikethrough", exactDoubleTildeStrikethroughRule);
const taskCheckedTokenAttribute = "data-markora-task-checked";
// Markdown-it's built-in allowlist would discard host-approved custom schemes
// before the editor policy can inspect them. Preserve candidate destinations
// here, then enforce the per-editor policy on the parsed ProseMirror document.
markdownTokenizer.validateLink = () => true;
configureOpaqueMarkdown(markdownTokenizer);

// markdown-it emits cell contents as inline tokens, while table cells accept block content.
markdownTokenizer.core.ruler.after("inline", "markora_table_cell_paragraphs", (state) => {
  const tokens = state.tokens;
  const nextTokens: typeof tokens = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const inlineToken = tokens[index];
    const openType = tokens[index - 1]?.type;
    const closeType = tokens[index + 1]?.type;
    const isTableCell =
      (openType === "th_open" && closeType === "th_close") ||
      (openType === "td_open" && closeType === "td_close");

    if (inlineToken?.type !== "inline" || !isTableCell) {
      nextTokens.push(inlineToken);
      continue;
    }

    const paragraphOpen = new state.Token("paragraph_open", "p", 1);
    const paragraphClose = new state.Token("paragraph_close", "p", -1);
    paragraphOpen.level = inlineToken.level;
    paragraphOpen.map = inlineToken.map;
    paragraphClose.level = inlineToken.level;
    inlineToken.level += 1;

    nextTokens.push(paragraphOpen, inlineToken, paragraphClose);
  }

  state.tokens = nextTokens;
});

// Task recognition must inspect authored inline source before Markdown-it
// resolves escapes and entities into indistinguishable text tokens.
markdownTokenizer.core.ruler.after("inline", "markora_task_list_items", (state) => {
  const listStack: string[] = [];

  for (let index = 0; index < state.tokens.length; index += 1) {
    const token = state.tokens[index];

    if (token.type === "bullet_list_open" || token.type === "ordered_list_open") {
      listStack.push(token.type);
      continue;
    }

    if (token.type === "bullet_list_close" || token.type === "ordered_list_close") {
      listStack.pop();
      continue;
    }

    if (
      token.type !== "list_item_open"
      || listStack[listStack.length - 1] !== "bullet_list_open"
      || state.tokens[index + 1]?.type !== "paragraph_open"
      || state.tokens[index + 2]?.type !== "inline"
    ) {
      continue;
    }

    const taskMatch = state.tokens[index + 2].content.match(/^\[( |x|X)\](?=[ \t\n]|$)/);

    if (taskMatch) {
      token.attrSet(taskCheckedTokenAttribute, taskMatch[1].toLowerCase() === "x" ? "true" : "false");
    }
  }
});

registerMarkdownEditorTokenizerRules(
  markdownTokenizer,
  resolvedExtensions,
  tokenizerFoundationAnchors,
);
configureMarkdownTokenizerNesting(markdownTokenizer);

const foundationMarkdownTokens: Record<string, ParseSpec> = {
  ...defaultMarkdownParser.tokens,
  image: {
    ...defaultMarkdownParser.tokens.image,
    getAttrs(token: Token) {
      return {
        src: token.attrGet("src"),
        title: token.attrGet("title") || null,
        alt: flattenMarkdownImageDescription(token.children),
      };
    },
  },
  link: {
    ...defaultMarkdownParser.tokens.link,
    getAttrs(token: Token) {
      return {
        autolink: token.markup === "linkify",
        href: token.attrGet("href"),
        title: token.attrGet("title") || null,
      };
    },
  },
  list_item: {
    ...defaultMarkdownParser.tokens.list_item,
    getAttrs(token: Token) {
      const checked = token.attrGet(taskCheckedTokenAttribute);

      return {
        checked: checked === "true"
          ? true
          : checked === "false"
            ? false
            : null,
      };
    },
  },
  ordered_list: {
    ...defaultMarkdownParser.tokens.ordered_list,
    getAttrs: orderedMarkdownListTokenAttrs,
  },
  fence: {
    ...defaultMarkdownParser.tokens.fence,
    getAttrs: codeBlockFenceTokenAttrs,
  },
  table: { block: "table" },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: "table_row" },
  th: { block: "table_header", getAttrs: getTableHeaderTokenAttrs },
  td: { block: "table_cell", getAttrs: getTableCellTokenAttrs },
  s: { mark: "strike" },
  html_block: { node: "raw_block", getAttrs: (token: Token) => getOpaqueTokenAttrs(token, "html-block") },
  html_inline: { node: "raw_inline", getAttrs: (token: Token) => getOpaqueTokenAttrs(token, "inline-html") },
  markora_opaque_block: { node: "raw_block", getAttrs: (token: Token) => getOpaqueTokenAttrs(token, "unknown-fence") },
  markora_opaque_inline: { node: "raw_inline", getAttrs: (token: Token) => getOpaqueTokenAttrs(token, "inline-directive") },
};
const markdownTokens = compileMarkdownEditorParserTokens({
  foundationTokens: foundationMarkdownTokens,
  schema,
  extensions: resolvedExtensions,
  qualifyToken: qualifyMarkdownToken,
});
const markdownParser = new MarkdownParser(schema, markdownTokenizer, markdownTokens);

function serializeTableCell(node: ProseMirrorNode) {
  const cellDoc = schema.nodes.doc.create(null, node.content);
  const serialized = markdownSerializer.serialize(cellDoc).trim();

  if (!serialized) {
    return "";
  }

  return serialized
    .replace(/\n{3,}/g, "<br><br>")
    .replace(/\n\n/g, "<br><br>")
    .replace(/\n/g, "<br>")
    .replace(/\|/g, "\\|");
}

function createTableCellContentFromMarkdown(text: string) {
  const parsedDoc = parseMarkdown(text);

  if (!parsedDoc || parsedDoc.childCount === 0) {
    return Fragment.from(schema.nodes.paragraph.create());
  }

  return parsedDoc.content;
}

function createTableDividerRow(node: ProseMirrorNode) {
  const parts: string[] = [];

  node.forEach((cell) => {
    parts.push(createTableDividerCell(normalizeTableAlignment(cell.attrs.align)));
  });

  return `| ${parts.join(" | ")} |`;
}

const serializerNodes: Record<
  string,
  (typeof defaultMarkdownSerializer.nodes)[string]
> = {
    ...defaultMarkdownSerializer.nodes,
    text(
      state: MarkdownSerializerState,
      node: ProseMirrorNode,
      parent: ProseMirrorNode,
      index: number,
    ) {
      const runtime = state as MarkdownSerializerStateRuntime;
      let source = node.text ?? "";

      if (runtime.protectBareAutolinkBoundary && source) {
        const firstCharacter = String.fromCodePoint(source.codePointAt(0)!);
        state.text(`&#${firstCharacter.codePointAt(0)!};`, false);
        source = source.slice(firstCharacter.length);
        runtime.protectBareAutolinkBoundary = false;
      }

      runtime.escapeBareAutolinks = !runtime.inAutolink && !runtime.inMarkdownLink;
      serializeEntitySafeMarkdownText(
        state,
        node,
        markdownTokenizer.utils.unescapeAll,
        !runtime.inAutolink,
        source,
        parent.type.name === "heading" && index === parent.childCount - 1,
      );
      runtime.escapeBareAutolinks = false;
    },
    image(state: MarkdownSerializerState, node: ProseMirrorNode) {
      serializeEntitySafeMarkdownImage(
        state,
        node,
        markdownTokenizer.utils.unescapeAll,
      );
    },
    code_block: serializeCodeBlock,
    raw_block(state: MarkdownSerializerState, node: ProseMirrorNode) {
      const source = typeof node.attrs.source === "string" ? node.attrs.source : "";
      state.text(source, false);
      state.closeBlock(node);
    },
    raw_inline(state: MarkdownSerializerState, node: ProseMirrorNode) {
      const source = typeof node.attrs.source === "string" ? node.attrs.source : "";
      state.text(source, false);
    },
    table(state: MarkdownSerializerState, node: ProseMirrorNode) {
      const lines: string[] = [];

      node.forEach((row: ProseMirrorNode, _offset: number, index: number) => {
        const cells: string[] = [];
        row.forEach((cell: ProseMirrorNode) => {
          cells.push(serializeTableCell(cell));
        });

        lines.push(`| ${cells.join(" | ")} |`);

        if (index === 0 && row.firstChild?.type === schema.nodes.table_header) {
          lines.push(createTableDividerRow(row));
        }
      });

      lines.forEach((line, index) => {
        if (index > 0) {
          state.ensureNewLine();
        }
        state.write(line);
      });
      state.closeBlock(node);
    },
    bullet_list(state: MarkdownSerializerState, node: ProseMirrorNode) {
      const listState = state as MarkdownSerializerStateWithInternals;
      const wasClosed = listState.closed && listState.closed.type === node.type;
      const bullet = selectCanonicalMarkdownListMarker(state, node, "*", "-");

      if (wasClosed) {
        listState.flushClose(1);
      } else if (listState.inTightList) {
        listState.flushClose(1);
      }

      const isTight = typeof node.attrs.tight !== "undefined" ? node.attrs.tight : state.options.tightLists;
      const previousTight = listState.inTightList;
      listState.inTightList = isTight;

      node.forEach((child: ProseMirrorNode, _offset: number, index: number) => {
        if (index && isTight) {
          listState.flushClose(1);
        }

        const checked = child.attrs.checked;
        const firstDelim =
          typeof checked === "boolean"
            ? `${bullet} [${checked ? "x" : " "}] `
            : `${bullet} `;
        state.wrapBlock("  ", firstDelim, node, () => state.render(child, node, index));
      });

      listState.inTightList = previousTight;
    },
    list_item: renderCanonicalMarkdownListItem,
    ordered_list(state: MarkdownSerializerState, node: ProseMirrorNode) {
      const delimiter = selectCanonicalMarkdownListMarker(state, node, ".", ")");
      const start = Number.isSafeInteger(node.attrs.order) ? node.attrs.order : 1;
      const maxWidth = String(start + node.childCount - 1).length;
      const continuation = " ".repeat(maxWidth + 2);

      renderCanonicalMarkdownList(state, node, continuation, (index) => {
        const number = String(start + index);
        return `${" ".repeat(maxWidth - number.length)}${number}${delimiter} `;
      });
    },
};
const serializerMarks: Record<
  string,
  (typeof defaultMarkdownSerializer.marks)[string]
> = {
  ...defaultMarkdownSerializer.marks,
  link: {
    open(state, mark, parent, index) {
      const runtime = state as MarkdownSerializerStateRuntime;
      let label = "";
      let labelEndIndex = index;

      for (let childIndex = index; childIndex < parent.childCount; childIndex += 1) {
        const child = parent.child(childIndex);
        if (!child.isText || !mark.isInSet(child.marks)) break;
        label += child.text ?? "";
        labelEndIndex = childIndex + 1;
      }

      const match = markdownTokenizer.linkify.match(label)?.[0] ?? null;
      const safeHref = match && match.index === 0 && match.lastIndex === label.length
        ? sanitizeResourceUrl(resources, "link", match.url)
        : null;
      const following = labelEndIndex < parent.childCount
        ? parent.child(labelEndIndex)
        : null;
      const unmarkedFollowingText = following?.isText && following.marks.length === 0
        ? following.text ?? ""
        : "";
      const combinedMatch = unmarkedFollowingText
        ? markdownTokenizer.linkify.match(`${label}${unmarkedFollowingText}`)?.find((candidate) => (
            candidate.index === 0 && candidate.lastIndex > label.length
          ))
        : null;
      const isBareAutolink = mark.attrs.autolink === true
        && !mark.attrs.title
        && safeHref === mark.attrs.href
        && !containsMarkdownEntityReference(
          label,
          markdownTokenizer.utils.unescapeAll,
        );

      if (isBareAutolink) {
        runtime.bareAutolink = true;
        runtime.inAutolink = true;
        runtime.pendingBareAutolinkBoundary = Boolean(combinedMatch);
        return "";
      }

      runtime.pendingBareAutolinkBoundary = false;
      runtime.inMarkdownLink = true;
      const open = defaultMarkdownSerializer.marks.link.open;
      return typeof open === "function" ? open(state, mark, parent, index) : open;
    },
    close(state, mark) {
      const runtime = state as MarkdownSerializerStateRuntime;
      if (runtime.bareAutolink) {
        runtime.bareAutolink = false;
        runtime.inAutolink = undefined;
        runtime.protectBareAutolinkBoundary = runtime.pendingBareAutolinkBoundary;
        runtime.pendingBareAutolinkBoundary = false;
        return "";
      }

      runtime.inMarkdownLink = false;
      const inAutolink = runtime.inAutolink;
      runtime.inAutolink = undefined;
      if (inAutolink) {
        return ">";
      }

      const href = escapeMarkdownEntityReferences(
        typeof mark.attrs.href === "string" ? mark.attrs.href : "",
        markdownTokenizer.utils.unescapeAll,
      ).replace(/[()"]+/g, (characters) => characters.replace(/./g, "\\$&"));
      const title = typeof mark.attrs.title === "string" && mark.attrs.title
        ? ` "${encodeMarkdownAttributeText(
            mark.attrs.title,
            markdownTokenizer.utils.unescapeAll,
          ).replace(/"/g, '\\"')}"`
        : "";
      return `](${href}${title})`;
    },
    mixable: true,
  },
  strike: { open: "~~", close: "~~", mixable: true, expelEnclosingWhitespace: true },
};

const serializerDocTransforms: Array<(doc: ProseMirrorNode) => ProseMirrorNode> = [];

for (const { definition } of resolvedExtensions) {
  const nodeSerializers = definition.markdown?.serializer?.nodes ?? {};
  const markSerializers = definition.markdown?.serializer?.marks ?? {};
  const docTransform = definition.markdown?.serializer?.transformDoc;
  if (typeof docTransform === "function") {
    const wrapped = wrapMarkdownEditorExtensionRuntimeCallback(docTransform, {
      phase: "serialize",
      extension: definition.name,
      contribution: `${definition.name}/transformDoc`,
    });
    serializerDocTransforms.push((currentDoc) => {
      const next = wrapped(currentDoc);
      if (!next || typeof next !== "object" || next.type !== schema.topNodeType) {
        throw new MarkdownEditorExtensionError({
          code: "EXTENSION_RUNTIME_FAILED",
          phase: "serialize",
          extension: definition.name,
          contribution: `${definition.name}/transformDoc`,
          message: `Extension "${definition.name}" transformDoc must return a valid ProseMirror document node.`,
        });
      }
      return next;
    });
  }

  for (const [name, serializer] of Object.entries(nodeSerializers)) {
    if (serializerNodes[name] || nodeOwners.get(name) !== definition.name) {
      extensionCodecError({
        phase: "codec",
        message: `Markdown node serializer "${name}" must exclusively own a node contributed by "${definition.name}".`,
        extension: definition.name,
        contribution: name,
      });
    }

    serializerNodes[name] = wrapMarkdownEditorExtensionRuntimeCallback(
      serializer,
      {
        phase: "serialize",
        extension: definition.name,
        contribution: `${definition.name}/${name}`,
      },
    );
  }

  for (const [name, serializer] of Object.entries(markSerializers)) {
    if (serializerMarks[name] || markOwners.get(name) !== definition.name) {
      extensionCodecError({
        phase: "codec",
        message: `Markdown mark serializer "${name}" must exclusively own a mark contributed by "${definition.name}".`,
        extension: definition.name,
        contribution: name,
      });
    }

    serializerMarks[name] = {
      ...serializer,
      open: typeof serializer.open === "function"
        ? wrapMarkdownEditorExtensionRuntimeCallback(serializer.open, {
            phase: "serialize",
            extension: definition.name,
            contribution: `${definition.name}/${name}`,
          })
        : serializer.open,
      close: typeof serializer.close === "function"
        ? wrapMarkdownEditorExtensionRuntimeCallback(serializer.close, {
            phase: "serialize",
            extension: definition.name,
            contribution: `${definition.name}/${name}`,
          })
        : serializer.close,
    };
  }

  for (const entry of definition.schema?.nodes ?? []) {
    if (!serializerNodes[entry.name]) {
      extensionCodecError({
        code: "EXTENSION_INVALID_DEFINITION",
        phase: "codec",
        message: `Persisted schema node "${entry.name}" requires a Markdown serializer.`,
        extension: definition.name,
        contribution: entry.name,
      });
    }
  }

  for (const entry of definition.schema?.marks ?? []) {
    if (!serializerMarks[entry.name]) {
      extensionCodecError({
        code: "EXTENSION_INVALID_DEFINITION",
        phase: "codec",
        message: `Persisted schema mark "${entry.name}" requires a Markdown serializer.`,
        extension: definition.name,
        contribution: entry.name,
      });
    }
  }
}

const markdownSerializer = new MarkoraMarkdownSerializer(serializerNodes, serializerMarks, {
  escapeExtraCharacters: combineMarkdownSerializerEscapePatterns([
    /<(?=\/?[A-Za-z]|[!?])/g,
  ], resolvedExtensions.map(({ definition }) => (
    definition.markdown?.serializer?.escapeExtraCharacters
  ))),
}, markdownTokenizer.linkify, markdownTokenizer.utils.unescapeAll);
const expellableMarkNames = new Set(Object.entries(serializerMarks)
  .filter(([, serializer]) => serializer.expelEnclosingWhitespace)
  .map(([name]) => name));

function stripTaskPrefixFromInline(fragment: Fragment, count: number) {
  let remaining = count;
  const children: ProseMirrorNode[] = [];

  fragment.forEach((child) => {
    if (remaining <= 0) {
      children.push(child);
      return;
    }

    if (child.isText) {
      const textValue = child.text ?? "";

      if (textValue.length <= remaining) {
        remaining -= textValue.length;
        return;
      }

      children.push(schema.text(textValue.slice(remaining), child.marks));
      remaining = 0;
      return;
    }

    children.push(child);
  });

  return Fragment.fromArray(children);
}

function normalizeTaskListNode(node: ProseMirrorNode, parentTypeName?: string): ProseMirrorNode {
  // Task items are block containers; inline children cannot contain list items.
  if (node.isLeaf || node.isTextblock) {
    return node;
  }

  let children: ProseMirrorNode[] | null = null;
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    const normalized = normalizeTaskListNode(child, node.type.name);
    if (normalized !== child) {
      if (!children) {
        children = [];
        for (let prev = 0; prev < index; prev += 1) {
          children.push(node.child(prev));
        }
      }
      children.push(normalized);
    } else if (children) {
      children.push(child);
    }
  }

  // ProseMirror nodes are immutable. Preserve unchanged subtrees instead of
  // recreating every node and attribute object on each Markdown parse.
  let nextNode = children ? node.copy(Fragment.fromArray(children)) : node;

  if (
    parentTypeName === "bullet_list"
    && nextNode.type === schema.nodes.list_item
    && typeof nextNode.attrs.checked === "boolean"
    && nextNode.childCount > 0
  ) {
    const firstChild = nextNode.firstChild;

    if (firstChild?.type === schema.nodes.paragraph) {
      const match = firstChild.textContent.match(/^\[( |x|X)\](?:\s+|$)/);

      if (match) {
        const prefixLength = match[0].length;
        const nextParagraph = firstChild.copy(stripTaskPrefixFromInline(firstChild.content, prefixLength));
        const taskChildren = [nextParagraph];

        for (let index = 1; index < nextNode.childCount; index += 1) {
          taskChildren.push(nextNode.child(index));
        }

        nextNode = schema.nodes.list_item.create(nextNode.attrs, taskChildren, nextNode.marks);
      }
    }
  }

  return nextNode;
}

function sanitizeImportedMarks(marks: readonly Mark[]) {
  if (marks.length === 0) return marks;
  let nextMarks: Mark[] | null = null;

  for (let index = 0; index < marks.length; index += 1) {
    const mark = marks[index]!;
    if (mark.type !== schema.marks.link) {
      nextMarks?.push(mark);
      continue;
    }

    const safeHref = sanitizeResourceUrl(
      resources,
      "link",
      typeof mark.attrs.href === "string" ? mark.attrs.href : null,
    );

    if (!safeHref) {
      nextMarks ??= marks.slice(0, index);
      continue;
    }

    if (safeHref !== mark.attrs.href) {
      nextMarks ??= marks.slice(0, index);
      nextMarks.push(mark.type.create({ ...mark.attrs, href: safeHref }));
      continue;
    }

    nextMarks?.push(mark);
  }

  return nextMarks ?? marks;
}

function sanitizeImportedFragment(fragment: Fragment) {
  if (fragment.childCount === 0) return fragment;
  let children: ProseMirrorNode[] | null = null;

  for (let index = 0; index < fragment.childCount; index += 1) {
    const child = fragment.child(index);
    const nextChild = sanitizeImportedNode(child);

    if (nextChild !== child) {
      if (!children) {
        children = [];
        for (let prev = 0; prev < index; prev += 1) {
          children.push(fragment.child(prev));
        }
      }
      if (nextChild) {
        children.push(nextChild);
      }
    } else if (children) {
      children.push(child);
    }
  }

  return children ? Fragment.fromArray(children) : fragment;
}

function sanitizeImportedNode(node: ProseMirrorNode): ProseMirrorNode | null {
  const nextMarks = sanitizeImportedMarks(node.marks);

  if (node.type === schema.nodes.image) {
    const safeSrc = sanitizeResourceUrl(
      resources,
      "image",
      typeof node.attrs.src === "string" ? node.attrs.src : null,
    );

    if (!safeSrc) {
      return null;
    }

    if (safeSrc !== node.attrs.src || nextMarks !== node.marks) {
      return node.type.create({ ...node.attrs, src: safeSrc }, null, nextMarks);
    }

    return node;
  }

  if (node.isText) {
    return nextMarks !== node.marks ? node.mark(nextMarks) : node;
  }

  const nextContent = sanitizeImportedFragment(node.content);

  if (nextContent === node.content && nextMarks === node.marks) {
    return node;
  }

  let nextNode = node.copy(nextContent);

  if (nextMarks !== node.marks) {
    nextNode = nextNode.mark(nextMarks);
  }

  return nextNode;
}

function sanitizeImportedDoc(doc: ProseMirrorNode) {
  const nextDoc = sanitizeImportedNode(doc);

  if (nextDoc && nextDoc.childCount > 0) {
    return nextDoc;
  }

  return schema.topNodeType.createAndFill() ?? doc;
}

function parseMarkdown(markdown: string) {
  if (markdown.trim().length === 0) {
    return schema.topNodeType.createAndFill();
  }

  return normalizeExpelledMarkdownWhitespace(
    sanitizeImportedDoc(normalizeTaskListNode(
      markdownParser.parse(markdown, createMarkdownEditorSourceEnvironment(markdown)),
    )),
    expellableMarkNames,
  );
}

function createImportedContentSanitizerPlugin() {
  return new Plugin({
    props: {
      transformPasted(slice) {
        const nextContent = sanitizeImportedFragment(slice.content);

        if (nextContent === slice.content) {
          return slice;
        }

        return new Slice(nextContent, slice.openStart, slice.openEnd);
      },
    },
  });
}

  const prepareDocForSerialize = (doc: ProseMirrorNode): ProseMirrorNode => {
    let current = doc;
    for (const transform of serializerDocTransforms) {
      current = transform(current);
    }
    return current;
  };

  return Object.freeze({
    schema,
    tokenizer: markdownTokenizer,
    parser: markdownParser,
    serializer: markdownSerializer,
    parse: parseMarkdown,
    projectDoc: prepareDocForSerialize,
    serialize(doc: ProseMirrorNode) {
      return markdownSerializer.serialize(prepareDocForSerialize(doc));
    },
    serializeWithSourceMap(doc: ProseMirrorNode) {
      const projected = prepareDocForSerialize(doc);
      const rawMap = markdownSerializer.serializeWithSourceMap(projected);
      return projected === doc ? rawMap : remapSourceMapToOriginalDoc(doc, projected, rawMap);
    },
    createImportedContentSanitizerPlugin,
    createTableCellContentFromMarkdown,
    managedBlocks: createReadonlySet(managedBlocks),
  });
}
