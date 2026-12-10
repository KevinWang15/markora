import Keyboard from "@lucide/icons/icons/keyboard";
import { Dialog } from "./Dialog";

type Shortcut = readonly [label: string, keys: string];

export function shortcutGroups(isMac: boolean): readonly (readonly [string, readonly Shortcut[]])[] {
  const mod = isMac ? "⌘" : "Ctrl";
  const shift = isMac ? "⇧" : "Shift";
  const join = (...keys: string[]) => keys.join(isMac ? "" : "+");
  return [
    ["File", [
      ["New document", join(mod, "N")],
      ["Open file…", join(mod, "O")],
      ["Open folder…", join(mod, shift, "O")],
      ["Quick open…", join(mod, "P")],
      ["Save", join(mod, "S")],
      ["Save as…", join(mod, shift, "S")],
      ["Preferences…", join(mod, ",")],
    ]],
    ["Edit", [
      ["Undo", join(mod, "Z")],
      ["Redo", join(mod, shift, "Z")],
      ["Copy as Markdown", join(mod, shift, "C")],
      ["Paste as plain text", join(mod, shift, "V")],
      ["Find and replace", join(mod, "F")],
    ]],
    ["Format & Insert", [
      ["Bold", join(mod, "B")],
      ["Italic", join(mod, "I")],
      ["Inline code", join(mod, "E")],
      ["Strikethrough", join(mod, shift, "X")],
      ["Insert link", join(mod, "K")],
      ["Insert table", join(mod, "T")],
      ["Insert math", join(mod, shift, "M")],
    ]],
    ["Paragraph", [
      ["Headings 1–6", `${join(mod, "1")}…6`],
      ["Normal paragraph", join(mod, "0")],
      ["Blockquote", join(mod, shift, "Q")],
      ["Code block", join(mod, shift, "K")],
      ["Bullet list", join(mod, shift, "]")],
      ["Numbered list", join(mod, shift, "[")],
      ["Task list", join(mod, shift, "L")],
    ]],
    ["View", [
      ["Markdown source", join(mod, "/")],
      ["Toggle sidebar", join(mod, shift, "\\")],
      ["Focus mode", join(mod, shift, "F")],
      ["Zoom in / out", `${join(mod, "=")}  ${join(mod, "−")}`],
      ["Reset zoom", join(mod, shift, "0")],
      ["Keyboard shortcuts", join(mod, shift, "/")],
    ]],
  ];
}

export function ShortcutsDialog({ isMac, onClose }: Readonly<{ isMac: boolean; onClose: () => void }>) {
  return <Dialog title="Keyboard shortcuts" message="Work faster without leaving the keyboard." variant="editor" icon={Keyboard}
    onCancel={onClose} content={<div className="app-shortcuts">
      {shortcutGroups(isMac).map(([group, items]) => <section key={group} aria-label={group}>
        <h3>{group}</h3>
        <dl>
          {items.map(([label, keys]) => <div key={label}>
            <dt>{label}</dt>
            <dd>{keys.split("  ").map(combo => <kbd key={combo}>{combo}</kbd>)}</dd>
          </div>)}
        </dl>
      </section>)}
    </div>}>
    <button autoFocus className="markora-dialog-button markora-dialog-button-primary" type="button" onClick={onClose}>Done</button>
  </Dialog>;
}
