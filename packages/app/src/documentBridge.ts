import {
  Decoration,
  DecorationSet,
  Plugin,
  defineMarkdownEditorExtension,
  type Node as MarkdownNode,
} from "markora/extension-api";

/** Uses the editor's configured dialect for history and source validation,
 * and marks the top-level block containing the caret for Focus mode dimming. */
export function createDocumentBridge(onCaretMove?: () => void) {
  return defineMarkdownEditorExtension({
    name: "markora-app-document",
    version: "0.0.1",
    compatibility: { extensionApi: "^1.1.0", markora: "^0.1.0" },
    createRuntime({ codec }) {
      return {
        state: {
          parse: (source: string) => codec.parse(source),
          serialize: (doc: MarkdownNode) => codec.serialize(doc),
        },
        plugins: [{
          id: "active-block",
          create: () => new Plugin({
            props: {
              decorations(state) {
                const { selection, doc } = state;
                let from = -1;
                let to = -1;
                if (selection.$head.depth >= 1) {
                  from = selection.$head.before(1);
                  to = selection.$head.after(1);
                } else if (selection.from < selection.to && selection.to <= doc.content.size) {
                  from = selection.from;
                  to = selection.to;
                }
                if (from < 0 || to <= from) return DecorationSet.empty;
                return DecorationSet.create(doc, [Decoration.node(from, to, { class: "app-focus-active" })]);
              },
            },
            view() {
              return {
                update(view, previousState) {
                  if (onCaretMove && (!view.state.selection.eq(previousState.selection) || !view.state.doc.eq(previousState.doc))) {
                    onCaretMove();
                  }
                },
              };
            },
          }),
        }],
      };
    },
  });
}
