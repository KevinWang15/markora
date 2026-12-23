import {
  InputRule,
  MarkdownEditorExtensionError,
  NodeSelection,
  Plugin,
  Slice,
  TextSelection,
  closeHistory,
  defineMarkdownEditorExtension,
  wrapIn,
  type Command,
  type DOMOutputSpec,
  type EditorState,
  type MarkdownEditorExtensionRuntime,
  type Node as ProseMirrorNode,
  type NodeType,
  type NodeViewConstructor,
  type Transaction,
} from "../extension-api";
import {
  defaultAlertsMessages,
  normalizeAlertsMessages,
  type AlertsMessageOverrides,
  type AlertsMessages,
} from "./messages";
import {
  createAlertMarkerClaimRule,
  createAlertTransformRule,
  type AlertTokenMeta,
} from "./tokenizer";

export const alertKinds = Object.freeze([
  "note",
  "tip",
  "important",
  "warning",
  "caution",
] as const);

export type AlertKind = (typeof alertKinds)[number];

export type AlertSnapshot = Readonly<{
  kind: AlertKind;
  position: number;
}>;

export type AlertsExtensionOptions = Readonly<{
  messages?: AlertsMessageOverrides;
}>;

export type AlertsCommands = Readonly<{
  setKind(kind: AlertKind): boolean;
  toggle(kind?: AlertKind): boolean;
  unwrap(): boolean;
  wrap(kind?: AlertKind): boolean;
}>;

export type AlertsState = Readonly<{
  canSetKind(kind: AlertKind): boolean;
  canToggle(kind?: AlertKind): boolean;
  canUnwrap(): boolean;
  canWrap(kind?: AlertKind): boolean;
  getActive(): AlertSnapshot | null;
  getAlerts(): readonly AlertSnapshot[];
  isActive(): boolean;
}>;

export type { AlertsMessageOverrides, AlertsMessages };
export { defaultAlertsMessages };

const SVG_NS = "http://www.w3.org/2000/svg";

// Official GitHub Octicon 16x16 paths for GitHub Flavored Markdown Alerts.
const ALERT_ICON_PATHS: Readonly<Record<AlertKind, string>> = Object.freeze({
  note: "M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z",
  tip: "M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z",
  important: "M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
  warning: "M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
  caution: "M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z",
});

const alertKindSet = new Set<string>(alertKinds);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function normalizeOptions(options: AlertsExtensionOptions | undefined) {
  if (options === undefined) {
    return Object.freeze({ messages: defaultAlertsMessages });
  }

  if (!isPlainObject(options)) {
    throw new TypeError("Alert extension options must be a plain object.");
  }

  for (const key of Object.keys(options)) {
    if (key !== "messages") {
      throw new TypeError(`Unknown alert extension option "${key}".`);
    }
  }

  return Object.freeze({ messages: normalizeAlertsMessages(options.messages) });
}

function assertKind(kind: unknown): AlertKind {
  if (typeof kind !== "string" || !alertKindSet.has(kind)) {
    throw new TypeError(
      'Alert kind must be "note", "tip", "important", "warning", or "caution".',
    );
  }

  return kind as AlertKind;
}

function readNodeKind(node: ProseMirrorNode): AlertKind {
  if (typeof node.attrs.kind !== "string" || !alertKindSet.has(node.attrs.kind)) {
    throw new TypeError(`Alert node has invalid kind "${String(node.attrs.kind)}".`);
  }

  return node.attrs.kind as AlertKind;
}

function tokenAttrs(token: { meta: unknown }) {
  const meta = token.meta as AlertTokenMeta | null;
  return { kind: assertKind(meta?.kind ?? "note") };
}

function kindLabel(kind: AlertKind, messages: AlertsMessages) {
  switch (kind) {
    case "caution":
      return messages.cautionKindLabel;
    case "important":
      return messages.importantKindLabel;
    case "tip":
      return messages.tipKindLabel;
    case "warning":
      return messages.warningKindLabel;
    default:
      return messages.noteKindLabel;
  }
}

