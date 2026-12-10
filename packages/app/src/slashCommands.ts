export type SlashCommandId =
  | "heading1"
  | "heading2"
  | "heading3"
  | "taskList"
  | "bulletList"
  | "orderedList"
  | "blockquote"
  | "alertNote"
  | "alertTip"
  | "alertWarning"
  | "table"
  | "image"
  | "codeBlock"
  | "math"
  | "mermaid"
  | "plantuml"
  | "horizontalRule"
  | "frontmatter";

export type SlashCommandItem = Readonly<{
  id: SlashCommandId;
  title: string;
  description: string;
  keywords: string;
  group: "Headings & Lists" | "Callouts & Quotes" | "Media & Blocks";
}>;

export const SLASH_COMMANDS: readonly SlashCommandItem[] = Object.freeze([
  { id: "heading1", title: "Heading 1", description: "Large section title", keywords: "h1 title big header", group: "Headings & Lists" },
  { id: "heading2", title: "Heading 2", description: "Medium section heading", keywords: "h2 subtitle header", group: "Headings & Lists" },
  { id: "heading3", title: "Heading 3", description: "Small subsection heading", keywords: "h3 subheader", group: "Headings & Lists" },
  { id: "taskList", title: "Checklist", description: "Track tasks with checkboxes", keywords: "todo task check checkbox", group: "Headings & Lists" },
  { id: "bulletList", title: "Bullet List", description: "Simple unordered list", keywords: "ul bullets items", group: "Headings & Lists" },
  { id: "orderedList", title: "Numbered List", description: "Step-by-step ordered list", keywords: "ol numbers steps", group: "Headings & Lists" },
  { id: "blockquote", title: "Quote", description: "Highlight a quotation or excerpt", keywords: "blockquote citation", group: "Callouts & Quotes" },
  { id: "alertNote", title: "Note Callout", description: "Highlighted informational note", keywords: "callout alert info box", group: "Callouts & Quotes" },
  { id: "alertTip", title: "Tip Callout", description: "Helpful hint or shortcut box", keywords: "callout alert hint advice", group: "Callouts & Quotes" },
  { id: "alertWarning", title: "Warning Callout", description: "Draw attention to a caveat", keywords: "callout alert caution danger", group: "Callouts & Quotes" },
  { id: "table", title: "Table", description: "Organize information in rows & columns", keywords: "grid spreadsheet columns rows", group: "Media & Blocks" },
  { id: "image", title: "Image", description: "Insert a photo or illustration", keywords: "picture photo img graphic", group: "Media & Blocks" },
  { id: "codeBlock", title: "Code Block", description: "Preformatted snippet with highlighting", keywords: "snippet fenced pre", group: "Media & Blocks" },
  { id: "math", title: "Math Equation", description: "Formatted formula using TeX / KaTeX", keywords: "formula latex katex equation", group: "Media & Blocks" },
  { id: "mermaid", title: "Mermaid Diagram", description: "Flowchart, sequence, or mindmap diagram", keywords: "chart flowchart diagram graph", group: "Media & Blocks" },
  { id: "plantuml", title: "PlantUML Diagram", description: "Architecture or sequence diagram", keywords: "uml diagram sequence", group: "Media & Blocks" },
  { id: "horizontalRule", title: "Divider", description: "Clean visual section separator", keywords: "hr rule line separator", group: "Media & Blocks" },
  { id: "frontmatter", title: "Document Properties", description: "YAML metadata header (title, tags, date)", keywords: "yaml frontmatter metadata tags", group: "Media & Blocks" },
]);

/**
 * Detect an active slash command query at the start of a plain paragraph.
 * Returns the matched query text (without the leading `/`) and character length
 * to delete, or `null` if the caret is not in a valid slash-command position.
 */
export function detectSlashQuery(
  textBeforeCaret: string,
): Readonly<{ query: string; triggerLength: number }> | null {
  // Trigger only when `/` starts the paragraph (ignoring URLs or mid-sentence slashes).
  const match = textBeforeCaret.match(/^\/([^\s/]{0,24})$/u);
  if (!match) return null;
  return {
    query: match[1],
    triggerLength: match[0].length,
  };
}

/** Filter slash commands by title, keywords, or description. */
export function filterSlashCommands(
  query: string,
  commands: readonly SlashCommandItem[] = SLASH_COMMANDS,
): readonly SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;

  const scored: { item: SlashCommandItem; score: number }[] = [];
  for (const item of commands) {
    const title = item.title.toLowerCase();
    const keywords = item.keywords.toLowerCase();
    const desc = item.description.toLowerCase();
    let score = 0;
    if (title.startsWith(q)) score = 100;
    else if (keywords.split(/\s+/u).some((word) => word.startsWith(q))) score = 80;
    else if (title.includes(q)) score = 60;
    else if (keywords.includes(q)) score = 40;
    else if (desc.includes(q)) score = 20;
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}
