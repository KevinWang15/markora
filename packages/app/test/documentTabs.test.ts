import { describe, expect, it } from "vitest";
import { DocumentController } from "../src/DocumentController";

describe("DocumentController tab stashing", () => {
  it("parks and restores documents with their own content, baseline, identity and history", () => {
    const controller = new DocumentController("");
    controller.replace("/notes/a.md", "alpha");
    controller.history.record({ source: "alpha!", mode: "source" }, null, 1);
    controller.edit("alpha!");
    const aId = controller.snapshot.id;
    const stashA = controller.stash();
    expect(controller.dirty).toBe(true);

    controller.replace("/notes/b.md", "bravo");
    const bId = controller.snapshot.id;
    expect(bId).not.toBe(aId);
    expect(controller.history.canUndo).toBe(false);
    expect(controller.dirty).toBe(false);

    const stashB = controller.stash();
    controller.restore(stashA);
    expect(controller.path).toBe("/notes/a.md");
    expect(controller.markdown).toBe("alpha!");
    expect(controller.dirty).toBe(true);
    expect(controller.snapshot.id).toBe(aId);
    expect(controller.history.canUndo).toBe(true);
    expect(controller.history.undo()?.source).toBe("alpha");

    controller.restore(stashB);
    expect(controller.markdown).toBe("bravo");
    expect(controller.history.canUndo).toBe(false);

    // A newly opened document never reuses an identity from a parked tab.
    controller.replace("/notes/c.md", "charlie");
    expect([aId, bId]).not.toContain(controller.snapshot.id);
  });

  it("opens a recovered dirty document and relocates a renamed file without losing edits", () => {
    const controller = new DocumentController("");
    controller.replace("/notes/a.md", "edited", "saved");
    expect(controller.dirty).toBe(true);
    const id = controller.snapshot.id;
    controller.relocate("/notes/renamed.md");
    expect(controller.path).toBe("/notes/renamed.md");
    expect(controller.markdown).toBe("edited");
    expect(controller.snapshot.savedMarkdown).toBe("saved");
    expect(controller.snapshot.id).toBe(id);
  });

  it("drops a save that completes after its tab was parked", async () => {
    const controller = new DocumentController("");
    controller.replace("/notes/a.md", "alpha");
    controller.edit("alpha 2");
    let release!: () => void;
    const saving = controller.save({
      flush: () => undefined,
      write: () => new Promise(resolve => { release = () => resolve({ path: "/notes/a.md" }); }),
    });
    const stashA = controller.stash();
    controller.replace("/notes/b.md", "bravo");
    release();
    expect(await saving).toBe(false);
    expect(controller.markdown).toBe("bravo");
    controller.restore(stashA);
    expect(controller.dirty).toBe(true);
  });
});