function createAlertIconSvg(ownerDocument: Document, kind: AlertKind): SVGSVGElement {
  const svg = ownerDocument.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = ownerDocument.createElementNS(SVG_NS, "path");
  path.setAttribute("d", ALERT_ICON_PATHS[kind]);
  svg.append(path);
  return svg;
}

function alertDom(node: ProseMirrorNode, messages: AlertsMessages): DOMOutputSpec {
  const kind = readNodeKind(node);
  const label = kindLabel(kind, messages);

  return [
    "aside",
    {
      "aria-label": messages.alertLabel(kind, label),
      class: "mdw-alert",
      "data-mdw-alert": "",
      "data-mdw-alert-kind": kind,
      role: "note",
    },
    [
      "div",
      {
        "aria-hidden": "true",
        class: "mdw-alert__header",
        contenteditable: "false",
        "data-mdw-alert-header": "",
      },
      label,
    ],
    ["div", { class: "mdw-alert__body", "data-mdw-alert-body": "" }, 0],
  ];
}

function createAlertNodeView(
  nodeType: NodeType,
  messages: AlertsMessages,
): NodeViewConstructor {
  return (initialNode, view, getPos) => {
    const ownerDocument = view.dom.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    const dom = ownerDocument.createElement("aside");
    const header = ownerDocument.createElement("div");
    const iconSlot = ownerDocument.createElement("span");
    const titleSlot = ownerDocument.createElement("span");
    const contentDOM = ownerDocument.createElement("div");

    let currentNode = initialNode;
    let pickerMenu: HTMLElement | null = null;
    let cleanupPickerListeners: (() => void) | null = null;

    dom.className = "mdw-alert";
    dom.dataset.mdwAlert = "";
    dom.setAttribute("role", "note");
    header.className = "mdw-alert__header";
    header.dataset.mdwAlertHeader = "";
    header.setAttribute("aria-hidden", "true");
    header.setAttribute("contenteditable", "false");
    iconSlot.className = "mdw-alert__icon";
    titleSlot.className = "mdw-alert__title";
    header.append(iconSlot, titleSlot);
    contentDOM.className = "mdw-alert__body";
    contentDOM.dataset.mdwAlertBody = "";
    dom.append(header, contentDOM);

    const closePicker = () => {
      cleanupPickerListeners?.();
      cleanupPickerListeners = null;
      pickerMenu?.remove();
      pickerMenu = null;
      header.removeAttribute("data-picker-open");
    };

    const resolvePos = (): number | null => {
      if (typeof getPos !== "function") return null;
      try {
        const pos = getPos();
        return typeof pos === "number" && Number.isInteger(pos) && pos >= 0 ? pos : null;
      } catch {
        return null;
      }
    };

    const applyKind = (nextKind: AlertKind) => {
      const pos = resolvePos();
      if (pos === null || !view.editable || view.composing) return;
      const liveNode = view.state.doc.nodeAt(pos);
      if (!liveNode || liveNode.type !== nodeType) return;
      if (liveNode.attrs.kind === nextKind) return;
      view.dispatch(closeHistory(
        view.state.tr.setNodeMarkup(
          pos,
          nodeType,
          { ...liveNode.attrs, kind: nextKind },
          liveNode.marks,
        ),
      ));
      view.focus();
    };

    const convertToBlockquote = () => {
      const pos = resolvePos();
      const blockquoteType = view.state.schema.nodes.blockquote;
      if (pos === null || !blockquoteType || !view.editable || view.composing) return;
      const liveNode = view.state.doc.nodeAt(pos);
      if (!liveNode || liveNode.type !== nodeType) return;
      view.dispatch(closeHistory(
        view.state.tr.setNodeMarkup(pos, blockquoteType, null, liveNode.marks),
      ));
      view.focus();
    };

    const unwrapThisAlert = () => {
      const pos = resolvePos();
      if (pos === null || !view.editable || view.composing) return;
      const liveNode = view.state.doc.nodeAt(pos);
      if (!liveNode || liveNode.type !== nodeType) return;
      const $from = view.state.doc.resolve(pos + 1);
      const $to = view.state.doc.resolve(pos + liveNode.nodeSize - 1);
      const range = $from.blockRange($to, (n) => n.type === nodeType);
      if (!range || range.depth < 1) return;
      view.dispatch(closeHistory(view.state.tr.lift(range, range.depth - 1)));
      view.focus();
    };

    const openPicker = () => {
      if (!view.editable || view.composing) return;
      if (pickerMenu) {
        closePicker();
        return;
      }

      const activeKind = readNodeKind(currentNode);
      const menu = ownerDocument.createElement("div");
      menu.className = "mdw-alert-picker";
      menu.setAttribute("role", "menu");
      menu.addEventListener("mousedown", (event) => event.preventDefault());

      const hostThemeEl = dom.closest<HTMLElement>("[data-mdw-theme]");
      if (hostThemeEl) {
        menu.dataset.mdwTheme = hostThemeEl.dataset.mdwTheme;
        if (hostThemeEl.dataset.mdwAppearance) {
          menu.dataset.mdwAppearance = hostThemeEl.dataset.mdwAppearance;
        }
      }

      for (const kind of alertKinds) {
        const btn = ownerDocument.createElement("button");
        btn.type = "button";
        btn.className = "mdw-alert-picker__item";
        btn.dataset.mdwAlertKind = kind;
        btn.dataset.active = kind === activeKind ? "true" : "false";
        btn.setAttribute("role", "menuitemradio");
        btn.setAttribute("aria-checked", kind === activeKind ? "true" : "false");

        const itemIcon = ownerDocument.createElement("span");
        itemIcon.className = "mdw-alert-picker__icon";
        itemIcon.append(createAlertIconSvg(ownerDocument, kind));

        const itemLabel = ownerDocument.createElement("span");
        itemLabel.className = "mdw-alert-picker__label";
        itemLabel.textContent = kindLabel(kind, messages);

        btn.append(itemIcon, itemLabel);
        btn.addEventListener("click", () => {
          closePicker();
          applyKind(kind);
        });
        menu.append(btn);
      }

      const divider = ownerDocument.createElement("div");
      divider.className = "mdw-alert-picker__divider";
      menu.append(divider);

      if (view.state.schema.nodes.blockquote) {
        const quoteBtn = ownerDocument.createElement("button");
        quoteBtn.type = "button";
        quoteBtn.className = "mdw-alert-picker__item mdw-alert-picker__item--action";
        quoteBtn.setAttribute("role", "menuitem");
        quoteBtn.textContent = messages.convertToQuoteLabel;
        quoteBtn.addEventListener("click", () => {
          closePicker();
          convertToBlockquote();
        });
        menu.append(quoteBtn);
      }

      const unwrapBtn = ownerDocument.createElement("button");
      unwrapBtn.type = "button";
      unwrapBtn.className = "mdw-alert-picker__item mdw-alert-picker__item--action";
      unwrapBtn.setAttribute("role", "menuitem");
      unwrapBtn.textContent = messages.removeAlertLabel;
      unwrapBtn.addEventListener("click", () => {
        closePicker();
        unwrapThisAlert();
      });
      menu.append(unwrapBtn);

      const rect = header.getBoundingClientRect();
      menu.style.position = "fixed";
      const viewportW = ownerWindow?.innerWidth ?? 1024;
      const viewportH = ownerWindow?.innerHeight ?? 768;
      const estimatedHeight = 250;
      const placeAbove = rect.bottom + estimatedHeight > viewportH - 12 && rect.top > estimatedHeight;
      menu.style.left = `${Math.max(8, Math.min(viewportW - 188, Math.round(rect.left)))}px`;
      if (placeAbove) {
        menu.style.bottom = `${Math.max(8, Math.round(viewportH - rect.top + 4))}px`;
      } else {
        menu.style.top = `${Math.round(rect.bottom + 4)}px`;
      }

      const rootNode = dom.getRootNode();
      const portalTarget = rootNode instanceof ShadowRoot ? rootNode : ownerDocument.body;
      portalTarget.append(menu);
      pickerMenu = menu;
      header.dataset.pickerOpen = "true";

      const handleOutsidePointer = (event: Event) => {
        const target = event.target as Node | null;
        if (target && (menu.contains(target) || header.contains(target))) {
          return;
        }
        closePicker();
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closePicker();
          view.focus();
        }
      };
      const handleScroll = () => closePicker();

      ownerDocument.addEventListener("pointerdown", handleOutsidePointer, true);
      ownerDocument.addEventListener("keydown", handleKeyDown, true);
      ownerWindow?.addEventListener("scroll", handleScroll, true);
      ownerWindow?.addEventListener("resize", handleScroll);

      cleanupPickerListeners = () => {
        ownerDocument.removeEventListener("pointerdown", handleOutsidePointer, true);
        ownerDocument.removeEventListener("keydown", handleKeyDown, true);
        ownerWindow?.removeEventListener("scroll", handleScroll, true);
        ownerWindow?.removeEventListener("resize", handleScroll);
      };
    };

    const handleHeaderMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 || !view.editable) return;
      event.preventDefault();
      event.stopPropagation();
      openPicker();
    };
    header.addEventListener("mousedown", handleHeaderMouseDown);

    const renderKind = (current: ProseMirrorNode) => {
      const kind = readNodeKind(current);
      const label = kindLabel(kind, messages);
      dom.dataset.mdwAlertKind = kind;
      dom.setAttribute("aria-label", messages.alertLabel(kind, label));
      iconSlot.replaceChildren(createAlertIconSvg(ownerDocument, kind));
      titleSlot.textContent = label;
    };

    renderKind(initialNode);

    return {
      contentDOM,
      dom,
      ignoreMutation(mutation) {
        return mutation.target === header || header.contains(mutation.target);
      },
      stopEvent(event) {
        const target = event.target as Node | null;
        return Boolean(target && (target === header || header.contains(target)));
      },
      update(nextNode) {
        if (nextNode.type !== nodeType) {
          return false;
        }

        currentNode = nextNode;
        renderKind(nextNode);
        return true;
      },
      destroy() {
        closePicker();
        header.removeEventListener("mousedown", handleHeaderMouseDown);
      },
    };
  };
}

