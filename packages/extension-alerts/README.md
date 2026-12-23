# markora-extension-alerts

> **Note:** GitHub-style callout blocks (`NOTE`, `TIP`, `IMPORTANT`, `WARNING`,
> `CAUTION`) are now built directly into `markora` (enabled by default in root
> `createEditor()`, disableable via `callouts: false`, and exported via
> `markora/alerts` + `markora/alerts.css`). This workspace package is a
> lightweight compatibility re-export of `markora/alerts`.

Optional semantic GitHub-style alerts for embedded `markora` and
`markora/minimal` editors.

## Install and use

Prefer importing directly from `markora/alerts` (or using root `createEditor()`,
which enables callouts automatically and includes their styles in
`markora/styles.css`):

```ts
import { createEditor } from "markora";
import "markora/styles.css";

// Enabled by default; pass `callouts: false` to disable.
const editor = createEditor({
  element,
  markdown: "> [!NOTE]\n> Editable body",
});
```

For `markora/minimal` or explicit extension handle access, import from
`markora/alerts` (or the `markora-extension-alerts` workspace alias):

```ts
import { createEditor } from "markora/minimal";
import { createAlertsExtension } from "markora/alerts";
import "markora/minimal.css";
import "markora/alerts.css";

const alerts = createAlertsExtension();

const editor = createEditor({
  element,
  extensions: [alerts],
  markdown: "> [!NOTE]\n> Editable body",
});

editor.extensions.get(alerts).commands.setKind("warning");
```

The extension recognizes `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, and `CAUTION`
markers case-insensitively when the marker is the first blockquote content
line. It serializes the kind in uppercase and keeps the body as ordinary
editable Markdown blocks. No-blank Setext headings and `---` thematic breaks
after an exact marker are recovered from Markdown look-behind; other
non-paragraph first blocks receive a quoted blank separator on output.
Malformed, unknown, escaped, formatted, or titled markers remain ordinary
blockquotes. A marker followed only by `===` is also ordinary Markdown because
that delimiter is not a standalone body block. The demo-only `:::note` dialect
is not accepted.

## Public API

`createAlertsExtension({ messages? })` returns the exact definition handle used
to obtain typed `commands` and `state` from `editor.extensions`.

Commands:

- `wrap(kind?)`
- `toggle(kind?)`
- `setKind(kind)`
- `unwrap()`

State:

- `getActive()` and `getAlerts()`
- `isActive()`
- `canWrap(kind?)`, `canToggle(kind?)`, `canSetKind(kind)`, and `canUnwrap()`

Successful mutations are single extension-origin transactions. Semantic no-ops,
read-only editors, and active composition return `false`.

All package-owned copy can be replaced through a validated partial `messages`
object. `defaultAlertsMessages` and `alertKinds` are frozen exports. Styles are
an explicit import and expose `--mdw-alert-*` variables for host theming.

## Persistence

Persist `editor.extensions.manifest` beside Markdown and restore the same
compatible extension set before editing. Without this package, the base editor
interprets the syntax as an ordinary blockquote and may escape or fold its
marker during serialization.
