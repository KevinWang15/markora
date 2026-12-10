import Link2 from "@lucide/icons/icons/link-2";
import { useRef, useState } from "react";
import { Dialog } from "./Dialog";

export type LinkRequest = Readonly<{ needsText: boolean; text: string }>;

/** Normalize what people commonly type into a URL field. */
export function normalizeLinkUrl(value: string) {
  const url = value.trim();
  if (!url) return "";
  if (/^[a-z][a-z0-9+.-]*:/iu.test(url) || url.startsWith("#") || url.startsWith("/") || url.startsWith(".")) return url;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(url)) return `mailto:${url}`;
  if (/^(?:www\.|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/:?#]|$)/iu.test(url)) return `https://${url}`;
  return url;
}

export function LinkDialog({ request, onCancel, onSubmit }: Readonly<{
  request: LinkRequest; onCancel: () => void; onSubmit: (url: string, text: string) => void;
}>) {
  const [url, setUrl] = useState("");
  const [text, setText] = useState(request.text);
  const urlRef = useRef<HTMLInputElement>(null);
  const href = normalizeLinkUrl(url);
  const submit = () => { if (href) onSubmit(href, text.trim() || href); };
  return <Dialog title="Insert link" message={request.needsText ? "Add a link and the text people will see."
    : `Link “${request.text.length > 60 ? `${request.text.slice(0, 57)}…` : request.text}” to a web page, file, or heading.`}
    variant="editor" icon={Link2} onCancel={onCancel} initialFocus={urlRef} content={<form className="app-link-form" id="app-link-form"
      onSubmit={event => { event.preventDefault(); submit(); }}>
      <label className="app-field">
        <span className="app-field-label">URL</span>
        <input ref={urlRef} className="app-input" aria-label="Link URL" autoComplete="off" placeholder="https://example.com" spellCheck={false}
          type="text" value={url} onChange={event => setUrl(event.target.value)} />
      </label>
      {request.needsText && <label className="app-field">
        <span className="app-field-label">Text</span>
        <input className="app-input" aria-label="Link text" autoComplete="off" placeholder="Link text" type="text" value={text}
          onChange={event => setText(event.target.value)} />
      </label>}
    </form>}>
    <button className="markora-dialog-button" type="button" onClick={onCancel}>Cancel</button>
    <button className="markora-dialog-button markora-dialog-button-primary" disabled={!href} form="app-link-form" type="submit">Insert link</button>
  </Dialog>;
}