function invalidAlertKind(node: ProseMirrorNode, nodeType: NodeType) {
  return node.type === nodeType && (
    typeof node.attrs.kind !== "string" || !alertKindSet.has(node.attrs.kind)
  )
    ? String(node.attrs.kind)
    : null;
}

function invalidAlertNearPosition(
  doc: ProseMirrorNode,
  nodeType: NodeType,
  position: number,
) {
  const bounded = Math.max(0, Math.min(position, doc.content.size));
  const $position = doc.resolve(bounded);

  for (let depth = $position.depth; depth >= 0; depth -= 1) {
    const issue = invalidAlertKind($position.node(depth), nodeType);
    if (issue !== null) {
      return issue;
    }
  }

  return invalidAlertKind($position.nodeAfter ?? $position.nodeBefore ?? doc, nodeType);
}

function invalidAlertInStep(
  doc: ProseMirrorNode,
  nodeType: NodeType,
  step: Transaction["steps"][number],
) {
  let issue: string | null = null;
  const inspectRange = (from: number, to: number) => {
    if (issue !== null) {
      return;
    }

    const boundedFrom = Math.max(0, Math.min(from, doc.content.size));
    const boundedTo = Math.max(boundedFrom, Math.min(to, doc.content.size));
    issue = invalidAlertNearPosition(doc, nodeType, boundedFrom)
      ?? invalidAlertNearPosition(doc, nodeType, boundedTo);

    if (issue !== null || boundedFrom === boundedTo) {
      return;
    }

    doc.nodesBetween(boundedFrom, boundedTo, (node) => {
      issue ??= invalidAlertKind(node, nodeType);
      return issue === null;
    });
  };

  step.getMap().forEach((_oldStart, _oldEnd, newStart, newEnd) => {
    inspectRange(Math.max(0, newStart - 1), Math.min(doc.content.size, newEnd + 1));
  });

  const positioned = step as unknown as { from?: unknown; pos?: unknown; to?: unknown };
  for (const value of [positioned.pos, positioned.from, positioned.to]) {
    if (typeof value === "number") {
      inspectRange(Math.max(0, value - 1), Math.min(doc.content.size, value + 1));
    }
  }

  return issue;
}

