import type { Node as ProseMirrorNode, NodeType } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { createAtomView, type AtomViewContext } from "./atomView";
import type { MarkdownEditorResourceErrorPhase } from "./resourceApi";
import {
  defaultMarkdownEditorMessages,
  type MarkdownEditorMessages,
} from "./editorMessages";
import type { UploadedImagePreviewHandoff } from "./imagePreviewHandoff";
import {
  normalizeImageLoadResult,
  resolveResourceUrl,
  sanitizeResourceUrl,
  type NormalizedMarkdownEditorResources,
} from "./resourcePolicy";

export function createImageViewFactory(options: {
  imageNodeType: NodeType;
  messages?: MarkdownEditorMessages;
  onError?: (error: unknown, phase: MarkdownEditorResourceErrorPhase) => void;
  previewHandoff?: UploadedImagePreviewHandoff;
  resources: NormalizedMarkdownEditorResources;
}) {
  const {
    imageNodeType,
    messages = defaultMarkdownEditorMessages,
    onError,
    previewHandoff,
    resources,
  } = options;

  const instances = new Set<ImageView>();

  class ImageView {
    dom: HTMLElement;
    private sourceRow: HTMLSpanElement;
    private sourceText: HTMLSpanElement;
    private frame: HTMLSpanElement;
    private img: HTMLImageElement;
    private status: HTMLElement;
    private spinner: HTMLSpanElement;
    private errorIcon: HTMLSpanElement;
    private statusText: HTMLSpanElement;
    private requestVersion = 0;
    private requestController: AbortController | null = null;
    private requestCleanup: (() => void) | null = null;
    private destroyed = false;
    private loadState: "loading" | "loaded" | "error" = "loading";
    private errorUsesAltText = false;

    constructor(private node: ProseMirrorNode, private ownerDocument: Document, context: AtomViewContext) {
      const doc = this.ownerDocument;
      this.dom = context.dom;

      this.sourceRow = doc.createElement("span");
      this.sourceRow.className = "mdw-image-source";
      this.sourceRow.hidden = true;

      const sourceIcon = doc.createElement("span");
      sourceIcon.textContent = "🖼️";
      sourceIcon.setAttribute("aria-hidden", "true");

      this.sourceText = doc.createElement("span");
      this.sourceRow.append(sourceIcon, this.sourceText);

      this.frame = doc.createElement("span");
      this.frame.className = "mdw-image-frame";

      this.img = doc.createElement("img");
      this.img.draggable = false;
      this.img.loading = "lazy";
      this.img.decoding = "async";

      this.status = context.status;
      this.status.classList.add("mdw-image-status");

      const statusInner = doc.createElement("span");
      statusInner.className = "mdw-image-status-inner";

      this.spinner = doc.createElement("span");
      this.spinner.className = "mdw-image-spinner";
      this.spinner.setAttribute("aria-hidden", "true");

      this.errorIcon = doc.createElement("span");
      this.errorIcon.className = "mdw-image-error-icon";
      this.errorIcon.textContent = "⚠️";
      this.errorIcon.hidden = true;
      this.errorIcon.setAttribute("aria-hidden", "true");

      this.statusText = doc.createElement("span");
      this.statusText.className = "mdw-image-status-text";

      statusInner.append(this.spinner, this.errorIcon, this.statusText);
      this.status.append(statusInner);
      this.frame.append(this.img, this.status);
      context.content.append(this.sourceRow, this.frame);

      instances.add(this);
      this.syncMeta();
      this.load();
    }

    update(node: ProseMirrorNode) {
      if (node.type !== imageNodeType) {
        return false;
      }

      const previousSrc = typeof this.node.attrs.src === "string" ? this.node.attrs.src : "";
      const previousAlt = typeof this.node.attrs.alt === "string" ? this.node.attrs.alt : "";
      this.node = node;
      this.syncMeta();
      const nextAlt = typeof node.attrs.alt === "string" ? node.attrs.alt : "";

      if (previousSrc !== (typeof node.attrs.src === "string" ? node.attrs.src : "")) {
        this.load();
      } else if (previousAlt !== nextAlt && this.loadState === "error" && this.errorUsesAltText) {
        this.setState("error", nextAlt || messages.imageFailedToLoad);
      }

      return true;
    }

    setSelected(selected: boolean) {
      this.sourceRow.hidden = !selected;
    }

    destroy() {
      if (this.destroyed) {
        return;
      }

      this.destroyed = true;
      instances.delete(this);
      this.requestVersion += 1;
      this.cancelRequest();
      this.img.onload = null;
      this.img.onerror = null;
      this.img.removeAttribute("src");
    }

    private report(error: unknown, phase: MarkdownEditorResourceErrorPhase) {
      try {
        onError?.(error, phase);
      } catch {
        // Error observers must not break the image lifecycle.
      }
    }

    private runCleanup(cleanup: (() => void) | null) {
      if (!cleanup) {
        return;
      }

      try {
        cleanup();
      } catch (error) {
        this.report(error, "cleanup");
      }
    }

    private cancelRequest() {
      const controller = this.requestController;
      this.requestController = null;
      const cleanup = this.requestCleanup;
      this.requestCleanup = null;
      controller?.abort();
      this.runCleanup(cleanup);
    }

    private syncMeta() {
      const src = typeof this.node.attrs.src === "string" ? this.node.attrs.src : "";
      const alt = typeof this.node.attrs.alt === "string" ? this.node.attrs.alt : "";
      const title = typeof this.node.attrs.title === "string" ? this.node.attrs.title : "";
      const titleSuffix = title ? ` \"${title}\"` : "";

      this.dom.dataset.src = src;
      this.img.alt = alt;
      if (alt) {
        this.img.removeAttribute("aria-label");
      } else {
        // Empty alt remains exact in Markdown while the editable object still
        // needs an identifiable name for assistive-technology navigation.
        this.img.setAttribute("aria-label", messages.imageEmptyAltTextLabel);
      }
      this.sourceText.textContent = `![${alt}](${src}${titleSuffix})`;

      if (title) {
        this.img.title = title;
      } else {
        this.img.removeAttribute("title");
      }
    }

    private setState(state: "loading" | "loaded" | "error", message = "") {
      this.loadState = state;
      this.dom.dataset.mdwImageState = state;

      if (state !== "error") {
        this.errorUsesAltText = false;
      }

      if (state === "loaded") {
        this.status.hidden = true;
        this.spinner.hidden = true;
        this.errorIcon.hidden = true;
        this.statusText.textContent = "";
        return;
      }

      this.status.hidden = false;
      this.spinner.hidden = state !== "loading";
      this.errorIcon.hidden = state !== "error";
      this.statusText.textContent = message;
    }

    load() {
      if (this.destroyed) return;
      const rawSrc = typeof this.node.attrs.src === "string" ? this.node.attrs.src : "";
      const getFallbackMessage = () =>
        typeof this.node.attrs.alt === "string" && this.node.attrs.alt
          ? this.node.attrs.alt
          : messages.imageFailedToLoad;
      const requestVersion = ++this.requestVersion;
      this.cancelRequest();
      this.img.onload = null;
      this.img.onerror = null;
      this.img.removeAttribute("src");

      if (this.destroyed || requestVersion !== this.requestVersion) {
        return;
      }

      const storedUrl = sanitizeResourceUrl(resources, "image", rawSrc);
      if (!storedUrl) {
        this.errorUsesAltText = false;
        this.setState("error", messages.imageMissingUrl);
        return;
      }

      const handoff = previewHandoff?.claim(storedUrl) ?? null;
      let handoffReleased = false;
      const releaseHandoff = () => {
        if (handoffReleased) {
          return;
        }
        handoffReleased = true;
        handoff?.release();
      };

      if (handoff) {
        // Keep the already-decoded local upload preview visibly painted at full
        // size while the remote image fetches and decodes in the background.
        this.requestCleanup = releaseHandoff;
        this.img.loading = "eager";
        this.img.decoding = "sync";
        this.img.removeAttribute("crossorigin");
        this.img.src = handoff.previewUrl;
        this.setState("loaded");
      } else {
        this.setState("loading", messages.imageLoading);
      }

      let resolvedUrl: string | null;
      try {
        resolvedUrl = resolveResourceUrl(resources, "image", "load", storedUrl);
      } catch (error) {
        releaseHandoff();
        this.img.removeAttribute("src");
        this.report(error, "resolve");
        this.setState("error", messages.imageBlockedByPolicy);
        return;
      }

      if (this.destroyed || requestVersion !== this.requestVersion) {
        releaseHandoff();
        return;
      }

      if (!resolvedUrl) {
        releaseHandoff();
        this.img.removeAttribute("src");
        this.setState("error", messages.imageBlockedByPolicy);
        return;
      }

      const win = this.ownerDocument.defaultView as (Window & typeof globalThis) | null;
      if (!win) {
        releaseHandoff();
        this.img.removeAttribute("src");
        this.setState("error", getFallbackMessage());
        return;
      }

      const controller = new win.AbortController();
      this.requestController = controller;

      const startImageLoad = (rawResult: unknown) => {
        let result;
        try {
          result = normalizeImageLoadResult(
            resources,
            rawResult as Parameters<typeof normalizeImageLoadResult>[1],
          );
        } catch (error) {
          const cleanup = typeof rawResult === "object"
            && rawResult !== null
            && "cleanup" in rawResult
            && typeof rawResult.cleanup === "function"
            ? rawResult.cleanup as () => void
            : null;
          this.runCleanup(cleanup);
          releaseHandoff();
          if (requestVersion === this.requestVersion && !controller.signal.aborted) {
            this.img.removeAttribute("src");
            this.report(error, "load");
            this.setState("error", getFallbackMessage());
          }
          return;
        }

        if (
          this.destroyed
          || requestVersion !== this.requestVersion
          || controller.signal.aborted
        ) {
          this.runCleanup(result.cleanup ?? null);
          releaseHandoff();
          return;
        }

        let displaySrc: string;
        let revokeObjectUrl: (() => void) | null = null;
        if (typeof result.src === "string") {
          displaySrc = result.src;
        } else {
          try {
            displaySrc = win.URL.createObjectURL(result.src);
            revokeObjectUrl = () => win.URL.revokeObjectURL(displaySrc);
          } catch (error) {
            this.runCleanup(result.cleanup ?? null);
            releaseHandoff();
            this.img.removeAttribute("src");
            this.report(error, "load");
            this.setState("error", getFallbackMessage());
            return;
          }
        }

        let detachPreload: (() => void) | null = null;
        let cleaned = false;
        this.requestCleanup = () => {
          if (cleaned) {
            return;
          }
          cleaned = true;
          detachPreload?.();
          releaseHandoff();
          this.runCleanup(revokeObjectUrl);
          this.runCleanup(result.cleanup ?? null);
        };

        const crossOrigin = result.crossOrigin ?? null;
        const referrerPolicy = result.referrerPolicy ?? "no-referrer";

        if (handoff && typeof win.Image === "function") {
          const preload = new win.Image();
          if (crossOrigin === null) {
            preload.removeAttribute("crossorigin");
          } else {
            preload.crossOrigin = crossOrigin;
          }
          preload.referrerPolicy = referrerPolicy;
          preload.decoding = "async";

          detachPreload = () => {
            preload.onload = null;
            preload.onerror = null;
            preload.removeAttribute("src");
          };

          const commitPreloadedImage = () => {
            if (
              this.destroyed
              || requestVersion !== this.requestVersion
              || controller.signal.aborted
            ) {
              return;
            }
            if (preload.naturalWidth > 0 && preload.naturalHeight > 0) {
              const decoded = typeof preload.decode === "function"
                ? preload.decode().catch(() => undefined)
                : Promise.resolve();
              void decoded.then(() => {
                if (
                  this.destroyed
                  || requestVersion !== this.requestVersion
                  || controller.signal.aborted
                ) {
                  return;
                }
                if (crossOrigin === null) {
                  this.img.removeAttribute("crossorigin");
                } else {
                  this.img.crossOrigin = crossOrigin;
                }
                this.img.referrerPolicy = referrerPolicy;
                this.img.loading = "eager";
                this.img.decoding = "sync";
                this.img.src = displaySrc;
                this.setState("loaded");
                detachPreload?.();
                detachPreload = null;
                releaseHandoff();
              });
              return;
            }

            detachPreload?.();
            detachPreload = null;
            releaseHandoff();
            this.img.removeAttribute("src");
            this.errorUsesAltText = true;
            this.setState("error", getFallbackMessage());
          };

          preload.onload = commitPreloadedImage;
          preload.onerror = () => {
            if (
              this.destroyed
              || requestVersion !== this.requestVersion
              || controller.signal.aborted
            ) {
              return;
            }
            detachPreload?.();
            detachPreload = null;
            releaseHandoff();
            this.img.removeAttribute("src");
            this.errorUsesAltText = true;
            this.setState("error", getFallbackMessage());
          };

          preload.src = displaySrc;
          if (preload.complete && preload.naturalWidth > 0) {
            commitPreloadedImage();
          }
          return;
        }

        if (crossOrigin === null) {
          this.img.removeAttribute("crossorigin");
        } else {
          this.img.crossOrigin = crossOrigin;
        }
        this.img.referrerPolicy = referrerPolicy;
        this.img.decoding = "async";

        this.img.onload = () => {
          if (requestVersion !== this.requestVersion) {
            return;
          }

          if (this.img.naturalWidth > 0 && this.img.naturalHeight > 0) {
            this.setState("loaded");
            return;
          }

          this.errorUsesAltText = true;
          this.setState("error", getFallbackMessage());
        };

        this.img.onerror = () => {
          if (requestVersion !== this.requestVersion) {
            return;
          }

          this.errorUsesAltText = true;
          this.setState("error", getFallbackMessage());
        };

        this.img.src = displaySrc;

        if (this.img.complete && this.img.naturalWidth > 0) {
          this.setState("loaded");
        }
      };

      let loadResult: unknown;
      try {
        loadResult = resources.loadImage
          ? resources.loadImage(Object.freeze({
              signal: controller.signal,
              storedUrl,
              url: resolvedUrl,
            }))
          : Object.freeze({ src: resolvedUrl });
      } catch (error) {
        releaseHandoff();
        if (requestVersion === this.requestVersion && !controller.signal.aborted) {
          this.img.removeAttribute("src");
          this.report(error, "load");
          this.setState("error", getFallbackMessage());
        }
        return;
      }

      let isPromiseLike = false;
      try {
        isPromiseLike = Boolean(
          loadResult
          && typeof (loadResult as PromiseLike<unknown>).then === "function",
        );
      } catch (error) {
        releaseHandoff();
        if (requestVersion === this.requestVersion && !controller.signal.aborted) {
          this.img.removeAttribute("src");
          this.report(error, "load");
          this.setState("error", getFallbackMessage());
        }
        return;
      }

      if (isPromiseLike) {
        Promise.resolve(loadResult).then(
          (result) => {
            if (result === null) {
              releaseHandoff();
              if (requestVersion === this.requestVersion && !controller.signal.aborted) {
                this.img.removeAttribute("src");
                this.setState("error", messages.imageBlockedByPolicy);
              }
              return;
            }
            startImageLoad(result);
          },
          (error) => {
            releaseHandoff();
            if (requestVersion === this.requestVersion && !controller.signal.aborted) {
              this.img.removeAttribute("src");
              this.report(error, "load");
              this.setState("error", getFallbackMessage());
            }
          },
        );
      } else if (loadResult === null) {
        releaseHandoff();
        this.img.removeAttribute("src");
        this.setState("error", messages.imageBlockedByPolicy);
      } else {
        startImageLoad(loadResult);
      }
    }
  }

  return {
    create(node: ProseMirrorNode, view: EditorView, getPos: () => number | undefined) {
      return createAtomView(node, view, getPos, {
        display: "inline",
        className: "mdw-image",
        statusDisplay: "visible",
        label: current => current.attrs.alt || messages.imageEmptyAltTextLabel,
        render(context) {
          const renderer = new ImageView(node, view.dom.ownerDocument, context);
          return {
            update: current => renderer.update(current.node),
            selectionChanged: current => renderer.setSelected(current.selected),
            destroy: () => renderer.destroy(),
          };
        },
      });
    },
    refresh() {
      for (const instance of [...instances]) instance.load();
    },
  };
}
