import {
  createDefaultSlashCommands,
  detectSlashQuery,
  filterSlashCommands,
  type SlashCommandItem,
} from "markora/slash";

export { detectSlashQuery, filterSlashCommands, type SlashCommandItem };

export type AppSlashCommandActions = Readonly<{
  createTable: () => void;
  insertLink?: () => void;
  insertImage: () => void | Promise<void>;
  insertMath: () => void;
  insertDiagram: (kind: "mermaid" | "plantuml") => void;
  insertFrontmatter: () => void;
}>;

/**
 * Desktop-app extensions layered onto Markora's built-in slash commands:
 * wires native image/table dialogs and adds Math, Mermaid, PlantUML, and YAML
 * front matter entries.
 */
export function createAppSlashExtraItems(
  actions: AppSlashCommandActions,
): readonly SlashCommandItem[] {
  return Object.freeze<readonly SlashCommandItem[]>([
    ...(actions.insertLink
      ? [{
          id: "link",
          label: "Link",
          group: "",
          order: 60,
          keywords: "url href hyperlink anchor",
          icon: "link" as const,
          tone: "blue" as const,
          run: () => { actions.insertLink?.(); },
        }]
      : []),
    {
      id: "table",
      label: "Table",
      group: "Common",
      order: 50,
      keywords: "grid columns rows spreadsheet",
      icon: "table",
      tone: "teal",
      run: () => { actions.createTable(); },
    },
    {
      id: "image",
      label: "Image",
      group: "Common",
      order: 60,
      keywords: "picture photo img graphic",
      icon: "image",
      tone: "purple",
      run: () => { void actions.insertImage(); },
    },
    {
      id: "math",
      label: "Math equation",
      group: "Media & Blocks",
      order: 10,
      keywords: "formula latex katex equation sigma",
      icon: "math",
      tone: "purple",
      run: () => { actions.insertMath(); },
    },
    {
      id: "mermaid",
      label: "Mermaid diagram",
      group: "Media & Blocks",
      order: 20,
      keywords: "chart flowchart diagram graph sequence",
      icon: "diagram",
      tone: "teal",
      run: () => { actions.insertDiagram("mermaid"); },
    },
    {
      id: "plantuml",
      label: "PlantUML diagram",
      group: "Media & Blocks",
      order: 30,
      keywords: "uml diagram sequence architecture",
      icon: "workflow",
      tone: "indigo",
      run: () => { actions.insertDiagram("plantuml"); },
    },
    {
      id: "frontmatter",
      label: "Document properties",
      group: "Media & Blocks",
      order: 40,
      keywords: "yaml frontmatter metadata tags",
      icon: "frontmatter",
      tone: "neutral",
      run: () => { actions.insertFrontmatter(); },
    },
  ]);
}

/** Snapshot of all default + desktop slash commands (useful for tests/filtering). */
export function getAllAppSlashCommands(
  actions: AppSlashCommandActions = {
    createTable: () => {},
    insertImage: () => {},
    insertMath: () => {},
    insertDiagram: () => {},
    insertFrontmatter: () => {},
  },
): readonly SlashCommandItem[] {
  const byId = new Map<string, SlashCommandItem>();
  for (const item of createDefaultSlashCommands()) {
    byId.set(item.id, item);
  }
  for (const item of createAppSlashExtraItems(actions)) {
    byId.set(item.id, item);
  }
  return Object.freeze([...byId.values()]);
}
