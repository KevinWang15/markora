import { redo as defaultRedo, undo as defaultUndo } from "prosemirror-history";
import { Plugin, type Command } from "prosemirror-state";

export function createNativeHistoryPlugin(
  commands?: Readonly<{ undo?: Command; redo?: Command }>,
) {
  const undoCommand = commands?.undo ?? defaultUndo;
  const redoCommand = commands?.redo ?? defaultRedo;

  return new Plugin({
    props: {
      handleDOMEvents: {
        input(view, event) {
          if (!view.editable || view.composing || !("inputType" in event)) {
            return false;
          }

          const { inputType, isComposing } = event as InputEvent;

          if (isComposing) {
            return false;
          }

          if (inputType === "historyUndo") {
            return undoCommand(view.state, view.dispatch, view);
          }

          if (inputType === "historyRedo") {
            return redoCommand(view.state, view.dispatch, view);
          }

          return false;
        },
      },
    },
  });
}
