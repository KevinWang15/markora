// The API reference and embedding examples publish the same integration snippets.
export type EditorRecipe = { title: string; summary: string; snippet: string };

export const blockHandles = {
  title: "Block handles and insertion",
  summary: "Opt in per editor. Hover a block or press Alt+F10. The plus button shares the slash menu, including custom commands. Drag the grip or focus it and use ↑ or ↓. Escape cancels.",
  snippet: `import { createEditor } from "markora";
import { createBlockHandlesExtension } from "markora/block-handles";
import "markora/styles.css";
import "markora/block-handles.css";

const handles = createBlockHandlesExtension();
const editor = createEditor({
  element,
  markdown,
  slashCommands: true,
  extensions: [handles],
});

// Read-only editors hide the controls automatically.
function setHandlesVisible(visible: boolean) {
  editor.extensions.get(handles).commands.setEnabled(visible);
}`,
};

export const markdownCodec = {
  title: "Markdown snapshots without a browser",
  summary: "Compile the same dialect as the client, including any schema extensions. Read the Yjs state and Markdown together before awaiting storage. Only seed a new room.",
  snippet: `import { createMarkdownEditorCodec } from "markora";
import { Y, seedYDocFromMarkdown, yFragmentToMarkdown } from "markora/collab";

const codec = createMarkdownEditorCodec();
const doc = new Y.Doc();
seedYDocFromMarkdown(codec, doc, "# **Project** notes");

// After applying updates to the room
const state = Y.encodeStateAsUpdate(doc);
const markdown = yFragmentToMarkdown(codec, doc);
doc.destroy();`,
};

export const selectionBookmarks = {
  title: "Track a selection across edits",
  summary: "Store relative endpoints for a bookmark or an external discussion. Resolve them against the same Yjs document and field. Keep a text quote for recovery if the range disappears.",
  snippet: `import { encodeYjsRange, resolveYjsRange } from "markora/collab";

const { from, to } = editor.view.state.selection;
const range = encodeYjsRange(doc, editor, { from, to });
if (range) {
  const quote = editor.view.state.doc.textBetween(from, to, " ");
  saveBookmark({ range, quote });
}

// Later, after local or remote changes
const saved = loadBookmark();
if (saved) {
  const current = resolveYjsRange(doc, editor, saved.range);
  if (current) selectText(current);
  else showMissingQuote(saved.quote);
}`,
};

export const markdownThreads = {
  title: "Markdown comments and replies",
  summary: "Pass the editor factory to use compact Markdown composers and read-only previews. Each draft gets independent history. Enter adds a line and Ctrl or Cmd + Enter submits. The host supplies file storage and URL resolution.",
  snippet: `import { createEditor } from "markora";
import { createCommentsExtension, createCommentsPanel } from "markora/comments";
import "markora/styles.css";
import "markora/comments.css";
import "markora/mentions.css";

const currentUser = { name: "Ada", color: "#2563eb" };
const comments = createCommentsExtension({
  currentUser,
  mentions: directory,
  overlappingHighlight: "allow",
  allowInReadOnly: true,
  onMentioned: ({ handles, threadId }) => notifyTeam(handles, threadId),
  onRequestCreateComment: selection => panel.openComposer(selection),
});

const editor = createEditor({
  element, markdown, editable: false,
  attributes: { role: "document", tabindex: "-1" },
  extensions: [comments],
});

const panel = createCommentsPanel({
  editor, comments, currentUser,
  container: sidebar,
  mentions: directory,
  markdown: {
    createEditor,
    maxLength: 10_000,
    configure: ({ editable }) => ({
      callouts: true,
      resources: {
        resolveUrl,
        assets: editable ? {
          allowedMimeTypes: ["image/*", "application/pdf", "text/plain"],
          upload,
        } : undefined,
      },
    }),
  },
});`,
};

export const commentActions = {
  title: "Host-controlled comment actions",
  summary: "Define permissions and asynchronous writes once for the sidebar and floating controls. Both prevent duplicate submissions while a write is pending. Rejecting a write preserves the draft. Enforce permissions on the server for every mutation.",
  snippet: `import { createCommentsExtension } from "markora/comments";

const comments = createCommentsExtension({
  canReply: thread => permissions(thread.id).reply,
  canChangeThreadStatus: thread => permissions(thread.id).moderate,
  canChangeThreadColor: thread => permissions(thread.id).moderate,
  canDeleteThread: thread => permissions(thread.id).moderate,
  onMutation: async (action): Promise<boolean> => {
    const result = await saveCommentAction(action);
    if (!result.accepted) return false;
    editor.extensions.get(comments).commands.loadThreads(result.threads);
    return true;
  },
  onMutationError: showError,
});

// After mounting, refresh the panel when permissions change.
panel.refresh();`,
};

export const mentionProvider = {
  title: "One mention provider for editors and native fields",
  summary: "Pass the same directory to the editor, comments and standalone inputs. Forward the abort signal to cancel stale lookups. The picker preserves provider ranking and displays loading, empty and error states.",
  snippet: `import { createEditor } from "markora";
import {
  attachMentionAutocomplete, createMentionsExtension,
  extractMentionsFromText, type MentionProvider,
} from "markora/mentions";
import "markora/styles.css";
import "markora/mentions.css";

const directory: MentionProvider = {
  search: (query, signal) => searchDirectory(query, signal),
  resolve: handle => peopleByHandle.get(handle) ?? null,
  emptyMessage: "No matching people",
  errorMessage: "Could not load people",
};

const mentions = createMentionsExtension({
  items: directory,
  onMentionClick: ({ handle, item }) => openProfile(handle, item),
});
const editor = createEditor({ element, markdown, extensions: [mentions] });
const picker = attachMentionAutocomplete(input, { items: directory });
const handles = extractMentionsFromText(input.value);
// When the field unmounts
picker.destroy();`,
};
