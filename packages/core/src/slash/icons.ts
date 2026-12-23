export type SlashCommandIconTone =
  | "indigo"
  | "blue"
  | "green"
  | "orange"
  | "purple"
  | "red"
  | "amber"
  | "teal"
  | "neutral";

export type SlashCommandIconName =
  | "ordered-list"
  | "bullet-list"
  | "code-block"
  | "quote"
  | "divider"
  | "link"
  | "task-list"
  | "heading-1"
  | "heading-2"
  | "heading-3"
  | "table"
  | "image"
  | "callout-note"
  | "callout-tip"
  | "callout-important"
  | "callout-warning"
  | "callout-caution"
  | "math"
  | "diagram"
  | "workflow"
  | "frontmatter"
  | "sparkles"
  | "file"
  | "plus";

export type SlashCommandIconSpec =
  | SlashCommandIconName
  | (string & {})
  | ((doc: Document) => HTMLElement | SVGElement);

const SVG_NS = "http://www.w3.org/2000/svg";

type SvgElementSpec = readonly [
  tag: "path" | "rect" | "circle" | "line" | "polyline",
  attrs: Readonly<Record<string, string>>,
];

const BUILTIN_ICONS: Readonly<Record<SlashCommandIconName, Readonly<{
  viewBox: string;
  fill?: boolean;
  elements: readonly SvgElementSpec[];
}>>> = Object.freeze({
  "ordered-list": {
    viewBox: "0 0 20 20",
    elements: [
      ["line", { x1: "8.5", y1: "5", x2: "17", y2: "5" }],
      ["line", { x1: "8.5", y1: "10", x2: "17", y2: "10" }],
      ["line", { x1: "8.5", y1: "15", x2: "17", y2: "15" }],
      ["path", { d: "M3.5 4.2h1.2v3.3M3.3 7.5h2.4" }],
      ["path", { d: "M3.2 12.2c0-.8.6-1.3 1.4-1.3.7 0 1.3.4 1.3 1.1 0 .5-.3.9-.9 1.3l-1.8 1.5h2.9" }],
    ],
  },
  "bullet-list": {
    viewBox: "0 0 20 20",
    elements: [
      ["circle", { cx: "4.2", cy: "5", r: "1.1", fill: "currentColor", stroke: "none" }],
      ["circle", { cx: "4.2", cy: "10", r: "1.1", fill: "currentColor", stroke: "none" }],
      ["circle", { cx: "4.2", cy: "15", r: "1.1", fill: "currentColor", stroke: "none" }],
      ["line", { x1: "8", y1: "5", x2: "17", y2: "5" }],
      ["line", { x1: "8", y1: "10", x2: "17", y2: "10" }],
      ["line", { x1: "8", y1: "15", x2: "17", y2: "15" }],
    ],
  },
  "code-block": {
    viewBox: "0 0 20 20",
    elements: [
      ["path", { d: "M7.5 4.2C6 4.2 5.4 5 5.4 6.2v2.1c0 .9-.6 1.5-1.5 1.7.9.2 1.5.8 1.5 1.7v2.1c0 1.2.6 2 2.1 2" }],
      ["path", { d: "M12.5 4.2c1.5 0 2.1.8 2.1 2v2.1c0 .9.6 1.5 1.5 1.7-.9.2-1.5.8-1.5 1.7v2.1c0 1.2-.6 2-2.1 2" }],
    ],
  },
  quote: {
    viewBox: "0 0 20 20",
    fill: true,
    elements: [
      ["path", { d: "M8.3 5.2C5.4 6.3 3.6 8.5 3.6 11.4c0 2.1 1.4 3.4 3.1 3.4 1.6 0 2.8-1.2 2.8-2.7 0-1.4-1-2.5-2.4-2.6.2-1.3 1-2.3 2.1-2.9l-.9-1.4Zm7.3 0c-2.9 1.1-4.7 3.3-4.7 6.2 0 2.1 1.4 3.4 3.1 3.4 1.6 0 2.8-1.2 2.8-2.7 0-1.4-1-2.5-2.4-2.6.2-1.3 1-2.3 2.1-2.9l-.9-1.4Z" }],
    ],
  },
  divider: {
    viewBox: "0 0 20 20",
    elements: [
      ["line", { x1: "3", y1: "10", x2: "17", y2: "10", "stroke-width": "2" }],
      ["line", { x1: "4.5", y1: "5.5", x2: "8", y2: "5.5" }],
      ["line", { x1: "12", y1: "5.5", x2: "15.5", y2: "5.5" }],
      ["line", { x1: "4.5", y1: "14.5", x2: "8", y2: "14.5" }],
      ["line", { x1: "12", y1: "14.5", x2: "15.5", y2: "14.5" }],
    ],
  },
  link: {
    viewBox: "0 0 20 20",
    elements: [
      ["path", { d: "M8.4 11.6a3.4 3.4 0 0 0 4.8 0l2.2-2.2a3.4 3.4 0 0 0-4.8-4.8L9.3 5.9" }],
      ["path", { d: "M11.6 8.4a3.4 3.4 0 0 0-4.8 0L4.6 10.6a3.4 3.4 0 0 0 4.8 4.8l1.3-1.3" }],
    ],
  },
  "task-list": {
    viewBox: "0 0 20 20",
    elements: [
      ["rect", { x: "3.2", y: "3.2", width: "13.6", height: "13.6", rx: "3" }],
      ["polyline", { points: "6.8 10.2 9.1 12.5 13.4 7.7" }],
    ],
  },
  "heading-1": {
    viewBox: "0 0 20 20",
    elements: [
      ["path", { d: "M3.5 5v10M10.5 5v10M3.5 10h7M14 7.2 15.8 5.5V15" }],
    ],
  },
  "heading-2": {
    viewBox: "0 0 20 20",
    elements: [
      ["path", { d: "M3 5v10M9.5 5v10M3 10h6.5M12.5 8.2c0-1.3 1-2.2 2.2-2.2 1.2 0 2.1.8 2.1 2 0 1-.6 1.7-1.6 2.6L12.4 14.5H17" }],
    ],
  },
  "heading-3": {
    viewBox: "0 0 20 20",
    elements: [
      ["path", { d: "M3 5v10M9.5 5v10M3 10h6.5M12.7 7.1c.4-.7 1.1-1.1 2-1.1 1.2 0 2 .7 2 1.8 0 .9-.6 1.6-1.5 1.8 1.1.2 1.8 1 1.8 2.1 0 1.3-1 2.2-2.4 2.2-1 0-1.8-.4-2.2-1.2" }],
    ],
  },
  table: {
    viewBox: "0 0 20 20",
    elements: [
      ["rect", { x: "3", y: "3.5", width: "14", height: "13", rx: "2" }],
      ["line", { x1: "3", y1: "8", x2: "17", y2: "8" }],
      ["line", { x1: "3", y1: "12.5", x2: "17", y2: "12.5" }],
      ["line", { x1: "8.2", y1: "3.5", x2: "8.2", y2: "16.5" }],
      ["line", { x1: "12.8", y1: "3.5", x2: "12.8", y2: "16.5" }],
    ],
  },
  image: {
    viewBox: "0 0 20 20",
    elements: [
      ["rect", { x: "3", y: "3.5", width: "14", height: "13", rx: "2" }],
      ["circle", { cx: "7.2", cy: "7.5", r: "1.2", fill: "currentColor", stroke: "none" }],
      ["path", { d: "m17 13-3.6-3.6a1 1 0 0 0-1.4 0L6.5 15" }],
    ],
  },
  "callout-note": {
    viewBox: "0 0 16 16",
    fill: true,
    elements: [
      ["path", { d: "M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z" }],
    ],
  },
  "callout-tip": {
    viewBox: "0 0 16 16",
    fill: true,
    elements: [
      ["path", { d: "M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z" }],
    ],
  },
  "callout-important": {
    viewBox: "0 0 16 16",
    fill: true,
    elements: [
      ["path", { d: "M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z" }],
    ],
  },
  "callout-warning": {
    viewBox: "0 0 16 16",
    fill: true,
    elements: [
      ["path", { d: "M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z" }],
    ],
  },
  "callout-caution": {
    viewBox: "0 0 16 16",
    fill: true,
    elements: [
      ["path", { d: "M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z" }],
    ],
  },
  math: {
    viewBox: "0 0 20 20",
    elements: [
      ["path", { d: "M15 4.5H5.5l5.2 5.5-5.2 5.5H15" }],
    ],
  },
  diagram: {
    viewBox: "0 0 20 20",
    elements: [
      ["circle", { cx: "5.5", cy: "5.5", r: "2" }],
      ["circle", { cx: "14.5", cy: "5.5", r: "2" }],
      ["circle", { cx: "10", cy: "14.5", r: "2" }],
      ["path", { d: "M5.5 7.5v2a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2v-2M10 11.5v1" }],
    ],
  },
  workflow: {
    viewBox: "0 0 20 20",
    elements: [
      ["rect", { x: "3", y: "3.5", width: "5.5", height: "4.5", rx: "1.2" }],
      ["rect", { x: "11.5", y: "12", width: "5.5", height: "4.5", rx: "1.2" }],
      ["path", { d: "M8.5 5.8h2a2 2 0 0 1 2 2V12" }],
    ],
  },
  frontmatter: {
    viewBox: "0 0 20 20",
    elements: [
      ["rect", { x: "4", y: "2.8", width: "12", height: "14.4", rx: "2" }],
      ["line", { x1: "7", y1: "7", x2: "13", y2: "7" }],
      ["line", { x1: "7", y1: "10.2", x2: "13", y2: "10.2" }],
      ["line", { x1: "7", y1: "13.4", x2: "10.5", y2: "13.4" }],
    ],
  },
  sparkles: {
    viewBox: "0 0 20 20",
    elements: [
      ["path", { d: "M10 2.5 11.6 7.4 16.5 9 11.6 10.6 10 15.5 8.4 10.6 3.5 9 8.4 7.4Z" }],
      ["path", { d: "M15.5 3.2v2.4M14.3 4.4h2.4" }],
    ],
  },
  file: {
    viewBox: "0 0 20 20",
    elements: [
      ["path", { d: "M5.5 2.8h6l3.5 3.5v10.9a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 4 17.2V4.3a1.5 1.5 0 0 1 1.5-1.5Z" }],
      ["path", { d: "M11.5 2.8v3.5H15" }],
    ],
  },
  plus: {
    viewBox: "0 0 20 20",
    elements: [
      ["line", { x1: "10", y1: "4.5", x2: "10", y2: "15.5" }],
      ["line", { x1: "4.5", y1: "10", x2: "15.5", y2: "10" }],
    ],
  },
});

