import { createEditor } from "markora";
import type { CommentMarkdownOptions } from "markora/comments";
import { filterMentions, type MentionItem, type MentionProvider } from "markora/mentions";

export function mentionDirectory(people: () => readonly MentionItem[]): MentionProvider {
  return {
    async search(query, signal) {
      // Model a directory request locally so rapid typing exercises cancellation.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 150);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      signal.throwIfAborted();
      return filterMentions(query, people());
    },
    resolve: (handle) => people().find((person) => person.handle === handle) ?? null,
    emptyMessage: "No matching people",
    errorMessage: "Could not load people",
  };
}

export const markdownComments: CommentMarkdownOptions = {
  createEditor,
  maxLength: 10_000,
  configure: () => ({ callouts: true }),
};

// Only the local review playground owns files. A blob URL cannot be shared with room peers.
export function createLocalReviewFiles() {
  const urls = new Set<string>();
  const markdown: CommentMarkdownOptions = {
    ...markdownComments,
    configure: (context) => ({
      ...markdownComments.configure?.(context),
      resources: {
        images: { allowedProtocols: ["https:", "http:", "data:", "blob:"] },
        links: { allowedProtocols: ["https:", "http:", "mailto:", "tel:", "blob:"] },
        resolveUrl: ({ url }) => /^blob:/i.test(url) && !urls.has(url) ? null : url,
        assets: context.editable ? {
          allowedMimeTypes: ["*/*"],
          maxFileBytes: 10 * 1024 * 1024,
          upload({ file }) {
            const image = /^image\/(png|jpeg|gif|webp|avif)$/.test(file.type);
            // Serve other formats as downloads, including active content like HTML.
            const url = URL.createObjectURL(image ? file : new File([file], file.name, { type: "application/octet-stream" }));
            urls.add(url);
            return image
              ? { kind: "image", url, alt: file.name }
              : { kind: "link", url, label: file.name };
          },
        } : undefined,
      },
    }),
  };
  return {
    markdown,
    destroy() {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    },
  };
}
