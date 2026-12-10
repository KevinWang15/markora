import Code2 from "@lucide/icons/icons/code";
import { useRef, useState } from "react";
import { WindowDialog } from "./WindowDialog";

export type SourceEdit = { title: string; source: string; update: (source: string) => boolean };

export function SourceDialog({
  request,
  themeId,
  onClose,
  onSaved,
}: {
  request: SourceEdit;
  themeId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [source, setSource] = useState(request.source);
  const [error, setError] = useState<string>();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  return <WindowDialog
    windowName="markora-window:source"
    windowTitle={`${request.title} — Markora`}
    themeId={themeId}
    title={request.title}
    message="Edit the source used to render this preview."
    icon={Code2}
    initialFocus={textareaRef}
    onCancel={onClose}
    error={error}
    content={
      <textarea
        ref={textareaRef}
        className="app-textarea"
        aria-label="Preview source"
        value={source}
        spellCheck={false}
        onChange={event => setSource(event.target.value)}
      />
    }
  >
    <button className="markora-dialog-button" type="button" onClick={onClose}>Cancel</button>
    <button className="markora-dialog-button markora-dialog-button-primary" type="button" onClick={() => {
      if (source === request.source) { onClose(); return; }
      if (!request.update(source)) { setError("The source is invalid or this block has changed. Review the source, or reopen this dialog."); return; }
      onSaved(); onClose();
    }}>Apply source</button>
  </WindowDialog>;
}
