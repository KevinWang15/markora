import { AllSelection, TextSelection } from "prosemirror-state";
import type { MarkdownEditor } from "./editorApi";

/** Share link creation between slash actions and compact editing surfaces. */
export function insertEditableLink(editor: MarkdownEditor): boolean {
  const { view } = editor;
  const { doc, selection } = view.state;
  // Select-all in a single paragraph includes its outer node boundaries.
  if (selection instanceof AllSelection && doc.childCount === 1 && doc.firstChild?.inlineContent) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, 1, doc.content.size - 1)));
  }
  const { from, empty, $from } = view.state.selection;
  if (!view.state.schema.marks.link || !$from.parent.inlineContent || $from.parent.type.spec.code) return false;
  if (editor.ui?.editLink()) return true;
  if (empty) {
    const label = "Link";
    const tr = view.state.tr.insertText(label, from);
    tr.setSelection(TextSelection.create(tr.doc, from, from + label.length));
    view.dispatch(tr.scrollIntoView());
  }
  if (!editor.commands.setLink("https://example.com")) return false;
  editor.focus({ anchor: from + 1 });
  editor.ui?.editLink();
  return true;
}