function invalidAlertTransaction(
  transaction: Transaction,
  nodeType: NodeType,
) {
  for (let index = 0; index < transaction.steps.length; index += 1) {
    const after = transaction.docs[index + 1] ?? transaction.doc;
    const issue = invalidAlertInStep(after, nodeType, transaction.steps[index]!);
    if (issue !== null) {
      return issue;
    }
  }

  return null;
}

type ActiveAlert = AlertSnapshot & Readonly<{
  depth: number;
  node: ProseMirrorNode;
}>;

function ancestorAlert(
  state: EditorState,
  nodeType: NodeType,
  side: "from" | "to",
): ActiveAlert | null {
  const $position = side === "from" ? state.selection.$from : state.selection.$to;

  for (let depth = $position.depth; depth > 0; depth -= 1) {
    const node = $position.node(depth);

    if (node.type === nodeType) {
      return {
        depth,
        kind: readNodeKind(node),
        node,
        position: $position.before(depth),
      };
    }
  }

  return null;
}

function activeAlert(state: EditorState, nodeType: NodeType): ActiveAlert | null {
  if (
    state.selection instanceof NodeSelection
    && state.selection.node.type === nodeType
  ) {
    return {
      depth: state.selection.$from.depth + 1,
      kind: readNodeKind(state.selection.node),
      node: state.selection.node,
      position: state.selection.from,
    };
  }

  const from = ancestorAlert(state, nodeType, "from");
  const to = ancestorAlert(state, nodeType, "to");
  return from && to && from.position === to.position ? from : null;
}

