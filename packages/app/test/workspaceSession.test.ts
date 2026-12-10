import { describe, expect, it } from "vitest";
import type { WindowPaneState } from "../src/paneLayout";
import {
  captureWorkspaceSession,
  listSessionPaths,
  readStoredWorkspaceSession,
  rebuildPaneStateFromSession,
  storeWorkspaceSession,
  WORKSPACE_SESSION_KEY,
} from "../src/workspaceSession";

describe("workspace session restore", () => {
  it("captures only disk-backed tabs and preserves split layout ratios", () => {
    const state: WindowPaneState = {
      root: {
        kind: "split",
        id: "split-1",
        direction: "columns",
        ratio: 0.4,
        first: { kind: "pane", id: "pane-1" },
        second: { kind: "pane", id: "pane-2" },
      },
      panes: {
        "pane-1": {
          id: "pane-1",
          tabs: [{ id: "t1", untitled: 0 }, { id: "t2", untitled: 1 }, { id: "t3", untitled: 0 }],
          activeTabId: "t3",
        },
        "pane-2": {
          id: "pane-2",
          tabs: [{ id: "t4", untitled: 0 }],
          activeTabId: "t4",
        },
      },
      activePaneId: "pane-2",
      zoomedPaneId: null,
    };

    const paths = new Map<string, string | null>([
      ["t1", "/docs/readme.md"],
      ["t2", null],
      ["t3", "/docs/guide.md"],
      ["t4", "/docs/notes.md"],
    ]);

    const session = captureWorkspaceSession(state, (id) => paths.get(id) ?? null);
    expect(session).not.toBeNull();
    expect(session!.activePaneId).toBe("pane-2");
    expect(session!.panes["pane-1"]).toEqual({ paths: ["/docs/readme.md", "/docs/guide.md"], activeIndex: 1 });
    expect(session!.panes["pane-2"]).toEqual({ paths: ["/docs/notes.md"], activeIndex: 0 });
    expect(listSessionPaths(session!)).toEqual(["/docs/readme.md", "/docs/guide.md", "/docs/notes.md"]);

    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };
    storeWorkspaceSession(session, storage);
    expect(store.has(WORKSPACE_SESSION_KEY)).toBe(true);
    expect(readStoredWorkspaceSession(storage)).toEqual(session);
  });

  it("prunes missing files on rebuild and collapses emptied split branches", () => {
    const session = {
      version: 1 as const,
      root: {
        kind: "split" as const,
        id: "split-1",
        direction: "columns" as const,
        ratio: 0.5,
        first: { kind: "pane" as const, id: "pane-1" },
        second: { kind: "pane" as const, id: "pane-2" },
      },
      panes: {
        "pane-1": { paths: ["/docs/a.md", "/docs/deleted.md"], activeIndex: 1 },
        "pane-2": { paths: ["/docs/also-deleted.md"], activeIndex: 0 },
      },
      activePaneId: "pane-2",
    };

    let seq = 0;
    const loaded = new Map<string, string>([["/docs/a.md", "# A\n"]]);
    const rebuilt = rebuildPaneStateFromSession(session, loaded, () => `tab-${++seq}`);
    expect(rebuilt).not.toBeNull();
    expect(rebuilt!.state.root).toEqual({ kind: "pane", id: "pane-1" });
    expect(rebuilt!.state.activePaneId).toBe("pane-1");
    expect(rebuilt!.state.panes["pane-1"].tabs).toHaveLength(1);
    expect(rebuilt!.tabFiles.get("tab-1")).toEqual({ path: "/docs/a.md", content: "# A\n" });
  });
});
