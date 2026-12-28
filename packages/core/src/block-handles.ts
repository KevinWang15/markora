import {
  Plugin, Selection, closeHistory, defineMarkdownEditorExtension,
  type EditorView, type Node, type MarkdownEditorExtensionRuntime,
} from "./extension-api";
import { findLastBlockAboveY, findScrollContainer, getBlockElements } from "./blockGeometry";
import type { MarkdownEditor } from "./editorApi";
import { MARKORA_VERSION } from "./extensionVersion";
import type { SlashCommandsCommands, SlashCommandsState } from "./slash";
import type { CollabCommands } from "./collab";
import { setMarkdownEditorTransactionOrigin } from "./transactionOrigin";

export type BlockHandlesOptions = Readonly<{
  /** Installing the extension opts in. Pass false to defer activation. */
  enabled?: boolean;
  addLabel?: string;
  moveLabel?: string;
}>;

type Block = { pos: number; node: Node; element: HTMLElement };

// Only use document children. A table cell, list item or nested editor is
// part of its owning block, never an independent drop destination.
function blockAt(view: EditorView, pos: number): Block | null {
  const $pos = view.state.doc.resolve(pos);
  const node = $pos.nodeAfter;
  if ($pos.depth || !node) return null;
  const element = view.nodeDOM(pos);
  if (element?.nodeType !== 1) return null;
  return { pos, node, element: element as HTMLElement };
}

function blockAtY(view: EditorView, y: number): Block | null {
  const blocks = getBlockElements(view);
  if (!blocks.length) return null;
  const index = findLastBlockAboveY(blocks, y);
  const children = view.dom.childNodes;
  const offset = children[index] === blocks[index] ? index : Array.prototype.indexOf.call(children, blocks[index]);
  const pos = view.posAtDOM(view.dom, offset, 1);
  return pos < 0 ? null : blockAt(view, pos);
}

function moveBlock(editor: MarkdownEditor, block: Block, boundary: number) {
  const { view } = editor;
  const { doc, tr } = view.state;
  const { pos, node } = block;
  const end = pos + node.nodeSize;
  if (!view.editable || view.composing || doc.nodeAt(pos) !== node || (boundary >= pos && boundary <= end)) return null;
  const index = doc.resolve(pos).index();
  if (!doc.canReplace(index, index + 1)) return null;
  const at = boundary < pos ? boundary : boundary - node.nodeSize;
  tr.delete(pos, end);
  const $at = tr.doc.resolve(at);
  if ($at.depth || !tr.doc.canReplaceWith($at.index(), $at.index(), node.type, node.marks)) return null;
  tr.insert(at, node);
  tr.setSelection(Selection.near(tr.doc.resolve(at + (node.isLeaf ? 0 : 1))));
  setMarkdownEditorTransactionOrigin(tr, "extension:markora-block-handles");
  const collab = editor.extensions.has("markora-collab")
    ? editor.extensions.get("markora-collab").commands as CollabCommands
    : null;
  collab?.stopCapturing();
  view.dispatch(closeHistory(tr).scrollIntoView());
  collab?.stopCapturing();
  return at;
}

