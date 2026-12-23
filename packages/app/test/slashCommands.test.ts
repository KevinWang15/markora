import { describe, expect, it } from "vitest";
import { detectSlashQuery, filterSlashCommands, getAllAppSlashCommands } from "../src/slashCommands";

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
    const items = getAllAppSlashCommands();
    expect(filterSlashCommands("tab", items)[0]?.id).toBe("table");
    expect(filterSlashCommands("todo", items)[0]?.id).toBe("task-list");
    expect(filterSlashCommands("mer", items)[0]?.id).toBe("mermaid");
    expect(filterSlashCommands("tip", items)[0]?.id).toBe("callout-tip");
    expect(filterSlashCommands("h2", items)[0]?.id).toBe("heading-2");
    expect(filterSlashCommands("nonexistent", items)).toEqual([]);
  });
});
