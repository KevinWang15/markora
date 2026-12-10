import DOMPurify from "dompurify";
import type { HtmlRenderRequest } from "markora-extension-html";

// Matches markora-extension-html's static allowlist so DOMPurify strips
// disallowed tags and attributes instead of failing the whole preview block.
const ALLOWED_TAGS = [
  "abbr", "address", "article", "aside", "b", "bdi", "bdo", "blockquote",
  "br", "caption", "cite", "code", "col", "colgroup", "dd", "del", "dfn",
  "div", "dl", "dt", "em", "figcaption", "figure", "footer", "h1", "h2",
  "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "i", "ins", "kbd",
  "li", "main", "mark", "nav", "ol", "p", "pre", "q", "rp", "rt", "ruby",
  "s", "samp", "section", "small", "span", "strong", "sub", "sup", "table",
  "tbody", "td", "tfoot", "th", "thead", "time", "tr", "u", "ul", "var", "wbr",
];

const ALLOWED_ATTR = [
  "dir", "lang", "title", "colspan", "rowspan", "scope", "span",
  "start", "reversed", "type", "value", "datetime",
];

function isValidAttributeValue(tag: string, name: string, value: string) {
  if (name === "dir") return /^(?:auto|ltr|rtl)$/iu.test(value);
  if (name === "lang") return value.length <= 64 && /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/u.test(value);
  if (name === "title") return value.length <= 1024 && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(value);
  if ((tag === "td" || tag === "th") && (name === "colspan" || name === "rowspan")) return isIntInRange(value, 1, 100);
  if (tag === "th" && name === "scope") return /^(?:col|colgroup|row|rowgroup)$/u.test(value);
  if ((tag === "col" || tag === "colgroup") && name === "span") return isIntInRange(value, 1, 100);
  if (tag === "ol" && name === "start") return isIntInRange(value, -999_999, 999_999);
  if (tag === "ol" && name === "reversed") return true;
  if (tag === "ol" && name === "type") return /^(?:1|A|a|I|i)$/u.test(value);
  if (tag === "li" && name === "value") return isIntInRange(value, -999_999, 999_999);
  if (tag === "time" && name === "datetime") return value.length <= 128 && /^[A-Za-z0-9:+., TZW-]+$/u.test(value);
  return false;
}

function isIntInRange(value: string, min: number, max: number) {
  if (!/^-?\d+$/u.test(value)) return false;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max;
}

/** Sanitize an HTML block into a detached, network-inert fragment for preview. */
export function renderHtmlBlockPreview({ ownerDocument, source }: HtmlRenderRequest): DocumentFragment {
  const sanitized = DOMPurify.sanitize(source, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
  const fragment = ownerDocument.importNode(sanitized, true);
  for (const element of fragment.querySelectorAll("*")) {
    const tag = element.localName.toLowerCase();
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (!isValidAttributeValue(tag, name, attribute.value)) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  return fragment;
}
