import { insertEditableLink } from "../insertEditableLink";
import type { CreateEditorOptions, MarkdownEditor } from "../editorApi";
import { attachMentionAutocomplete, createMentionsExtension, type InputMentionAutocompleteHandle } from "../mentions";
import type { CommentsPanelOptions } from "./panel";

/** Separate from the parent editor's history, collaboration, plugins and document state. */
export type CommentMarkdownOptions = Readonly<{
  /** Supply the desired editor build explicitly. Plain panels need no full editor. */
  createEditor: (options: CreateEditorOptions) => MarkdownEditor;
  /** Return fresh extensions and UI controllers for each editor. */
  configure?: (context: { editable: boolean }) => Pick<CreateEditorOptions,
    "extensions" | "ui" | "resources" | "slashCommands" | "typing" | "callouts" | "messages" | "shortcuts">;
  /** Maximum length of the serialized Markdown accepted by the host. */
  maxLength?: number;
}>;

type Field = {
  key: string;
  label: string;
  placeholder: string;
  value: string;
  submit: HTMLButtonElement;
  change(markdown: string): void;
};

const icons = {
  table: "M3 4h18v16H3z M3 9h18 M3 14.5h18 M9 9v11 M15 9v11",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7 M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  attach: "M20 11 11 20a6 6 0 0 1-8.5-8.5L12 2a4 4 0 0 1 5.7 5.7l-9.5 9.5a2 2 0 0 1-2.8-2.8L14 6",
  source: "M7 7l-5 5 5 5 M17 7l5 5-5 5 M14 4l-4 16",
  mention: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 8v5a3 3 0 0 0 6 0 10 10 0 1 0-4 7",
  bold: "M7 4h6a4 4 0 0 1 0 8H7z M7 12h7a4 4 0 0 1 0 8H7z",
  italic: "M10 4h9 M5 20h9 M15 4 9 20",
};

