import { focusWithoutScroll } from "../overlayTheme";
import {
  findMentionByHandle,
  sanitizeMentionColor,
  type MentionItem,
  type MentionSource,
} from "../mentions/types";

export type RichCommentMentionClickEvent = Readonly<{
  handle: string;
  item: MentionItem | null;
  nativeEvent: MouseEvent;
}>;

export type RenderRichCommentOptions = Readonly<{
  mentions?: MentionSource;
  onMentionClick?: (event: RichCommentMentionClickEvent) => void;
}>;

function sanitizeLinkHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[a-zA-Z0-9_]/.test(ch));
}

function isMentionBoundary(ch: string | undefined): boolean {
  if (!ch) return true;
  return /[\s([{"'*_~\u2014\u2013\u201c\u2018\uff08\uff0c\u3002\u3001:,;]/u.test(ch);
}

function isMentionEndBoundary(ch: string | undefined): boolean {
  if (!ch) return true;
  return /[\s)\]}"'*_~.,;:!?\u2014\u2013\u201d\u2019\uff09\uff0c\u3002\u3001\uff1a\uff1b\uff01\uff1f]/u.test(ch);
}

function findBalancedCloseParen(text: string, openParenIdx: number): number {
  let depth = 0;
  for (let i = openParenIdx + 1; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === "(") depth += 1;
    else if (c === ")") {
      if (depth === 0) return i;
      depth -= 1;
    } else if (/\s/.test(c)) {
      return -1;
    }
  }
  return -1;
}

function findWordBoundaryUnderscore(text: string, startAfterOpen: number): number {
  let idx = text.indexOf("_", startAfterOpen);
  while (idx > startAfterOpen) {
    if (text[idx - 1] !== " " && !isWordChar(text[idx + 1])) {
      return idx;
    }
    idx = text.indexOf("_", idx + 1);
  }
  return -1;
}

/**
 * Safely parse and append inline Markdown + `@mention` nodes using pure DOM
 * APIs (`createElement` + `textContent`). Never uses `innerHTML`, so untrusted
 * remote comments can never inject HTML or script content.
 */
function appendInlineMarkdown(
  ownerDoc: Document,
  parent: Node,
  text: string,
  options: RenderRichCommentOptions,
  depth = 0,
  inLink = false,
): void {
  if (!text) return;
  if (depth > 4) {
    parent.appendChild(ownerDoc.createTextNode(text));
    return;
  }

  let cursor = 0;
  let plainStart = 0;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      parent.appendChild(ownerDoc.createTextNode(text.slice(plainStart, end)));
    }
  };

  while (cursor < text.length) {
    const ch = text[cursor]!;

    // 1. Inline code: `code`
    if (ch === "`") {
      const close = text.indexOf("`", cursor + 1);
      if (close > cursor + 1) {
        flushPlain(cursor);
        const codeEl = ownerDoc.createElement("code");
        codeEl.className = "mdw-comment-rich__code";
        codeEl.textContent = text.slice(cursor + 1, close);
        parent.appendChild(codeEl);
        cursor = close + 1;
        plainStart = cursor;
        continue;
      }
    }

    // 2. Markdown link: [label](url) (supports balanced parentheses in URLs like Wikipedia)
    if (!inLink && ch === "[") {
      const closeBracket = text.indexOf("]", cursor + 1);
      if (closeBracket > cursor + 1 && text[closeBracket + 1] === "(") {
        const closeParen = findBalancedCloseParen(text, closeBracket + 1);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(cursor + 1, closeBracket);
          const rawUrl = text.slice(closeBracket + 2, closeParen);
          const safeHref = sanitizeLinkHref(rawUrl);
          if (safeHref) {
            flushPlain(cursor);
            const a = ownerDoc.createElement("a");
            a.className = "mdw-comment-rich__link";
            a.href = safeHref;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            appendInlineMarkdown(ownerDoc, a, label, options, depth + 1, true);
            parent.appendChild(a);
            cursor = closeParen + 1;
            plainStart = cursor;
            continue;
          }
        }
      }
    }

    // 3. Bold: **text**
    if (ch === "*" && text[cursor + 1] === "*") {
      const close = text.indexOf("**", cursor + 2);
      if (close > cursor + 2 && text[cursor + 2] !== " ") {
        flushPlain(cursor);
        const strong = ownerDoc.createElement("strong");
        appendInlineMarkdown(ownerDoc, strong, text.slice(cursor + 2, close), options, depth + 1, inLink);
        parent.appendChild(strong);
        cursor = close + 2;
        plainStart = cursor;
        continue;
      }
    }

    // 4. Strikethrough: ~~text~~
    if (ch === "~" && text[cursor + 1] === "~") {
      const close = text.indexOf("~~", cursor + 2);
      if (close > cursor + 2 && text[cursor + 2] !== " ") {
        flushPlain(cursor);
        const del = ownerDoc.createElement("del");
        appendInlineMarkdown(ownerDoc, del, text.slice(cursor + 2, close), options, depth + 1, inLink);
        parent.appendChild(del);
        cursor = close + 2;
        plainStart = cursor;
        continue;
      }
    }

    // 5. Italic: *text* or boundary-safe _text_ (never inside snake_case_identifiers)
    if (ch === "*" && text[cursor + 1] !== "*" && text[cursor + 1] !== " ") {
      const close = text.indexOf("*", cursor + 1);
      if (close > cursor + 1 && text[close - 1] !== " ") {
        flushPlain(cursor);
        const em = ownerDoc.createElement("em");
        appendInlineMarkdown(ownerDoc, em, text.slice(cursor + 1, close), options, depth + 1, inLink);
        parent.appendChild(em);
        cursor = close + 1;
        plainStart = cursor;
        continue;
      }
    }
    if (ch === "_" && !isWordChar(text[cursor - 1]) && text[cursor + 1] !== "_" && text[cursor + 1] !== " ") {
      const close = findWordBoundaryUnderscore(text, cursor + 1);
      if (close > cursor + 1) {
        flushPlain(cursor);
        const em = ownerDoc.createElement("em");
        appendInlineMarkdown(ownerDoc, em, text.slice(cursor + 1, close), options, depth + 1, inLink);
        parent.appendChild(em);
        cursor = close + 1;
        plainStart = cursor;
        continue;
      }
    }

    // 6. Bare http(s):// autolink (preserves balanced trailing parens like Wikipedia URLs)
    if (
      !inLink
      && (text.startsWith("https://", cursor) || text.startsWith("http://", cursor))
      && (cursor === 0 || /[\s([{"']/.test(text[cursor - 1]!))
    ) {
      let end = cursor;
      let openParens = 0;
      while (end < text.length && !/[\s<>"'`]/.test(text[end]!)) {
        if (text[end] === "(") openParens += 1;
        else if (text[end] === ")") openParens -= 1;
        end += 1;
      }
      while (end > cursor) {
        const last = text[end - 1]!;
        if (last === ")" && openParens < 0) {
          openParens += 1;
          end -= 1;
        } else if (/[.,;:!?]/.test(last)) {
          end -= 1;
        } else {
          break;
        }
      }
      const rawUrl = text.slice(cursor, end);
      const safeHref = sanitizeLinkHref(rawUrl);
      if (safeHref) {
        flushPlain(cursor);
        const a = ownerDoc.createElement("a");
        a.className = "mdw-comment-rich__link";
        a.href = safeHref;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = rawUrl;
        parent.appendChild(a);
        cursor = end;
        plainStart = cursor;
        continue;
      }
    }

    // 7. @mention pill (never matching emails or @scope/pkg; never nesting <button> inside <a>)
    if (ch === "@" && isMentionBoundary(text[cursor - 1])) {
      const rest = text.slice(cursor + 1);
      const match = /^([a-zA-Z0-9](?:[a-zA-Z0-9._-]{0,30}[a-zA-Z0-9])?)/.exec(rest);
      if (match) {
        const handle = match[1]!;
        const end = cursor + 1 + handle.length;
        const nextChar = text[end];
        if (nextChar !== "/" && nextChar !== "@" && isMentionEndBoundary(nextChar)) {
          flushPlain(cursor);
          const known = findMentionByHandle(options.mentions, handle);
          const accent = sanitizeMentionColor(known?.color);
          const pill = options.onMentionClick && !inLink
            ? ownerDoc.createElement("button")
            : ownerDoc.createElement("span");
          if (pill instanceof HTMLButtonElement) {
            pill.type = "button";
            pill.addEventListener("click", (event) => {
              event.stopPropagation();
              options.onMentionClick?.(Object.freeze({
                handle,
                item: known,
                nativeEvent: event,
              }));
            });
          }
          pill.className = "mdw-comment-mention";
          pill.dataset.mdwMentionHandle = handle;
          pill.textContent = `@${handle}`;
          if (known) {
            pill.title = `${known.label} (@${handle})`;
          }
          if (accent) {
            pill.style.setProperty("--mdw-mention-accent", accent);
          }
          parent.appendChild(pill);
          cursor = end;
          plainStart = cursor;
          continue;
        }
      }
    }

    cursor += 1;
  }

  flushPlain(text.length);
}

/**
 * Render a rich comment body (`**bold**`, `*italic*`, `~~strike~~`, `` `code` ``,
 * `[links](https://...)`, bullet lists, line breaks, and `@mentions`) into a
 * DocumentFragment using strictly XSS-safe DOM APIs (zero `innerHTML`).
 */
export function renderRichCommentBody(
  ownerDoc: Document,
  body: string,
  options: RenderRichCommentOptions = {},
): DocumentFragment {
  const frag = ownerDoc.createDocumentFragment();
  const normalized = body.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  let paraLines: string[] = [];
  let listItems: string[] = [];

  const flushParagraph = () => {
    if (paraLines.length === 0) return;
    const p = ownerDoc.createElement("p");
    p.className = "mdw-comment-rich__p";
    paraLines.forEach((line, idx) => {
      if (idx > 0) p.appendChild(ownerDoc.createElement("br"));
      appendInlineMarkdown(ownerDoc, p, line, options);
    });
    frag.appendChild(p);
    paraLines = [];
  };

  const flushList = () => {
    if (listItems.length === 0) return;
    const ul = ownerDoc.createElement("ul");
    ul.className = "mdw-comment-rich__list";
    for (const item of listItems) {
      const li = ownerDoc.createElement("li");
      appendInlineMarkdown(ownerDoc, li, item, options);
      ul.appendChild(li);
    }
    frag.appendChild(ul);
    listItems = [];
  };

  for (const line of lines) {
    const bulletMatch = /^\s*[-*]\s+(.+)$/.exec(line);
    if (bulletMatch) {
      flushParagraph();
      listItems.push(bulletMatch[1]!);
      continue;
    }
    if (line.trim() === "") {
      flushList();
      flushParagraph();
      continue;
    }
    flushList();
    paraLines.push(line);
  }

  flushList();
  flushParagraph();
  return frag;
}

/** Wrap the current textarea selection with Markdown syntax (`**`, `*`, `` ` ``) and dispatch `input`. */
export function wrapTextareaSelection(
  textarea: HTMLTextAreaElement,
  prefix: string,
  suffix = prefix,
  placeholder = "text",
): void {
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? start;
  const selected = textarea.value.slice(start, end);
  const inner = selected || placeholder;
  const replacement = `${prefix}${inner}${suffix}`;
  textarea.value = `${textarea.value.slice(0, start)}${replacement}${textarea.value.slice(end)}`;
  const nextStart = start + prefix.length;
  const nextEnd = nextStart + inner.length;
  focusWithoutScroll(textarea);
  textarea.setSelectionRange(nextStart, nextEnd);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Bind `Mod+B`, `Mod+I`, and `Mod+E` Markdown formatting shortcuts to a comment textarea. */
export function bindCommentFormattingShortcuts(textarea: HTMLTextAreaElement): void {
  textarea.addEventListener("keydown", (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (key === "b") {
      event.preventDefault();
      wrapTextareaSelection(textarea, "**", "**", "bold");
    } else if (key === "i") {
      event.preventDefault();
      wrapTextareaSelection(textarea, "*", "*", "italic");
    } else if (key === "e") {
      event.preventDefault();
      wrapTextareaSelection(textarea, "`", "`", "code");
    }
  });
}