function publicSnapshot(active: ActiveAlert | null): AlertSnapshot | null {
  return active
    ? Object.freeze({ kind: active.kind, position: active.position })
    : null;
}

function collectAlerts(doc: ProseMirrorNode, nodeType: NodeType) {
  const alerts: AlertSnapshot[] = [];

  doc.descendants((node, position) => {
    if (node.type === nodeType) {
      alerts.push(Object.freeze({
        kind: readNodeKind(node),
        position,
      }));
    }
  });

  return Object.freeze(alerts);
}

function createWrapCommand(nodeType: NodeType, kind: AlertKind): Command {
  const command = wrapIn(nodeType, { kind });

  return (state, dispatch, view) => {
    if (view?.composing || activeAlert(state, nodeType)) {
      return false;
    }

    return command(
      state,
      dispatch
        ? (transaction) => dispatch(closeHistory(transaction.scrollIntoView()))
        : undefined,
      view,
    );
  };
}

function createSetKindCommand(nodeType: NodeType, kind: AlertKind): Command {
  return (state, dispatch, view) => {
    const active = activeAlert(state, nodeType);

    if (view?.composing || !active || active.kind === kind) {
      return false;
    }

    if (dispatch) {
      dispatch(closeHistory(
        state.tr.setNodeMarkup(
          active.position,
          nodeType,
          { ...active.node.attrs, kind },
          active.node.marks,
        ).scrollIntoView(),
      ));
    }

    return true;
  };
}

function createUnwrapCommand(nodeType: NodeType): Command {
  return (state, dispatch, view) => {
    const active = activeAlert(state, nodeType);

    if (view?.composing || !active || active.depth < 1) {
      return false;
    }

    const $from = state.doc.resolve(active.position + 1);
    const $to = state.doc.resolve(active.position + active.node.nodeSize - 1);
    const range = $from.blockRange($to, (node) => node.type === nodeType);

    if (!range || range.depth < 1) {
      return false;
    }

    const parent = range.$from.node(range.depth - 1);
    const index = range.$from.index(range.depth - 1);

    if (!parent.canReplace(index, index + 1, active.node.content)) {
      return false;
    }

    if (dispatch) {
      dispatch(closeHistory(
        state.tr.lift(range, range.depth - 1).scrollIntoView(),
      ));
    }

    return true;
  };
}