function mount(editor: MarkdownEditor, view: EditorView, options: BlockHandlesOptions) {
  const host = view.dom.parentElement!;
  const owner = host.ownerDocument;
  const win = owner.defaultView!;
  const controller = new win.AbortController();
  const { signal } = controller;
  const slash = editor.extensions.has("markora-slash") ? editor.extensions.get("markora-slash") : null;
  const bar = owner.createElement("div");
  bar.className = "mdw-block-handles";
  const button = (kind: string, label: string) => {
    const el = owner.createElement("button");
    el.type = "button";
    el.className = kind;
    el.title = label;
    el.setAttribute("aria-label", label);
    bar.append(el);
    return el;
  };
  const add = button("mdw-block-add", options.addLabel ?? "Insert block");
  add.setAttribute("aria-haspopup", "listbox");
  const grip = button("mdw-block-grip", options.moveLabel ?? "Move block (drag or use ↑ and ↓)");
  const line = owner.createElement("div");
  line.className = "mdw-block-drop";
  line.setAttribute("aria-hidden", "true");
  line.hidden = bar.hidden = true;
  host.append(bar, line);
  host.setAttribute("data-mdw-block-handles", "");

  let active: Block | null = null;
  let drag: { id: number; y: number; doc: Node; scroller: HTMLElement | null } | null = null;
  let scrollFrame: number | undefined;
  const offset = (y: number) => y - host.getBoundingClientRect().top + host.scrollTop - host.clientTop;
  const show = (block: Block | null) => {
    active = block;
    bar.hidden = !block;
    if (!block) return;
    add.hidden = !slash || !(slash.state as SlashCommandsState).isEnabled();
    grip.disabled = view.state.doc.childCount < 2;
    const rect = block.element.getBoundingClientRect();
    const lineHeight = parseFloat(win.getComputedStyle(block.element).lineHeight) || 26;
    bar.style.top = `${offset(rect.top) + (Math.min(rect.height, lineHeight, 60) - bar.offsetHeight) / 2}px`;
  };
  const cancel = () => {
    const id = drag?.id;
    drag = null;
    if (scrollFrame !== undefined) win.cancelAnimationFrame(scrollFrame);
    scrollFrame = undefined;
    line.hidden = true;
    if (id !== undefined && grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
    show(null);
  };
  const destination = (event: PointerEvent, autoScroll = false): number | null => {
    if (scrollFrame !== undefined) win.cancelAnimationFrame(scrollFrame);
    scrollFrame = undefined;
    line.hidden = true;
    if (!drag || !active || drag.doc !== view.state.doc || Math.abs(event.clientY - drag.y) < 3) return null;
    const { clientX: x, clientY: y } = event;
    const bounds = host.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
    const scroller = drag.scroller;
    const viewport = scroller?.getBoundingClientRect();
    const top = Math.max(0, viewport?.top ?? 0);
    const bottom = Math.min(win.innerHeight, viewport?.bottom ?? win.innerHeight);
    if (y < top || y > bottom) return null;
    if (autoScroll) {
      const speed = Math.min(0, y - top - 40) + Math.max(0, y - bottom + 40);
      if (speed) {
        scrollFrame = win.requestAnimationFrame(() => {
          const before = scroller?.scrollTop ?? win.scrollY;
          (scroller ?? win).scrollBy(0, speed / 3);
          if ((scroller?.scrollTop ?? win.scrollY) !== before) destination(event, true);
        });
      }
    }
    const target = blockAtY(view, y);
    if (!target) return null;
    const rect = target.element.getBoundingClientRect();
    const after = y > rect.top + rect.height / 2;
    const boundary = target.pos + (after ? target.node.nodeSize : 0);
    if (boundary === active.pos || boundary === active.pos + active.node.nodeSize) return null;
    const next = after ? target.element.nextElementSibling : target.element.previousElementSibling;
    const adjacent = next?.getBoundingClientRect();
    const edge = after ? rect.bottom : rect.top;
    const gap = adjacent ? (after ? adjacent.top : adjacent.bottom) - edge : 0;
    line.style.top = `${offset(edge + gap / 2) - 1}px`;
    line.hidden = false;
    return boundary;
  };

  const hover = (event: PointerEvent) => {
    if (view.composing || bar.contains(event.target as HTMLElement)) return;
    const block = blockAtY(view, event.clientY);
    const over = block && event.clientY <= block.element.getBoundingClientRect().bottom + 12 ? block : null;
    if (over?.element !== active?.element) show(over);
  };
  host.addEventListener("pointermove", (event) => {
    if (drag) {
      if (event.pointerId === drag.id) destination(event, true);
    } else if (!event.buttons) {
      hover(event);
    }
  }, { signal });
  host.addEventListener("pointerdown", (event) => {
    if (!drag && event.pointerType === "touch") hover(event);
  }, { signal });
  host.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "touch" && !drag && !bar.matches(":focus-within")) show(null);
  }, { signal });
  add.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
  add.addEventListener("click", () => {
    if (active && !drag && slash) (slash.commands as SlashCommandsCommands).openAfterBlock(active.pos);
  }, { signal });
  grip.addEventListener("pointerdown", (event) => {
    if (!active || drag || event.button !== 0 || view.composing) return;
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, y: event.clientY, doc: view.state.doc, scroller: findScrollContainer(view.dom) };
  }, { signal });
  grip.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    const block = active;
    const boundary = destination(event);
    cancel();
    if (block && boundary !== null && moveBlock(editor, block, boundary) !== null) view.focus();
  }, { signal });
  grip.addEventListener("lostpointercapture", cancel, { signal });
  grip.addEventListener("pointercancel", cancel, { signal });
  win.addEventListener("blur", cancel, { signal });
  owner.addEventListener("keydown", (event) => {
    if (drag && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  }, { signal, capture: true });
  view.dom.addEventListener("keydown", (event) => {
    if (!event.altKey || event.key !== "F10" || view.composing || drag) return;
    const { $from } = view.state.selection;
    show(blockAt(view, $from.depth ? $from.before(1) : $from.pos));
    if (!active || (add.hidden && grip.disabled)) return;
    event.preventDefault();
    (add.hidden ? grip : add).focus();
  }, { signal });
  bar.addEventListener("focusout", (event) => {
    if (!drag && !bar.contains(event.relatedTarget as HTMLElement | null) && !bar.matches(":hover")) show(null);
  }, { signal });
  bar.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      cancel();
      view.focus();
    } else if (event.target === grip && active && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const { pos, node } = active;
      const up = event.key === "ArrowUp";
      const neighbor = up ? view.state.doc.resolve(pos).nodeBefore : view.state.doc.resolve(pos + node.nodeSize).nodeAfter;
      if (!neighbor) return;
      const at = moveBlock(editor, active, up ? pos - neighbor.nodeSize : pos + node.nodeSize + neighbor.nodeSize);
      if (at !== null) {
        show(blockAt(view, at));
        grip.focus({ preventScroll: true });
      }
    }
  }, { signal });
  return {
    update() {
      if (!active) return;
      const { doc } = view.state;
      if (drag) {
        if (doc !== drag.doc) cancel();
      } else if (active.pos >= doc.content.size || doc.nodeAt(active.pos) !== active.node || !active.element.isConnected) {
        cancel();
      } else {
        show(active);
      }
    },
    closeMenu() {
      if (slash && (slash.state as SlashCommandsState).getActiveState()?.blockPos !== undefined) {
        (slash.commands as SlashCommandsCommands).close();
      }
    },
    destroy() {
      controller.abort();
      cancel();
      bar.remove();
      line.remove();
      host.removeAttribute("data-mdw-block-handles");
    },
  };
}