export function createPanelMarkdown(panel: CommentsPanelOptions, options: CommentMarkdownOptions) {
  const doc = panel.container.ownerDocument;
  const fields = new Map<string, ReturnType<typeof createField>>();
  const previews = new Map<string, { host: HTMLElement; markdown: string; editor?: MarkdownEditor }>();
  const visible = new Set<string>();
  let focused: HTMLElement | null = null;

  function settings(editable: boolean) {
    const config = options.configure?.({ editable });
    const mentions = createMentionsExtension({
      items: panel.mentions ?? [],
      enabled: editable && !!panel.mentions,
      portalRoot: panel.portalRoot,
      onMentionClick: panel.onMentionClick,
    });
    return {
      ...config, editable,
      extensions: [...(config?.extensions ?? []), mentions],
      slashCommands: editable && (config?.slashCommands ?? true),
    };
  }

  // Rich readers are only mounted when their messages enter the viewport.
  const Observer = doc.defaultView?.IntersectionObserver;
  const observer = Observer && new Observer(entries => {
    for (const entry of entries) {
      const host = entry.target as HTMLElement;
      const preview = previews.get(host.dataset.markdownKey!);
      if (!preview || preview.host !== host) continue;
      if (entry.isIntersecting) mountPreview(preview);
    }
  }, { rootMargin: "200px" });

  function mountPreview(preview: { host: HTMLElement; markdown: string; editor?: MarkdownEditor }) {
    if (preview.editor) return;
    observer?.unobserve(preview.host);
    preview.host.replaceChildren();
    preview.editor = options.createEditor({
      ...settings(false), element: preview.host, markdown: preview.markdown,
      history: false, attributes: { role: "document", tabindex: "-1" },
    });
  }

  function createField(initial: Field) {
    let field = initial;
    const shell = doc.createElement("div");
    shell.className = "mdw-comment-markdown";
    const host = doc.createElement("div");
    host.className = "mdw-comment-markdown__canvas";
    const source = doc.createElement("textarea");
    source.className = "mdw-comment-markdown__source";
    source.hidden = true;
    source.rows = 4;
    source.setAttribute("aria-label", field.label + " Markdown source");
    const tools = doc.createElement("div");
    tools.className = "mdw-comment-markdown__tools";
    tools.setAttribute("role", "group");
    tools.setAttribute("aria-label", "Comment formatting");
    const status = doc.createElement("div");
    status.className = "mdw-comment-markdown__status";
    status.setAttribute("aria-live", "polite");
    shell.append(host, source, tools, status);

    const config = settings(true);
    const editor = options.createEditor({
      ...config, element: host, markdown: field.value, ariaLabel: field.label,
      placeholder: field.placeholder, initialSelection: "end",
      onChange: () => update(),
    });
    let autocomplete: InputMentionAutocompleteHandle | undefined;
    let rejection = "";
    const read = () => source.hidden ? editor.getMarkdown() : source.value;

    function tool(icon: keyof typeof icons, label: string, run: () => void) {
      const button = doc.createElement("button");
      button.type = "button";
      button.title = label;
      button.setAttribute("aria-label", label);
      const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      const path = doc.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("d", icons[icon]);
      svg.append(path);
      button.append(svg);
      button.addEventListener("mousedown", event => event.preventDefault());
      button.addEventListener("click", () => {
        if (editor.isDestroyed) return;
        if (source.hidden) editor.focus();
        run();
      });
      tools.append(button);
      return button;
    }

    if (panel.formattingToolbar !== false) {
      tool("bold", "Bold", () => editor.commands.toggleMark("strong"));
      tool("italic", "Italic", () => editor.commands.toggleMark("em"));
      if (panel.mentions) tool("mention", "Mention someone", () => {
        const { $from } = editor.view.state.selection;
        const before = $from.parent.textBetween(0, $from.parentOffset);
        editor.commands.pastePlainText(before && !/\s$/.test(before) ? " @" : "@");
      });
      tool("link", "Insert link", () => insertEditableLink(editor));
      tool("table", "Insert table", () => editor.commands.insertTable({ rows: 3, columns: 2 }));
      if (config.resources?.assets?.upload) {
        const picker = doc.createElement("input");
        picker.type = "file";
        picker.multiple = true;
        picker.hidden = true;
        picker.addEventListener("change", () => {
          if (!editor.isDestroyed && shell.isConnected && picker.files?.length) editor.assets.upload(picker.files);
          picker.value = "";
        });
        shell.append(picker);
        tool("attach", "Attach files or images", () => picker.click());
      }
    }

    const toggle = tool("source", "Markdown source", () => {
      if (source.hidden) {
        editor.flushChange();
        source.value = editor.getMarkdown();
        host.hidden = true;
        source.hidden = false;
        if (panel.mentions) autocomplete = attachMentionAutocomplete(source, {
          items: panel.mentions, portalRoot: panel.portalRoot,
        });
        source.focus();
        source.setSelectionRange(source.value.length, source.value.length);
      } else {
        autocomplete?.destroy();
        autocomplete = undefined;
        source.hidden = true;
        host.hidden = false;
        editor.commands.reconcileMarkdown(source.value, { emitChange: false });
        editor.focus("end");
      }
      toggle.setAttribute("aria-pressed", String(!source.hidden));
      for (const button of tools.querySelectorAll("button")) {
        if (button !== toggle) button.hidden = !source.hidden;
      }
      update();
    });

    function update() {
      if (editor.isDestroyed) return;
      const markdown = read();
      field.change(markdown);
      const uploads = editor.assets.getUploads();
      const tooLong = options.maxLength != null && markdown.length > options.maxLength;
      const empty = !markdown.trim();
      shell.dataset.empty = String(empty && source.hidden && !uploads.length);
      field.submit.disabled = empty || tooLong || uploads.length > 0;
      field.submit.title = field.submit.textContent + " (Ctrl/⌘ + Enter)";
      toggle.disabled = uploads.length > 0;
      status.replaceChildren();
      if (tooLong) status.append("Comment exceeds " + options.maxLength + " characters.");
      if (rejection) status.append(rejection);
      for (const upload of uploads) {
        const row = doc.createElement("div");
        const info = doc.createElement("span");
        const failed = upload.status === "failed";
        const progress = upload.progress == null ? "Uploading…" : Math.round(upload.progress * 100) + "%";
        const cause = upload.error?.cause;
        const message = cause instanceof Error && cause.message ? cause.message : "Upload failed";
        if (!failed) row.dataset.uploading = "";
        info.textContent = upload.file.name + " · " + (failed ? message : progress);
        row.append(info);
        const action = (text: string, fn: () => void) => {
          const button = doc.createElement("button");
          button.type = "button";
          button.textContent = text;
          button.addEventListener("click", fn);
          row.append(button);
        };
        if (failed) action("Retry", () => editor.assets.retry(upload.id));
        action(failed ? "Dismiss" : "Cancel", () => editor.assets.cancel(upload.id));
        status.append(row);
      }
    }

    const unsubscribe = editor.subscribe("asset", event => {
      if (event.reason === "rejected") rejection = event.upload.error?.message || "Upload rejected";
      else if (event.reason === "started") rejection = "";
      update();
    });
    source.addEventListener("input", update);
    shell.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing || !(event.metaKey || event.ctrlKey)) return;
      if (event.target !== source && !host.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      update();
      if (!field.submit.disabled) field.submit.click();
    }, true);
    update();
    return {
      shell, editor, read,
      get visual() { return source.hidden; },
      connect(next: Field) { field = next; update(); },
      focus() { if (source.hidden) editor.focus(); else source.focus(); },
      destroy() { unsubscribe(); autocomplete?.destroy(); editor.destroy(); },
    };
  }

  function discard(key: string) {
    fields.get(key)?.destroy();
    fields.delete(key);
  }

  return {
    begin() {
      visible.clear();
      const active = (panel.container.getRootNode() as Document | ShadowRoot).activeElement;
      focused = active?.closest(".mdw-comment-markdown") ? active as HTMLElement : null;
    },
    field(config: Field) {
      visible.add(config.key);
      let field = fields.get(config.key);
      if (field) field.connect(config);
      else {
        field = createField(config);
        fields.set(config.key, field);
      }
      return field;
    },
    renderMessage(key: string, markdown: string, target: HTMLElement) {
      visible.add(key);
      let preview = previews.get(key);
      if (preview && preview.markdown !== markdown) {
        observer?.unobserve(preview.host);
        preview.editor?.destroy();
        preview = undefined;
      }
      if (!preview) {
        const host = doc.createElement("div");
        host.className = "mdw-comment-markdown-body";
        host.dataset.markdownKey = key;
        host.textContent = markdown;
        preview = { host, markdown };
        previews.set(key, preview);
        if (observer) observer.observe(host);
        else mountPreview(preview);
      }
      target.append(preview.host);
    },
    editorAt(target: Node) {
      for (const field of fields.values()) {
        if (field.visual && field.shell.contains(target) && field.shell.isConnected) return field.editor;
      }
      return null;
    },
    discard,
    finish() {
      for (const key of fields.keys()) if (!visible.has(key)) discard(key);
      for (const [key, preview] of previews) {
        if (visible.has(key)) continue;
        observer?.unobserve(preview.host);
        preview.editor?.destroy();
        previews.delete(key);
      }
      if (focused?.isConnected && panel.container.contains(focused)) focused.focus({ preventScroll: true });
      focused = null;
    },
    destroy() {
      observer?.disconnect();
      for (const field of fields.values()) field.destroy();
      fields.clear();
      for (const preview of previews.values()) preview.editor?.destroy();
      previews.clear();
    },
  };
}