export const SLASH_COMMAND_ICONS: readonly SlashCommandIconName[] = Object.freeze(
  Object.keys(BUILTIN_ICONS) as SlashCommandIconName[],
);

export function createSlashCommandIcon(
  ownerDocument: Document,
  icon: SlashCommandIconSpec | undefined,
): HTMLElement | SVGElement {
  if (typeof icon === "function") {
    return icon(ownerDocument);
  }

  if (typeof icon === "string" && Object.prototype.hasOwnProperty.call(BUILTIN_ICONS, icon)) {
    const spec = BUILTIN_ICONS[icon as SlashCommandIconName];
    const svg = ownerDocument.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", spec.viewBox);
    svg.setAttribute("width", "17");
    svg.setAttribute("height", "17");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    if (spec.fill) {
      svg.setAttribute("fill", "currentColor");
    } else {
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "1.7");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
    }
    for (const [tag, attrs] of spec.elements) {
      const node = ownerDocument.createElementNS(SVG_NS, tag);
      for (const [key, value] of Object.entries(attrs)) {
        node.setAttribute(key, value);
      }
      svg.append(node);
    }
    return svg;
  }

  const fallback = ownerDocument.createElement("span");
  fallback.textContent = typeof icon === "string" && icon.trim() ? icon : "•";
  return fallback;
}