/** Opt-in controls for top-level blocks. Install markora/slash to also get the plus button. */
export function createBlockHandlesExtension(options: BlockHandlesOptions = {}) {
  return defineMarkdownEditorExtension({
    name: "markora-block-handles",
    version: MARKORA_VERSION,
    compatibility: { extensionApi: "^1.5.0", markora: "^0.1.0" },
    createRuntime() {
      let enabled = options.enabled ?? true;
      let controls: ReturnType<typeof mount> | undefined;
      let sync: (() => void) | undefined;
      return {
        commands: {
          setEnabled(value: boolean): boolean {
            if (!value) controls?.closeMenu();
            enabled = value;
            sync?.();
            return true;
          },
        },
        readOnlyCommands: ["setEnabled"],
        plugins: [{
          id: "block-handles",
          create: () => new Plugin({ view: () => ({ update: () => sync?.() }) }),
        }],
        setup({ editor, view, lifecycle }) {
          sync = () => {
            if (enabled && view.editable) {
              controls ??= mount(editor, view, options);
              controls.update();
            } else {
              controls?.destroy();
              controls = undefined;
            }
          };
          sync();
          lifecycle.addCleanup(() => {
            sync = undefined;
            controls?.destroy();
            controls = undefined;
          });
        },
      } satisfies MarkdownEditorExtensionRuntime<undefined, { setEnabled(value: boolean): boolean }>;
    },
  });
}
