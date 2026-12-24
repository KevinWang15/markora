import {
  Plugin,
  PluginKey,
  TextSelection,
  defineMarkdownEditorExtension,
  type EditorView,
  type MarkdownEditorExtensionRuntime,
} from "../extension-api";
import type { MarkdownEditor } from "../editorApi";
import { MARKORA_VERSION } from "../extensionVersion";
import { handleAutocompleteMenuKeyDown } from "../floatingListbox";
import { isEventInside } from "../overlayTheme";
import { createDefaultMentionMenuRenderer } from "./menuRenderer";
import {
  DEFAULT_MENTION_TRIGGER,
  detectMentionQuery,
  extractMentionsFromText,
  filterMentions,
  findMentionByHandle,
  resolveMentionHandle,
  sanitizeMentionAvatarUrl,
  sanitizeMentionColor,
  type DocumentMention,
  type MentionActiveState,
  type MentionClickEvent,
  type MentionCoords,
  type MentionItem,
  type MentionMenuRenderer,
  type MentionQueryMatch,
  type MentionRange,
  type MentionSource,
  type MentionsCommands,
  type MentionsExtensionOptions,
  type MentionsState,
} from "./types";
import {
  attachMentionAutocomplete,
  type InputMentionAutocompleteHandle,
  type InputMentionAutocompleteOptions,
} from "./inputAutocomplete";

export {
  DEFAULT_MENTION_TRIGGER,
  attachMentionAutocomplete,
  createDefaultMentionMenuRenderer,
  detectMentionQuery,
  extractMentionsFromText,
  filterMentions,
  findMentionByHandle,
  resolveMentionHandle,
  sanitizeMentionAvatarUrl,
  sanitizeMentionColor,
  type DocumentMention,
  type InputMentionAutocompleteHandle,
  type InputMentionAutocompleteOptions,
  type MentionActiveState,
  type MentionClickEvent,
  type MentionCoords,
  type MentionItem,
  type MentionMenuRenderer,
  type MentionQueryMatch,
  type MentionRange,
  type MentionSource,
  type MentionsCommands,
  type MentionsExtensionOptions,
  type MentionsState,
};

export type MentionsExtension = ReturnType<typeof createMentionsExtension>;

const mentionsPluginKey = new PluginKey("markora-mentions");

