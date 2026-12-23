import { afterEach, describe, expect, it } from "vitest";
import {
  createEditor,
  defineMarkdownEditorExtension,
  type MarkdownEditor,
} from "../src";
import {
  Awareness,
  COLLAB_CURSOR_PALETTE,
  Y,
  createBroadcastChannelSync,
  createCollabExtension,
  pickCollabColor,
  pickCollabContrastColor,
  seedYDocFromMarkdown,
  yFragmentToMarkdown,
  type BroadcastChannelSyncHandle,
  type CollabPeer,
} from "../src/collab";
import {
  TextSelection,
  codeBlockRemoteCursorsPluginKey,
  type MarkdownEditorCodec,
} from "../src/extension-api";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = (() => [] as unknown as DOMRectList);
}

if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = (() => new DOMRect()) as () => DOMRect;
}

const editors: MarkdownEditor[] = [];
const cleanups: Array<() => void> = [];

function createHost() {
  const host = document.createElement("div");
  document.body.append(host);
  return host;
}

function trackEditor(editor: MarkdownEditor) {
  editors.push(editor);
  return editor;
}

function trackCleanup(fn: () => void) {
  cleanups.push(fn);
}

async function flushSync(ms = 25) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function makeRoom(name: string) {
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const awarenessA = new Awareness(docA);
  const awarenessB = new Awareness(docB);
  const syncA = createBroadcastChannelSync(docA, awarenessA, name);
  const syncB = createBroadcastChannelSync(docB, awarenessB, name);
  trackCleanup(() => {
    syncA.destroy();
    syncB.destroy();
    awarenessA.destroy();
    awarenessB.destroy();
    docA.destroy();
    docB.destroy();
  });
  return { docA, docB, awarenessA, awarenessB, syncA, syncB };
}

afterEach(async () => {
  while (editors.length > 0) {
    editors.pop()?.destroy();
  }
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  document.body.replaceChildren();
  await flushSync(5);
});