function convertBlockquoteMarkerToAlert(
  state: EditorState,
  nodeType: NodeType,
  kind: AlertKind,
  markerFrom: number,
  markerTo: number,
): Transaction | null {
  const blockquoteType = state.schema.nodes.blockquote;
  if (!blockquoteType) return null;
  const $pos = state.doc.resolve(markerFrom);
  if ($pos.parent.type !== state.schema.nodes.paragraph) return null;

  for (let depth = $pos.depth - 1; depth > 0; depth -= 1) {
    if ($pos.node(depth).type === blockquoteType) {
      // Only trigger on the first child paragraph of the blockquote.
      if ($pos.index(depth) !== 0) {
        return null;
      }
      const quotePos = $pos.before(depth);
      const tr = state.tr
        .delete(markerFrom, markerTo)
        .setNodeMarkup(quotePos, nodeType, { kind });
      return closeHistory(tr.scrollIntoView());
    }
  }

  return null;
}

function createBlockquoteMarkerEnterCommand(nodeType: NodeType): Command {
  const exactMarkerPattern = /^[\t ]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][\t ]*$/i;

  return (state, dispatch, view) => {
    if (view?.composing || !state.selection.empty) {
      return false;
    }

    const { $from } = state.selection;
    if ($from.parent.type !== state.schema.nodes.paragraph) {
      return false;
    }

    const text = $from.parent.textContent;
    const match = exactMarkerPattern.exec(text);
    if (!match) {
      return false;
    }

    const kind = match[1]!.toLowerCase() as AlertKind;
    const tr = convertBlockquoteMarkerToAlert(
      state,
      nodeType,
      kind,
      $from.start(),
      $from.end(),
    );
    if (!tr) {
      return false;
    }

    if (dispatch) {
      dispatch(tr);
    }
    return true;
  };
}

function createAlertBackspaceCommand(nodeType: NodeType): Command {
  return (state, dispatch, view) => {
    if (view?.composing || !state.selection.empty) {
      return false;
    }

    const { $from } = state.selection;
    if ($from.parentOffset !== 0 || $from.parent.type !== state.schema.nodes.paragraph) {
      return false;
    }

    const active = activeAlert(state, nodeType);
    if (!active || $from.depth !== active.depth + 1) {
      return false;
    }

    if (
      $from.index(active.depth) !== 0
      || active.node.childCount !== 1
      || $from.parent.content.size !== 0
    ) {
      return false;
    }

    return createUnwrapCommand(nodeType)(state, dispatch, view);
  };
}

function createAlertExitEnterCommand(nodeType: NodeType): Command {
  return (state, dispatch, view) => {
    if (view?.composing || !state.selection.empty) {
      return false;
    }

    const { $from } = state.selection;
    if (
      $from.parent.type !== state.schema.nodes.paragraph
      || $from.parent.content.size !== 0
    ) {
      return false;
    }

    const active = activeAlert(state, nodeType);
    if (!active || $from.depth !== active.depth + 1) {
      return false;
    }

    const isLastChild = $from.index(active.depth) === active.node.childCount - 1;
    if (!isLastChild || active.node.childCount <= 1) {
      return false;
    }

    const paragraphType = state.schema.nodes.paragraph;
    if (!paragraphType) {
      return false;
    }

    const emptyChildFrom = $from.before($from.depth);
    const emptyChildTo = $from.after($from.depth);
    const insertPos = active.position + active.node.nodeSize - (emptyChildTo - emptyChildFrom);
    if (dispatch) {
      const tr = state.tr.delete(emptyChildFrom, emptyChildTo);
      const afterAlert = tr.mapping.map(active.position + active.node.nodeSize);
      tr.insert(afterAlert, paragraphType.create());
      tr.setSelection(TextSelection.create(tr.doc, afterAlert + 1));
      dispatch(closeHistory(tr.scrollIntoView()));
    }
    return insertPos >= 0;
  };
}