function isMentionBoundaryChar(ch: string | undefined): boolean {
  if (!ch) return true;
  return /[\s([{"'*_~\u2014\u2013\u201c\u2018\uff08\uff0c\u3002\u3001:,;]/u.test(ch);
}

function isMentionEndBoundaryChar(ch: string | undefined): boolean {
  if (!ch) return true;
  return /[\s)\]}"'*_~.,;:!?\u2014\u2013\u201d\u2019\uff09\uff0c\u3002\u3001\uff1a\uff1b\uff01\uff1f]/u.test(ch);
}

function measureCaretCoords(view: EditorView, pos: number): MentionCoords {
  try {
    const c = view.coordsAtPos(pos);
    return Object.freeze({ left: c.left, top: c.top, right: c.right, bottom: c.bottom });
  } catch {
    const r = view.dom.getBoundingClientRect();
    return Object.freeze({ left: r.left, top: r.top, right: r.left, bottom: r.top });
  }
}

/**
 * Create the opt-in `@mentions` extension for Markora.
 *
 * Adds a clean inline `mention` node that round-trips to portable `@handle`
 * Markdown (never matching emails or scoped npm packages), plus an extensible
 * sync/async `@` autocomplete menu with full keyboard navigation.
 */
export function createMentionsExtension(options: MentionsExtensionOptions) {
  if (!options || typeof options !== "object") {
    throw new TypeError("Mentions extension requires an options object with `items`.");
  }

  const trigger = options.trigger ?? DEFAULT_MENTION_TRIGGER;
  if (!trigger || /\s/.test(trigger)) {
    throw new TypeError("Mentions extension trigger must be a non-empty string without whitespace.");
  }
  const maxResults = options.maxResults ?? 8;
  const insertSpace = options.insertSpace !== false;

  return defineMarkdownEditorExtension({
    name: "markora-mentions",
    version: MARKORA_VERSION,
    compatibility: { extensionApi: "^1.5.0", markora: "^0.1.0" },
    schema: {
      nodes: [
        {
          name: "mention",
          spec: {
            inline: true,
            group: "inline",
            atom: true,
            selectable: true,
            attrs: {
              id: { default: "" },
              handle: { default: "" },
              label: { default: "" },
              color: { default: null },
            },
            parseDOM: [
              {
                tag: "span[data-mdw-mention-handle]",
                getAttrs(dom) {
                  const el = dom as HTMLElement;
                  const handle = (el.dataset.mdwMentionHandle ?? "").trim();
                  if (!handle) return false;
                  return {
                    id: el.dataset.mdwMentionId || handle,
                    handle,
                    label: el.dataset.mdwMentionLabel || handle,
                    color: sanitizeMentionColor(el.dataset.mdwMentionColor),
                  };
                },
              },
            ],
            toDOM(node) {
              const handle = String(node.attrs.handle || node.attrs.id || "user");
              const label = String(node.attrs.label || handle);
              const color = sanitizeMentionColor(node.attrs.color);
              const attrs: Record<string, string> = {
                class: "mdw-mention",
                "data-mdw-mention-id": String(node.attrs.id || handle),
                "data-mdw-mention-handle": handle,
                "data-mdw-mention-label": label,
                title: label !== handle ? `${label} (${trigger}${handle})` : `${trigger}${handle}`,
              };
              if (color) {
                attrs["data-mdw-mention-color"] = color;
                attrs.style = `--mdw-mention-accent: ${color};`;
              }
              if (options.onMentionClick) {
                attrs["data-mdw-mention-interactive"] = "true";
              }
              return ["span", attrs, `${trigger}${handle}`];
            },
          },
        },
      ],
    },
    markdown: {
      tokenizerRules: [
        {
          id: "mention-inline",
          phase: "inline",
          before: ["@markora/foundation/inline/text"],
          createRule(namespace) {
            const tokenName = namespace.token("mention");
            const triggerCode = trigger.charCodeAt(0);
            const handleRe = /^([a-zA-Z0-9](?:[a-zA-Z0-9._-]{0,30}[a-zA-Z0-9])?)/;
            return (state, silent) => {
              const pos = state.pos;
              if (pos + trigger.length >= state.posMax) return false;
              if (state.src.charCodeAt(pos) !== triggerCode) return false;
              if (!state.src.startsWith(trigger, pos)) return false;

              // Never match emails (`me@ke.wang`) or mid-word `@`.
              const prevChar = pos > 0 ? state.src[pos - 1] : undefined;
              if (!isMentionBoundaryChar(prevChar)) return false;

              const afterTrigger = state.src.slice(pos + trigger.length, state.posMax);
              const match = handleRe.exec(afterTrigger);
              if (!match) return false;

              const handle = match[1]!;
              const endPos = pos + trigger.length + handle.length;
              const nextChar = endPos < state.posMax ? state.src[endPos] : undefined;
              // Never match scoped npm package names (`@markora/react-ui`) or chained triggers (`@a@b`).
              if (nextChar === "/" || nextChar === trigger[0]) return false;
              if (!isMentionEndBoundaryChar(nextChar)) return false;

              if (!silent) {
                const known = findMentionByHandle(options.items, handle);
                const token = state.push(tokenName, "span", 0);
                token.markup = trigger;
                token.content = handle;
                token.meta = {
                  id: known?.id ?? handle,
                  handle,
                  label: known?.label ?? handle,
                  color: sanitizeMentionColor(known?.color),
                };
              }

              state.pos = endPos;
              return true;
            };
          },
        },
      ],
      parserTokens: {
        mention: {
          node: "mention",
          getAttrs(token) {
            const meta = (token.meta ?? {}) as Record<string, unknown>;
            const handle = String(meta.handle ?? token.content ?? "user");
            return {
              id: String(meta.id ?? handle),
              handle,
              label: String(meta.label ?? handle),
              color: sanitizeMentionColor(meta.color),
            };
          },
        },
      },
      serializer: {
        nodes: {
          mention(state, node) {
            const handle = String(node.attrs.handle || node.attrs.id || "user");
            state.write(`${trigger}${handle}`);
          },
        },
      },
    },
    createRuntime({ schema, getState }) {
      let enabled = options.enabled !== false;
      let itemSource: MentionSource = options.items;
      const resolvedCache = new Map<string, MentionItem>();
      let attachedView: EditorView | null = null;
      let attachedEditor: MarkdownEditor | null = null;
      let activeState: MentionActiveState | null = null;
      let dismissedPos: number | null = null;
      let requestId = 0;
      let menuRenderer: MentionMenuRenderer | null = null;
      let menuCleanup: (() => void) | null = null;

      const renderMenu = (next: MentionActiveState | null) => {
        const wasOpen = activeState !== null;
        activeState = next;
        if (menuRenderer) {
          const cleanup = menuRenderer({
            state: next,
            select: selectMention,
            setActiveIndex: (index) => {
              if (!activeState || activeState.items.length === 0) return;
              const clamped = Math.max(0, Math.min(activeState.items.length - 1, index));
              if (clamped === activeState.activeIndex) return;
              renderMenu(Object.freeze({ ...activeState, activeIndex: clamped }));
            },
            close: () => {
              commands.close();
            },
          });
          if (typeof cleanup === "function") {
            menuCleanup = cleanup;
          }
        }
        if (!wasOpen && next) {
          options.onOpen?.(next);
        } else if (wasOpen && !next) {
          options.onClose?.();
        }
      };

      const insertMentionNode = (item: MentionItem, range?: MentionRange): boolean => {
        const view = attachedView;
        const mentionType = schema.nodes.mention;
        if (!view || view.isDestroyed || !view.editable || !mentionType) return false;

        const from = range ? range.from : view.state.selection.from;
        const to = range ? range.to : view.state.selection.to;
        const $from = view.state.doc.resolve(Math.max(0, Math.min(view.state.doc.content.size, from)));
        if (
          !$from.parent.inlineContent
          || $from.parent.type.spec.code
          || !$from.parent.type.contentMatch.matchType(mentionType)
        ) {
          return false;
        }

        const handle = resolveMentionHandle(item);
        resolvedCache.set(handle.toLowerCase(), item);
        const node = mentionType.create({
          id: item.id,
          handle,
          label: item.label,
          color: sanitizeMentionColor(item.color),
        });

        const tr = view.state.tr.replaceWith(from, to, node);
        let caretPos = from + node.nodeSize;

        if (insertSpace && caretPos <= tr.doc.content.size) {
          const $after = tr.doc.resolve(caretPos);
          if ($after.parent.inlineContent) {
            const afterText = tr.doc.textBetween(caretPos, Math.min(tr.doc.content.size, caretPos + 1), "", "");
            if (afterText !== " ") {
              tr.insertText(" ", caretPos);
              caretPos += 1;
            }
          }
        }

        tr.setSelection(TextSelection.create(tr.doc, caretPos));
        view.dispatch(tr.scrollIntoView());
        view.focus();
        return true;
      };

      const selectMention = (item: MentionItem) => {
        const current = activeState;
        dismissedPos = null;
        requestId += 1;
        renderMenu(null);
        if (!current) return;
        if (insertMentionNode(item, current.range) && attachedEditor) {
          options.onSelect?.(item, { editor: attachedEditor });
        }
      };

      const evaluateSelection = (view: EditorView) => {
        if (!enabled || view.isDestroyed || !view.editable || view.composing) {
          if (activeState) renderMenu(null);
          return;
        }
        const { selection } = view.state;
        if (!selection.empty || !(selection instanceof TextSelection)) {
          dismissedPos = null;
          if (activeState) renderMenu(null);
          return;
        }
        const { $from } = selection;
        if ($from.parent.type.spec.code) {
          if (activeState) renderMenu(null);
          return;
        }
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
        const match = detectMentionQuery(textBefore, trigger);
        if (!match) {
          dismissedPos = null;
          if (activeState) renderMenu(null);
          return;
        }

        const from = selection.from - match.triggerLength;
        const to = selection.from;
        if (dismissedPos === from) {
          if (activeState) renderMenu(null);
          return;
        }

        const coords = measureCaretCoords(view, from);
        const currentReq = ++requestId;

        if (Array.isArray(itemSource)) {
          const filtered = filterMentions(match.query, itemSource, maxResults);
          if (filtered.length === 0 && !options.emptyMessage) {
            renderMenu(null);
            return;
          }
          renderMenu(Object.freeze({
            trigger,
            query: match.query,
            range: Object.freeze({ from, to }),
            items: filtered,
            loading: false,
            activeIndex: 0,
            coords,
          }));
          return;
        }

        const resolver = itemSource as (query: string) => readonly MentionItem[] | Promise<readonly MentionItem[]>;
        const raw = resolver(match.query);
        if (Array.isArray(raw)) {
          const filtered = filterMentions(match.query, raw, maxResults);
          if (filtered.length === 0 && !options.emptyMessage) {
            renderMenu(null);
            return;
          }
          renderMenu(Object.freeze({
            trigger,
            query: match.query,
            range: Object.freeze({ from, to }),
            items: filtered,
            loading: false,
            activeIndex: 0,
            coords,
          }));
          return;
        }

        renderMenu(Object.freeze({
          trigger,
          query: match.query,
          range: Object.freeze({ from, to }),
          items: activeState?.items ?? Object.freeze([]),
          loading: true,
          activeIndex: 0,
          coords,
        }));

        void Promise.resolve(raw)
          .then((resolved) => {
            if (currentReq !== requestId || !attachedView || attachedView.isDestroyed) return;
            const filtered = filterMentions(
              match.query,
              Array.isArray(resolved) ? resolved : [],
              maxResults,
            );
            if (filtered.length === 0 && !options.emptyMessage) {
              renderMenu(null);
              return;
            }
            for (const candidate of filtered) {
              resolvedCache.set(resolveMentionHandle(candidate).toLowerCase(), candidate);
            }
            renderMenu(Object.freeze({
              trigger,
              query: match.query,
              range: Object.freeze({ from, to }),
              items: filtered,
              loading: false,
              activeIndex: 0,
              coords: measureCaretCoords(attachedView, from),
            }));
          })
          .catch(() => {
            if (currentReq !== requestId) return;
            renderMenu(null);
          });
      };

      const commands: MentionsCommands = {
        setItems(source: MentionSource) {
          itemSource = source;
          if (attachedView && activeState) {
            evaluateSelection(attachedView);
          }
          return true;
        },
        insertMention(item: MentionItem) {
          const ok = insertMentionNode(item);
          if (ok && attachedEditor) {
            options.onSelect?.(item, { editor: attachedEditor });
          }
          return ok;
        },
        close() {
          requestId += 1;
          if (activeState) {
            dismissedPos = activeState.range.from;
            renderMenu(null);
            return true;
          }
          return false;
        },
        setEnabled(nextEnabled: boolean) {
          enabled = Boolean(nextEnabled);
          if (!enabled && activeState) {
            requestId += 1;
            renderMenu(null);
          }
          return true;
        },
      };

      const state: MentionsState = {
        isOpen: () => activeState !== null,
        isEnabled: () => enabled,
        getActiveState: () => activeState,
        getMentionsInDoc() {
          const doc = (attachedView?.state ?? getState()).doc;
          const result: DocumentMention[] = [];
          doc.descendants((node, pos) => {
            if (node.type.name === "mention") {
              result.push(Object.freeze({
                id: String(node.attrs.id || node.attrs.handle || ""),
                handle: String(node.attrs.handle || ""),
                label: String(node.attrs.label || node.attrs.handle || ""),
                from: pos,
                to: pos + node.nodeSize,
              }));
            }
          });
          return Object.freeze(result);
        },
      };

      let lastCompositionEndAt = 0;

      const handleMentionKeyDown = (view: EditorView, event: KeyboardEvent): boolean => {
        if (!activeState) return false;
        const current = activeState;
        return handleAutocompleteMenuKeyDown(event, {
          isOpen: true,
          itemCount: current.items.length,
          hasSelectableActiveItem: current.activeIndex >= 0 && current.activeIndex < current.items.length,
          isComposing: view.composing,
          lastCompositionEndAt,
          onClose: () => {
            commands.close();
          },
          onMove: (delta) => {
            const count = current.items.length;
            if (count === 0) return;
            renderMenu(Object.freeze({
              ...current,
              activeIndex: (current.activeIndex + delta + count) % count,
            }));
          },
          onSelect: () => {
            const chosen = current.items[current.activeIndex];
            if (chosen) {
              selectMention(chosen);
            }
          },
        });
      };

      const mentionsPlugin = new Plugin({
        key: mentionsPluginKey,
        props: {
          handleKeyDown: handleMentionKeyDown,
          handleDOMEvents: {
            // Run before document-level navigation plugins (e.g. element
            // interaction ArrowUp/ArrowDown/Escape around managed blocks)
            // whenever the mention menu is visibly open.
            keydown: handleMentionKeyDown,
            compositionend(view) {
              lastCompositionEndAt = Date.now();
              queueMicrotask(() => {
                if (!view.isDestroyed) {
                  evaluateSelection(view);
                }
              });
              return false;
            },
            blur(_view, event) {
              if (!activeState) return false;
              const related = (event as FocusEvent).relatedTarget as Element | null;
              if (related && typeof related.closest === "function" && related.closest(".mdw-mention-menu")) {
                return false;
              }
              commands.close();
              return false;
            },
          },
        },
        view(_view) {
          return {
            update(currentView, prevState) {
              if (!currentView.editable && activeState) {
                requestId += 1;
                renderMenu(null);
                return;
              }
              if (
                currentView.state.doc !== prevState.doc
                || !currentView.state.selection.eq(prevState.selection)
              ) {
                evaluateSelection(currentView);
              }
            },
            destroy() {
              requestId += 1;
              renderMenu(null);
            },
          };
        },
      });

      return {
        commands,
        readOnlyCommands: ["close", "setItems"],
        state,
        plugins: [
          {
            id: "mentions",
            create: () => mentionsPlugin,
          },
        ],
        setup({ editor, view, lifecycle }) {
          attachedEditor = editor;
          attachedView = view;
          menuRenderer =
            options.renderMenu
            ?? createDefaultMentionMenuRenderer({
              anchorElement: view.dom,
              portalRoot: options.portalRoot,
              emptyMessage: options.emptyMessage,
              ariaLabel: options.ariaLabel,
            });

          const ownerDoc = view.dom.ownerDocument;
          const ownerWin = ownerDoc.defaultView;

          const handleDomClick = (event: MouseEvent) => {
            if (!options.onMentionClick || event.button !== 0 || view.isDestroyed) return;
            const target = event.target as Element | null;
            const el = target?.closest?.<HTMLElement>(".mdw-mention[data-mdw-mention-handle]");
            if (!el || !view.dom.contains(el)) return;
            const handle = el.dataset.mdwMentionHandle ?? "";
            const id = el.dataset.mdwMentionId ?? handle;
            const label = el.dataset.mdwMentionLabel ?? handle;
            const found = findMentionByHandle(itemSource, handle)
              ?? resolvedCache.get(handle.toLowerCase())
              ?? null;
            options.onMentionClick(Object.freeze({
              id,
              handle,
              label,
              item: found,
              nativeEvent: event,
            }));
          };

          const handleOutsidePointer = (event: Event) => {
            if (!activeState) return;
            if (isEventInside(event, [view.dom], ".mdw-mention-menu")) return;
            requestId += 1;
            renderMenu(null);
          };

          const handleReposition = (event: Event) => {
            if (!activeState || view.isDestroyed) return;
            if (event.type === "scroll" && isEventInside(event, [], ".mdw-mention-menu")) return;
            renderMenu(Object.freeze({
              ...activeState,
              coords: measureCaretCoords(view, activeState.range.from),
            }));
          };

          view.dom.addEventListener("click", handleDomClick);
          ownerDoc.addEventListener("pointerdown", handleOutsidePointer, true);
          ownerWin?.addEventListener("scroll", handleReposition, true);
          ownerWin?.addEventListener("resize", handleReposition);

          lifecycle.addCleanup(() => {
            requestId += 1;
            view.dom.removeEventListener("click", handleDomClick);
            ownerDoc.removeEventListener("pointerdown", handleOutsidePointer, true);
            ownerWin?.removeEventListener("scroll", handleReposition, true);
            ownerWin?.removeEventListener("resize", handleReposition);
            menuCleanup?.();
            menuCleanup = null;
            menuRenderer = null;
            activeState = null;
            attachedView = null;
            attachedEditor = null;
          });
        },
      } satisfies MarkdownEditorExtensionRuntime<
        undefined,
        MentionsCommands,
        MentionsState
      >;
    },
  });
}
