import { Plugin } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { storedLinkUrl } from "./linkView";
import type {
  MarkdownEditorImageLoadState,
  MarkdownEditorResourceErrorPhase,
  MarkdownEditorResourceKind,
} from "./resourceApi";
import {
  resolveResourceUrl,
  sanitizeResourceUrl,
  type NormalizedMarkdownEditorResources,
} from "./resourcePolicy";

type BrowserWindow = Window & typeof globalThis;

function normalizeImageLoadState(raw: string | undefined): MarkdownEditorImageLoadState | null {
  if (raw === "loaded" || raw === "loading" || raw === "error") {
    return raw;
  }
  return null;
}

function normalizeOptionalText(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export function handleResourceClick(
  view: EditorView,
  event: MouseEvent,
  options: {
    kindFilter?: MarkdownEditorResourceKind;
    onError: (error: unknown, phase: MarkdownEditorResourceErrorPhase) => void;
    resources: NormalizedMarkdownEditorResources;
  },
): boolean {
  if (event.button !== 0) {
    return false;
  }

  const target = event.target;
  if (!target || typeof target !== "object") {
    return false;
  }

  const node = target as Node;
  const win = node.ownerDocument?.defaultView as BrowserWindow | null;
  if (!win) {
    return false;
  }

  const element = target instanceof win.Element
    ? target
    : target instanceof win.Node
      ? target.parentElement
      : null;
  if (!element) {
    return false;
  }

  const anchor = element.closest("a");
  const imageWrapper = element.closest<HTMLElement>(".mdw-image");
  const image = element.closest("img");
  const kind: MarkdownEditorResourceKind | null =
    imageWrapper || image ? "image" : anchor ? "link" : null;

  if (!kind || (options.kindFilter && kind !== options.kindFilter)) {
    return false;
  }

  const rawUrl = kind === "image"
    ? (imageWrapper?.dataset.src ?? image?.getAttribute("src") ?? null)
    : (anchor ? storedLinkUrl(anchor) : null);

  if (!rawUrl) {
    return false;
  }

  const { onError, resources } = options;
  const isModifierClick = event.metaKey || event.ctrlKey;
  const isEditableImageSourceChip =
    kind === "image" && view.editable && Boolean(element.closest(".mdw-image-source"));
  const shouldOfferOnClick = Boolean(resources.onClick) && (!isEditableImageSourceChip || isModifierClick);

  if (!shouldOfferOnClick && !isModifierClick) {
    return false;
  }

  let storedUrl: string | null = null;
  let url: string | null = null;
  let phase: MarkdownEditorResourceErrorPhase = "resolve";

  try {
    storedUrl = sanitizeResourceUrl(resources, kind, rawUrl);
    url = storedUrl ? resolveResourceUrl(resources, kind, "open", storedUrl) : null;

    if (shouldOfferOnClick && url && !view.isDestroyed) {
      phase = "open";
      const imageEl = kind === "image" ? (image ?? imageWrapper?.querySelector("img") ?? null) : null;
      const label = kind === "image"
        ? normalizeOptionalText(imageEl?.getAttribute("alt"))
        : normalizeOptionalText(anchor?.textContent);
      const title = kind === "image"
        ? normalizeOptionalText(imageEl?.getAttribute("title"))
        : normalizeOptionalText(anchor?.getAttribute("title"));
      const loadState = kind === "image"
        ? normalizeImageLoadState(imageWrapper?.dataset.mdwImageState)
        : null;

      const intercepted = resources.onClick!(Object.freeze({
        editable: view.editable,
        event,
        kind,
        label,
        loadState,
        storedUrl: storedUrl!,
        title,
        url,
      }));

      if (intercepted === true || event.defaultPrevented) {
        event.preventDefault();
        return true;
      }
    }
  } catch (error) {
    onError(error, phase);
    if (isModifierClick) {
      event.preventDefault();
      if (kind === "link" && !view.isDestroyed) {
        view.focus();
      }
      return true;
    }
    return false;
  }

  if (!isModifierClick) {
    return false;
  }

  event.preventDefault();
  if (url && !view.isDestroyed) {
    try {
      if (resources.openUrl) {
        resources.openUrl(Object.freeze({ event, kind, storedUrl: storedUrl!, url }));
      } else {
        win.open(url, "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      onError(error, "open");
    }
  }

  if (kind === "link" && !view.isDestroyed) {
    view.focus();
  }
  return true;
}

export function createResourceOpenPlugin(options: {
  onError: (error: unknown, phase: MarkdownEditorResourceErrorPhase) => void;
  resources: NormalizedMarkdownEditorResources;
}) {
  return new Plugin({
    props: {
      handleDOMEvents: {
        click(view: EditorView, event: MouseEvent) {
          return handleResourceClick(view, event, options);
        },
      },
    },
  });
}
