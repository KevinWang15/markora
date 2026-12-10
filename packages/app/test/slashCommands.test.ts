import { describe, expect, it } from "vitest";
import { detectSlashQuery, filterSlashCommands } from "../src/slashCommands";

describe("inline slash commands", () => {
  it("triggers only when / starts a paragraph and rejects mid-line text or URLs", () => {
    expect(detectSlashQuery("/")).toEqual({ query: "", triggerLength: 1 });
    expect(detectSlashQuery("/tab")).toEqual({ query: "tab", triggerLength: 4 });
    expect(detectSlashQuery("/h2")).toEqual({ query: "h2", triggerLength: 3 });
    expect(detectSlashQuery("hello /tab")).toBeNull();
    expect(detectSlashQuery("https://example.com")).toBeNull();
    expect(detectSlashQuery("/two words")).toBeNull();
    expect(detectSlashQuery("//comment")).toBeNull();
  });

  it("filters and ranks block commands by friendly title and keywords", () => {
    expect(filterSlashCommands("tab")[0].id).toBe("table");
    expect(filterSlashCommands("todo")[0].id).toBe("taskList");
    expect(filterSlashCommands("mer")[0].id).toBe("mermaid");
    expect(filterSlashCommands("tip")[0].id).toBe("alertTip");
    expect(filterSlashCommands("h2")[0].id).toBe("heading2");
    expect(filterSlashCommands("nonexistent")).toEqual([]);
  });
});