function sliceContainsAlert(
  fragment: ProseMirrorNode["content"],
  nodeType: NodeType,
): boolean {
  let found = false;

  fragment.forEach((node) => {
    if (found) {
      return;
    }

    found = node.type === nodeType || sliceContainsAlert(node.content, nodeType);
  });

  return found;
}

function openAlertBodySlice(slice: Slice, nodeType: NodeType) {
  let opened = slice;

  while (
    opened.openStart > 0
    && opened.openEnd > 0
    && opened.content.childCount === 1
    && opened.content.firstChild?.type === nodeType
  ) {
    opened = new Slice(
      opened.content.firstChild.content,
      opened.openStart - 1,
      opened.openEnd - 1,
    );
  }

  return opened;
}

export function createAlertsExtension(
  options?: AlertsExtensionOptions,
) {
  const { messages } = normalizeOptions(options);

  return defineMarkdownEditorExtension({
    name: "markora-extension-alerts",
    version: "0.0.1",
    compatibility: { extensionApi: "^1.1.0", markora: "^0.1.0" },
    schema: {
      nodes: [{
        name: "alert",
        before: "blockquote",
        spec: {
          attrs: {
            kind: {
              default: "note",
              validate: (value) => assertKind(value),
            },
          },
          content: "block+",
          defining: true,
          group: "block",
          parseDOM: [{
            tag: "aside[data-mdw-alert][data-mdw-alert-kind]",
            contentElement: "[data-mdw-alert-body]",
            getAttrs(dom) {
              const kind = typeof dom === "string"
                ? null
                : (dom as Element).getAttribute("data-mdw-alert-kind");
              return kind && alertKindSet.has(kind) ? { kind } : false;
            },
          }],
          toDOM: (node) => alertDom(node, messages),
        },
      }],
      managedBlocks: ["alert"],
    },
    markdown: {
      tokenizerRules: [{
        id: "marker-claim",
        phase: "block",
        before: ["@markora/foundation/block/blockquote"],
        createRule: createAlertMarkerClaimRule,
      }, {
        id: "blockquote",
        phase: "core",
        after: ["@markora/foundation/core/block"],
        before: ["@markora/foundation/core/inline"],
        createRule: ({ token }) => createAlertTransformRule(
          token("alert_open"),
          token("alert_close"),
        ),
      }],
      parserTokens: {
        alert: {
          block: "alert",
          getAttrs: tokenAttrs,
        },
      },
      serializer: {
        nodes: {
          alert(state, node) {
            const kind = readNodeKind(node).toUpperCase();
            const marker = `[!${kind}]`;

            if (
              node.childCount === 1
              && node.firstChild?.type.name === "paragraph"
              && node.firstChild.content.size === 0
            ) {
              state.wrapBlock("> ", null, node, () => state.write(marker));
              return;
            }

            state.wrapBlock("> ", null, node, () => {
              state.write(marker);

              if (node.firstChild?.type.name !== "paragraph") {
                state.closeBlock(node);
              } else {
                state.ensureNewLine();
              }

              state.renderContent(node);
            });
          },
        },
      },
    },
    createRuntime({ codec, getState, reportError, runCommand, schema }) {
      const nodeType = schema.nodes.alert;
      const unwrapCommand = createUnwrapCommand(nodeType);
      const commands: AlertsCommands = {
        setKind(kind) {
          return runCommand(createSetKindCommand(nodeType, assertKind(kind)));
        },
        toggle(kind = "note") {
          const normalized = assertKind(kind);
          return runCommand((state, dispatch, view) => (
            activeAlert(state, nodeType)
              ? unwrapCommand(state, dispatch, view)
              : createWrapCommand(nodeType, normalized)(state, dispatch, view)
          ));
        },
        unwrap: () => runCommand(unwrapCommand),
        wrap(kind = "note") {
          return runCommand(createWrapCommand(nodeType, assertKind(kind)));
        },
      };
      const state: AlertsState = {
        canSetKind(kind) {
          const normalized = assertKind(kind);
          const active = activeAlert(getState(), nodeType);
          return Boolean(active && active.kind !== normalized);
        },
        canToggle(kind = "note") {
          const normalized = assertKind(kind);
          const editorState = getState();
          return activeAlert(editorState, nodeType)
            ? unwrapCommand(editorState)
            : createWrapCommand(nodeType, normalized)(editorState);
        },
        canUnwrap: () => unwrapCommand(getState()),
        canWrap(kind = "note") {
          return createWrapCommand(nodeType, assertKind(kind))(getState());
        },
        getActive: () => publicSnapshot(activeAlert(getState(), nodeType)),
        getAlerts: () => collectAlerts(getState().doc, nodeType),
        isActive: () => Boolean(activeAlert(getState(), nodeType)),
      };

      return {
        commands,
        state,
        inputRules: [{
          id: "blockquote-marker",
          create: () => new InputRule(
            /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s$/i,
            (editorState, match, start, end) => convertBlockquoteMarkerToAlert(
              editorState,
              nodeType,
              match[1]!.toLowerCase() as AlertKind,
              start,
              end,
            ),
          ),
        }, {
          id: "paragraph-marker",
          create: () => new InputRule(
            /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s$/i,
            (editorState, match, start, end) => {
              const $start = editorState.doc.resolve(start);
              if ($start.parent.type !== schema.nodes.paragraph || activeAlert(editorState, nodeType)) {
                return null;
              }
              const kind = match[1]!.toLowerCase() as AlertKind;
              const tr = editorState.tr.delete(start, end);
              const range = tr.doc.resolve(start).blockRange();
              if (!range) return null;
              const wrapping = [{ type: nodeType, attrs: { kind } }];
              return closeHistory(tr.wrap(range, wrapping).scrollIntoView());
            },
          ),
        }],
        keymaps: [{
          id: "enter-marker",
          key: "Enter",
          create: () => (editorState, dispatch, view) => (
            createBlockquoteMarkerEnterCommand(nodeType)(editorState, dispatch, view)
            || createAlertExitEnterCommand(nodeType)(editorState, dispatch, view)
          ),
        }, {
          id: "backspace-empty",
          key: "Backspace",
          create: () => createAlertBackspaceCommand(nodeType),
        }],
        plugins: [{
          id: "clipboard",
          create: () => new Plugin({
            props: {
              transformCopied(slice) {
                return openAlertBodySlice(slice, nodeType);
              },
              clipboardTextSerializer(slice) {
                if (
                  slice.openStart !== 0
                  || slice.openEnd !== 0
                  || !sliceContainsAlert(slice.content, nodeType)
                ) {
                  return undefined as never;
                }

                return codec.serialize(schema.topNodeType.create(null, slice.content));
              },
            },
          }),
        }, {
          id: "document-invariant",
          create: () => new Plugin({
            filterTransaction(transaction) {
              if (!transaction.docChanged) {
                return true;
              }

              const invalidKind = invalidAlertTransaction(transaction, nodeType);

              if (invalidKind === null) {
                return true;
              }

              reportError(new MarkdownEditorExtensionError({
                code: "EXTENSION_ALERTS_INVALID_DOCUMENT",
                contribution: "document-invariant",
                extension: "markora-extension-alerts",
                message: messages.invalidDocumentDiagnostic(invalidKind),
                phase: "plugin",
              }));
              return false;
            },
          }),
        }],
        nodeViews: [{
          id: "alert",
          node: "alert",
          create: () => createAlertNodeView(nodeType, messages),
        }],
        ui: [{
          id: "toggle",
          group: "blocks",
          defaultLabel: messages.toggleAlert,
          command: "toggle",
          enabled: "canToggle",
          active: "isActive",
        }],
      } satisfies MarkdownEditorExtensionRuntime<
        undefined,
        AlertsCommands,
        AlertsState
      >;
    },
  });
}

export type AlertsExtension = ReturnType<typeof createAlertsExtension>;