describe("markora/collab CRDT collaborative editing", () => {
  it("synchronizes edits bidirectionally across two independent editors", async () => {
    const { docA, docB, awarenessA, awarenessB } = makeRoom("test-sync-basic");

    const collabA = createCollabExtension({
      doc: docA,
      awareness: awarenessA,
      user: { name: "Alice", color: "#2563eb" },
      initialMarkdown: "# Shared Title\n\nHello world.",
    });
    const collabB = createCollabExtension({
      doc: docB,
      awareness: awarenessB,
      user: { name: "Bob", color: "#db2777" },
    });

    const editorA = trackEditor(createEditor({
      element: createHost(),
      extensions: [collabA],
    }));
    const editorB = trackEditor(createEditor({
      element: createHost(),
      extensions: [collabB],
    }));
    await flushSync();

    expect(editorA.getMarkdown()).toBe("# Shared Title\n\nHello world.");
    expect(editorB.getMarkdown()).toBe("# Shared Title\n\nHello world.");

    // Alice appends text at the end of the paragraph.
    const endA = editorA.view.state.doc.content.size - 1;
    editorA.view.dispatch(editorA.view.state.tr.insertText(" From Alice.", endA));
    await flushSync();
    expect(editorB.getMarkdown()).toBe("# Shared Title\n\nHello world. From Alice.");

    // Bob prepends text at the start of the heading.
    editorB.view.dispatch(editorB.view.state.tr.insertText("Live: ", 1));
    await flushSync();
    expect(editorA.getMarkdown()).toBe("# Live: Shared Title\n\nHello world. From Alice.");
    expect(editorB.getMarkdown()).toBe(editorA.getMarkdown());
  });

  it("merges concurrent offline CRDT edits cleanly upon reconnect", async () => {
    const channel = "test-offline-merge";
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const awarenessA = new Awareness(docA);
    const awarenessB = new Awareness(docB);
    let syncA: BroadcastChannelSyncHandle | null = createBroadcastChannelSync(docA, awarenessA, channel);
    let syncB: BroadcastChannelSyncHandle | null = createBroadcastChannelSync(docB, awarenessB, channel);
    trackCleanup(() => {
      syncA?.destroy();
      syncB?.destroy();
      awarenessA.destroy();
      awarenessB.destroy();
      docA.destroy();
      docB.destroy();
    });

    const editorA = trackEditor(createEditor({
      element: createHost(),
      extensions: [createCollabExtension({
        doc: docA,
        awareness: awarenessA,
        user: { name: "Alice", color: "#2563eb" },
        initialMarkdown: "First paragraph.\n\nSecond paragraph.",
      })],
    }));
    const editorB = trackEditor(createEditor({
      element: createHost(),
      extensions: [createCollabExtension({
        doc: docB,
        awareness: awarenessB,
        user: { name: "Bob", color: "#db2777" },
      })],
    }));
    await flushSync();

    // Take Bob offline.
    syncB.destroy();
    syncB = null;
    await flushSync();

    // Concurrent edits to separate paragraphs while disconnected.
    editorA.view.dispatch(editorA.view.state.tr.insertText(" (A)", 17));
    const endB = editorB.view.state.doc.content.size - 1;
    editorB.view.dispatch(editorB.view.state.tr.insertText(" (B)", endB));
    await flushSync();

    expect(editorA.getMarkdown()).toContain("(A)");
    expect(editorA.getMarkdown()).not.toContain("(B)");
    expect(editorB.getMarkdown()).toContain("(B)");
    expect(editorB.getMarkdown()).not.toContain("(A)");

    // Reconnect Bob — both peers converge to identical CRDT state.
    syncB = createBroadcastChannelSync(docB, awarenessB, channel);
    await flushSync();
    expect(editorA.getMarkdown()).toBe("First paragraph. (A)\n\nSecond paragraph. (B)");
    expect(editorB.getMarkdown()).toBe(editorA.getMarkdown());
  });

  it("isolates per-user undo/redo so Alice undoing does not revert Bob's edits", async () => {
    const { docA, docB, awarenessA, awarenessB } = makeRoom("test-per-user-undo");

    const collabA = createCollabExtension({
      doc: docA,
      awareness: awarenessA,
      user: { name: "Alice", color: "#2563eb" },
      undo: { captureTimeout: 0 },
      initialMarkdown: "Base line.",
    });
    const collabB = createCollabExtension({
      doc: docB,
      awareness: awarenessB,
      user: { name: "Bob", color: "#db2777" },
      undo: { captureTimeout: 0 },
    });

    const editorA = trackEditor(createEditor({
      element: createHost(),
      extensions: [collabA],
    }));
    const editorB = trackEditor(createEditor({
      element: createHost(),
      extensions: [collabB],
    }));
    await flushSync();

    // Alice inserts a prefix, then Bob appends a suffix.
    editorA.view.dispatch(editorA.view.state.tr.insertText("Alice: ", 1));
    editorA.extensions.get(collabA).commands.stopCapturing();
    await flushSync();

    const endB = editorB.view.state.doc.content.size - 1;
    editorB.view.dispatch(editorB.view.state.tr.insertText(" (Bob)", endB));
    editorB.extensions.get(collabB).commands.stopCapturing();
    await flushSync();

    expect(editorA.getMarkdown()).toBe("Alice: Base line. (Bob)");
    expect(editorB.getMarkdown()).toBe("Alice: Base line. (Bob)");

    // Alice runs undo -> ONLY Alice's edit is undone; Bob's edit stays intact!
    expect(editorA.state.can.undo()).toBe(true);
    expect(editorA.commands.undo()).toBe(true);
    await flushSync();
    expect(editorA.getMarkdown()).toBe("Base line. (Bob)");
    expect(editorB.getMarkdown()).toBe("Base line. (Bob)");

    // Alice runs redo -> Alice's edit returns cleanly alongside Bob's edit!
    expect(editorA.state.can.redo()).toBe(true);
    expect(editorA.commands.redo()).toBe(true);
    await flushSync();
    expect(editorA.getMarkdown()).toBe("Alice: Base line. (Bob)");
    expect(editorB.getMarkdown()).toBe("Alice: Base line. (Bob)");
  });

  it("allows read-only viewers to converge with live remote edits while blocking local edits", async () => {
    const { docA, docB, awarenessA, awarenessB } = makeRoom("test-readonly-viewer");
    const origins: string[] = [];

    const editorA = trackEditor(createEditor({
      element: createHost(),
      extensions: [createCollabExtension({
        doc: docA,
        awareness: awarenessA,
        user: { name: "Author", color: "#2563eb" },
        initialMarkdown: "Draft 1",
      })],
    }));

    const viewerB = trackEditor(createEditor({
      element: createHost(),
      editable: false,
      onChange(_md, ctx) {
        origins.push(ctx.origin);
      },
      extensions: [createCollabExtension({
        doc: docB,
        awareness: awarenessB,
        user: { name: "Viewer", color: "#16a34a" },
      })],
    }));
    await flushSync();

    expect(viewerB.getMarkdown()).toBe("Draft 1");

    // Local edits in read-only viewer remain blocked.
    viewerB.view.dispatch(viewerB.view.state.tr.insertText("HACK", 1));
    await flushSync();
    expect(viewerB.getMarkdown()).toBe("Draft 1");

    // Remote edits from Author DO flow into the read-only viewer!
    const endA = editorA.view.state.doc.content.size - 1;
    editorA.view.dispatch(editorA.view.state.tr.insertText(" -> Draft 2", endA));
    await flushSync();
    viewerB.flushChange();
    expect(viewerB.getMarkdown()).toBe("Draft 1 -> Draft 2");
    expect(origins).toContain("extension:markora-collab");
  });

  it("tracks peer presence and maps remote cursors inside fenced code blocks", async () => {
    const { docA, docB, awarenessA, awarenessB } = makeRoom("test-presence-code-cursors");
    const peerUpdates: Array<readonly CollabPeer[]> = [];

    const collabA = createCollabExtension({
      doc: docA,
      awareness: awarenessA,
      user: { name: "Alice", color: "#2563eb" },
      initialMarkdown: "```js\nconst answer = 42;\n```",
      onPeersChange: (peers) => peerUpdates.push(peers),
    });
    const collabB = createCollabExtension({
      doc: docB,
      awareness: awarenessB,
      user: { name: "Bob", color: "#db2777" },
    });

    const editorA = trackEditor(createEditor({
      element: createHost(),
      extensions: [collabA],
    }));
    const editorB = trackEditor(createEditor({
      element: createHost(),
      extensions: [collabB],
    }));
    await flushSync();

    expect(editorA.extensions.get(collabA).state.getPeers().map((p) => p.user.name)).toEqual(["Bob"]);

    // Bob focuses his editor and places his selection inside the code block (`answer`).
    editorB.focus();
    editorB.view.dispatch(
      editorB.view.state.tr.setSelection(TextSelection.create(editorB.view.state.doc, 7, 13)),
    );
    await flushSync();

    const remoteCursorsOnA = codeBlockRemoteCursorsPluginKey.getState(editorA.view.state) ?? [];
    expect(remoteCursorsOnA).toHaveLength(1);
    expect(remoteCursorsOnA[0]).toMatchObject({
      clientId: docB.clientID,
      name: "Bob",
      color: "#db2777",
      anchor: 7,
      head: 13,
    });

    // Updating Bob's user profile propagates through awareness.
    editorB.extensions.get(collabB).commands.setUser({ name: "Robert", color: "#9333ea" });
    await flushSync();
    expect(editorA.extensions.get(collabA).state.getPeers()[0]?.user).toMatchObject({
      name: "Robert",
      color: "#9333ea",
    });
    expect(peerUpdates.length).toBeGreaterThan(0);
  });

  it("preserves Yjs sync binding across resetMarkdown and works with virtualization", async () => {
    const { docA, docB, awarenessA, awarenessB } = makeRoom("test-virtual-reset");
    const longDoc = Array.from({ length: 130 }, (_, i) => `Paragraph number ${i + 1}.`).join("\n\n");

    const editorA = trackEditor(createEditor({
      element: createHost(),
      virtualization: true,
      extensions: [createCollabExtension({
        doc: docA,
        awareness: awarenessA,
        user: { name: "Alice", color: "#2563eb" },
        initialMarkdown: longDoc,
      })],
    }));
    const editorB = trackEditor(createEditor({
      element: createHost(),
      virtualization: true,
      extensions: [createCollabExtension({
        doc: docB,
        awareness: awarenessB,
        user: { name: "Bob", color: "#db2777" },
      })],
    }));
    await flushSync();

    expect(editorA.view.state.doc.childCount).toBe(130);
    expect(editorB.view.state.doc.childCount).toBe(130);

    // Remote edit near top converges cleanly in virtualized peer B.
    editorA.view.dispatch(editorA.view.state.tr.insertText("Intro: ", 1));
    await flushSync();
    expect(editorB.view.state.doc.firstChild?.textContent).toBe("Intro: Paragraph number 1.");

    // resetMarkdown updates through a transaction instead of breaking Yjs binding.
    editorA.commands.resetMarkdown("# Replaced\n\nFresh content.");
    await flushSync();
    expect(editorB.getMarkdown()).toBe("# Replaced\n\nFresh content.");

    // Subsequent edits still sync after resetMarkdown!
    const endB = editorB.view.state.doc.content.size - 1;
    editorB.view.dispatch(editorB.view.state.tr.insertText(" Still live!", endB));
    await flushSync();
    expect(editorA.getMarkdown()).toBe("# Replaced\n\nFresh content. Still live!");
  });

  it("seeds Y.Doc idempotently and serializes Y.XmlFragment directly to Markdown", () => {
    let capturedCodec: MarkdownEditorCodec | null = null;
    const captureCodecExt = defineMarkdownEditorExtension({
      name: "test-capture-codec",
      version: "1.0.0",
      compatibility: { extensionApi: "^1.0.0", markora: "^0.1.0" },
      createStorage: ({ codec }) => {
        capturedCodec = codec;
        return {};
      },
      createRuntime: () => ({}),
    });

    const doc = new Y.Doc();
    trackCleanup(() => doc.destroy());
    const collab = createCollabExtension({ doc });
    const editor = trackEditor(createEditor({
      element: createHost(),
      extensions: [collab, captureCodecExt],
    }));

    const handle = editor.extensions.get(collab);
    expect(handle.commands.seedFromMarkdown("> [!NOTE]\n> Seeded once.")).toBe(true);
    // Second non-forced seed is a safe no-op!
    expect(handle.commands.seedFromMarkdown("# Overwrite?")).toBe(false);
    expect(editor.getMarkdown()).toBe("> [!NOTE]\n> Seeded once.");

    // Force seed replaces shared content.
    expect(handle.commands.seedFromMarkdown("# Forced", { force: true })).toBe(true);
    expect(editor.getMarkdown()).toBe("# Forced");

    // Standalone seedYDocFromMarkdown + yFragmentToMarkdown round-trip cleanly.
    const doc2 = new Y.Doc();
    trackCleanup(() => doc2.destroy());
    expect(seedYDocFromMarkdown(capturedCodec!, doc2, "> [!TIP]\n> Standalone seed.")).toBe(true);
    expect(seedYDocFromMarkdown(capturedCodec!, doc2, "# Ignored")).toBe(false);
    expect(yFragmentToMarkdown(capturedCodec!, doc2)).toBe("> [!TIP]\n> Standalone seed.");
  });

  it("assigns deterministic distinct colors per user and picks high-contrast white/black label text", async () => {
    expect(COLLAB_CURSOR_PALETTE.length).toBeGreaterThanOrEqual(8);
    expect(pickCollabColor("alice")).toBe(pickCollabColor("alice"));
    expect(pickCollabColor("alice")).not.toBe(pickCollabColor("bob"));

    // Dark/saturated colors get white text; bright colors get black text.
    expect(pickCollabContrastColor("#2563eb")).toBe("#ffffff");
    expect(pickCollabContrastColor("#db2777")).toBe("#ffffff");
    expect(pickCollabContrastColor("#7c3aed")).toBe("#ffffff");
    expect(pickCollabContrastColor("#facc15")).toBe("#000000");
    expect(pickCollabContrastColor("#38bdf8")).toBe("#000000");
    expect(pickCollabContrastColor("rgb(250, 204, 21)")).toBe("#000000");
    expect(pickCollabContrastColor("hsl(221, 83%, 53%)")).toBe("#ffffff");

    // Omitting `user.color` assigns distinct colors automatically per peer.
    const { docA, docB, awarenessA, awarenessB } = makeRoom("test-auto-colors");
    const collabA = createCollabExtension({
      doc: docA,
      awareness: awarenessA,
      user: { name: "Alice" },
      initialMarkdown: "Hello collaborative world.",
    });
    const collabB = createCollabExtension({
      doc: docB,
      awareness: awarenessB,
      user: { name: "Bob" },
    });

    const editorA = trackEditor(createEditor({ element: createHost(), extensions: [collabA] }));
    const editorB = trackEditor(createEditor({ element: createHost(), extensions: [collabB] }));
    await flushSync();

    const userA = editorA.extensions.get(collabA).state.getUser();
    const userB = editorB.extensions.get(collabB).state.getUser();
    expect(userA?.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(userB?.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(userA?.color).not.toBe(userB?.color);
  });

  it("shows remote cursor name pill when active, auto-fades after idle delay, and re-shows on movement", async () => {
    const { docA, docB, awarenessA, awarenessB } = makeRoom("test-label-autofade");

    const editorA = trackEditor(createEditor({
      element: createHost(),
      extensions: [createCollabExtension({
        doc: docA,
        awareness: awarenessA,
        user: { name: "Alice", color: "#2563eb" },
        cursors: { labelBehavior: "auto", labelFadeDelayMs: 80 },
        initialMarkdown: "Hello collaborative cursor world.",
      })],
    }));
    const editorB = trackEditor(createEditor({
      element: createHost(),
      extensions: [createCollabExtension({
        doc: docB,
        awareness: awarenessB,
        user: { name: "Charlie", color: "#facc15" },
      })],
    }));
    await flushSync();

    // Bob/Charlie focuses and puts cursor in editor -> name pill is visible with black text on yellow.
    editorB.focus();
    editorB.view.dispatch(
      editorB.view.state.tr.setSelection(TextSelection.create(editorB.view.state.doc, 6)),
    );
    await flushSync(20);

    const cursorEl = editorA.view.dom.querySelector<HTMLElement>(".mdw-collab-cursor");
    expect(cursorEl).not.toBeNull();
    expect(cursorEl?.dataset.collabLabelVisible).toBe("true");
    const labelEl = cursorEl?.querySelector<HTMLElement>(".mdw-collab-cursor-label");
    expect(labelEl?.textContent).toBe("Charlie");
    expect(labelEl?.style.color).toBe("rgb(0, 0, 0)");
    expect(cursorEl?.querySelector(".mdw-collab-cursor-cap")).not.toBeNull();

    // After idle fade delay, the label transitions to hidden while caret remains mounted.
    await flushSync(120);
    const fadedCursorEl = editorA.view.dom.querySelector<HTMLElement>(".mdw-collab-cursor");
    expect(fadedCursorEl?.dataset.collabLabelVisible).toBe("false");

    // Moving Charlie's cursor immediately pops the label back into view.
    editorB.view.dispatch(
      editorB.view.state.tr.setSelection(TextSelection.create(editorB.view.state.doc, 12)),
    );
    await flushSync(20);
    const activeAgain = editorA.view.dom.querySelector<HTMLElement>(".mdw-collab-cursor");
    expect(activeAgain?.dataset.collabLabelVisible).toBe("true");
  });

  it("sanitizes malicious remote CSS colors, supports custom cursorStateField, and blocks undo in read-only mode", async () => {
    const { docA, docB, awarenessA, awarenessB } = makeRoom("test-hardening");

    const collabA = createCollabExtension({
      doc: docA,
      awareness: awarenessA,
      cursorStateField: "customCursor",
      user: { name: "Alice", color: "#2563eb" },
      initialMarkdown: "Safe collaborative paragraph.",
    });
    const collabB = createCollabExtension({
      doc: docB,
      awareness: awarenessB,
      cursorStateField: "customCursor",
      user: { name: "Mallory", color: "#db2777" },
    });

    const editorA = trackEditor(createEditor({ element: createHost(), extensions: [collabA] }));
    const editorB = trackEditor(createEditor({ element: createHost(), extensions: [collabB] }));
    await flushSync();

    // Simulate untrusted remote peer injecting CSS into color/colorLight.
    awarenessB.setLocalStateField("user", {
      name: "Mallory",
      color: "red; position: fixed; background: url(https://evil.example/)",
      colorLight: "blue; z-index: 999999",
    });
    editorB.focus();
    editorB.view.dispatch(
      editorB.view.state.tr.setSelection(TextSelection.create(editorB.view.state.doc, 10, 4)),
    );
    await flushSync(20);

    // Custom cursorStateField renders in outer ProseMirror AND sanitizes injected CSS.
    const cursorEl = editorA.view.dom.querySelector<HTMLElement>(".mdw-collab-cursor");
    expect(cursorEl).not.toBeNull();
    expect(cursorEl?.style.getPropertyValue("--mdw-collab-color")).toMatch(/^#[0-9a-f]{6}$/i);
    const selEl = editorA.view.dom.querySelector<HTMLElement>(".ProseMirror-yjs-selection");
    expect(selEl?.getAttribute("style") ?? "").not.toContain("z-index");
    expect(selEl?.getAttribute("style") ?? "").not.toContain("url(");

    // Local edit by Alice, then switch Alice read-only -> undo must NOT mutate doc.
    editorA.view.dispatch(editorA.view.state.tr.insertText(" Edited", 1, 1));
    await flushSync(20);
    const beforeReadOnly = editorA.getMarkdown();
    editorA.updateOptions({ editable: false });
    expect(editorA.commands.undo()).toBe(false);
    expect(editorA.getMarkdown()).toBe(beforeReadOnly);
    expect(editorB.getMarkdown()).toBe(beforeReadOnly);
  });

  it("renders backward remote selections inside active CodeMirror code blocks without crashing", async () => {
    const { docA, docB, awarenessA, awarenessB } = makeRoom("test-cm-backward");

    const editorA = trackEditor(createEditor({
      element: createHost(),
      extensions: [createCollabExtension({
        doc: docA,
        awareness: awarenessA,
        user: { name: "Alice", color: "#2563eb" },
        initialMarkdown: "```ts\nconst greeting = 'hello world';\n```",
      })],
    }));
    const editorB = trackEditor(createEditor({
      element: createHost(),
      extensions: [createCollabExtension({
        doc: docB,
        awareness: awarenessB,
        user: { name: "Bob", color: "#db2777" },
      })],
    }));
    await flushSync();

    // Activate CodeMirror on editorA.
    editorA.view.dispatch(
      editorA.view.state.tr.setSelection(TextSelection.create(editorA.view.state.doc, 2)),
    );
    await flushSync(20);

    // Backward selection (anchor > head) on editorB inside the same code block.
    editorB.focus();
    editorB.view.dispatch(
      editorB.view.state.tr.setSelection(TextSelection.create(editorB.view.state.doc, 16, 4)),
    );
    await flushSync(20);

    expect(editorA.view.dom.querySelector(".mdw-collab-cm-cursor")).not.toBeNull();
    expect(editorA.view.dom.querySelector(".mdw-collab-cm-selection")).not.toBeNull();
  });
});
