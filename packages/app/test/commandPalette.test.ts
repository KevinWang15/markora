import { describe, expect, it } from "vitest";
import { filterPaletteCommands, type PaletteCommand } from "../src/commandPalette";

const noop = () => {};
const COMMANDS: readonly PaletteCommand[] = [
  { id: "focus", category: "View", title: "Enter Focus mode", run: noop },
  { id: "docx", category: "Export", title: "Export as Word (.docx)…", keywords: "pandoc microsoft", run: noop },
  { id: "sepia", category: "Theme", title: "Switch theme to Sepia", keywords: "appearance", run: noop },
  { id: "disabled", category: "View", title: "Hidden action", enabled: false, run: noop },
];

describe("quick actions command palette", () => {
  it("excludes disabled actions and ranks title, keyword, and fuzzy matches", () => {
    expect(filterPaletteCommands(COMMANDS, "").map((c) => c.id)).toEqual(["focus", "docx", "sepia"]);
    expect(filterPaletteCommands(COMMANDS, "sepia")[0].id).toBe("sepia");
    expect(filterPaletteCommands(COMMANDS, "pandoc")[0].id).toBe("docx");
    expect(filterPaletteCommands(COMMANDS, "fcs")[0].id).toBe("focus");
    expect(filterPaletteCommands(COMMANDS, "zzzz")).toEqual([]);
  });
});
