import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createIsolatedProfile, prepareFixtures } from "./fixtures.mjs";
import { launchMarkora, SceneRecorder } from "./recorder.mjs";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function startStaticCdnServer(dir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const cleanName = path.basename((req.url || "/").split("?")[0]);
        const buf = await readFile(path.join(dir, cleanName));
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
        res.end(buf);
      } catch {
        res.writeHead(404);
        res.end("Not found");
      }
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function makeWorkspaceSession(paths, activeIndex = 0) {
  return {
    version: 1,
    root: { kind: "pane", id: "pane-1" },
    panes: {
      "pane-1": { paths, activeIndex },
    },
    activePaneId: "pane-1",
  };
}

/** 1. Live WYSIWYG writing, inline Markdown shortcuts, Slash commands (/), and Source toggle. */
async function sceneWritingSlash(fixtures) {
  const profileDir = await createIsolatedProfile("writing-slash");
  const file = path.join(fixtures.workspaceDir, "field-notes.md");
  const session = await launchMarkora({
    profileDir,
    env: {
      PATH: `${fixtures.binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
    seedStorage: {
      "markora-app.theme": "light",
      "markora-app.workspace-folder": fixtures.workspaceDir,
      "markora-app.workspace-session": makeWorkspaceSession([file], 0),
      "markora-app.sidebar-open": "true",
      "markora-app.sidebar-width": "268",
      "markora-app.preferences": {
        fontFamily: "theme",
        pageWidth: "balanced",
        lineHeight: "comfortable",
        autoPair: false,
        spellcheck: false,
        typewriterMode: false,
        dimInactiveParagraphs: true,
        autoSave: false,
        imageMode: "path",
        imageUploaderCommand: "",
        checkUpdatesOnLaunch: false,
      },
    },
  });

  try {
    const { page } = session;
    const rec = new SceneRecorder("writing-slash", session);
    await rec.init();

    const editor = page.locator(".app-pane .ProseMirror").first();
    await editor.waitFor({ state: "visible" });
    await pause(300);

    rec.say("Typora-style live Markdown editing");
    await rec.click({ x: 470, y: 215 }, { ms: 260, moveMs: 260 });
    await editor.click();
    rec.hideCursor();

    await rec.type("# Field Notes", { perChar: 52 });
    await rec.key("Enter", { ms: 240 });
    await rec.type("Write naturally with ", { perChar: 36, captureEvery: 2 });
    await rec.key("Control+b", { ms: 90, pauseAfter: 30 });
    await rec.type("bold", { perChar: 50 });
    await rec.key("Control+b", { ms: 90, pauseAfter: 30 });
    await rec.type(", ", { perChar: 50 });
    await rec.key("Control+i", { ms: 90, pauseAfter: 30 });
    await rec.type("italic", { perChar: 50 });
    await rec.key("Control+i", { ms: 90, pauseAfter: 30 });
    await rec.type(", and ", { perChar: 45 });
    await rec.type("`inline code`", { perChar: 45, captureEvery: 2 });
    await rec.type(".", { perChar: 60 });
    await rec.hold(520);

    rec.say("Type / for the slash command palette");
    await rec.key("Enter", { ms: 180 });
    await rec.type("/", { perChar: 100 });
    await page.locator(".app-slash-menu").waitFor({ state: "visible", timeout: 5000 });
    await rec.hold(550);

    await rec.type("tip", { perChar: 85 });
    await rec.hold(420);
    await rec.key("Enter", { ms: 260 });
    await rec.type("Press Ctrl+/ at any time to switch between Rich and Source view.", {
      perChar: 34,
      captureEvery: 2,
    });
    await rec.hold(520);

    rec.say("Insert callouts, tables, math, or diagrams from /");
    await rec.key("ArrowDown", { ms: 140 });
    await rec.key("Enter", { ms: 180 });
    await rec.type("/table", { perChar: 75 });
    await page.locator(".app-slash-menu").waitFor({ state: "visible", timeout: 5000 });
    await rec.hold(380);
    await rec.key("Enter", { ms: 280 });
    const createTableBtn = page.getByRole("button", { name: "Create", exact: true });
    if (await createTableBtn.isVisible().catch(() => false)) {
      await rec.click(createTableBtn, { ms: 340, moveMs: 280 });
      const firstCell = page.locator(".app-pane .ProseMirror table th").first();
      if (await firstCell.isVisible().catch(() => false)) {
        await firstCell.click();
      }
      rec.hideCursor();
    }
    await rec.type("Feature", { perChar: 45 });
    await rec.key("Tab", { ms: 120 });
    await rec.type("Mode", { perChar: 45 });
    await rec.key("Tab", { ms: 120 });
    await rec.type("Status", { perChar: 45 });
    await rec.key("Tab", { ms: 120 });
    await rec.type("Live WYSIWYG", { perChar: 42, captureEvery: 2 });
    await rec.key("Tab", { ms: 120 });
    await rec.type("Desktop", { perChar: 45 });
    await rec.key("Tab", { ms: 120 });
    await rec.type("Ready", { perChar: 45 });
    await rec.hold(650);

    rec.say("Toggle syntax-highlighted Markdown source (Ctrl+/)");
    await rec.key("Control+/", { ms: 280, pauseAfter: 250 });
    await page.locator(".app-source-editor").waitFor({ state: "visible", timeout: 5000 });
    await rec.hold(1150);

    await rec.key("Control+/", { ms: 260, pauseAfter: 250 });
    await editor.waitFor({ state: "visible" });
    await rec.hold(750);

    await rec.save();
  } finally {
    await session.close();
  }
}

/** 2. Rich technical Markdown: inline KaTeX math editing, live Mermaid diagrams, CodeMirror & footnotes. */
async function sceneMathDiagrams(fixtures) {
  const profileDir = await createIsolatedProfile("math-diagrams");
  const file = path.join(fixtures.workspaceDir, "architecture.md");
  const session = await launchMarkora({
    profileDir,
    env: {
      PATH: `${fixtures.binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
    seedStorage: {
      "markora-app.theme": "light",
      "markora-app.workspace-folder": fixtures.workspaceDir,
      "markora-app.workspace-session": makeWorkspaceSession([file], 0),
      "markora-app.sidebar-open": "true",
      "markora-app.sidebar-width": "268",
    },
  });

  try {
    const { page } = session;
    const rec = new SceneRecorder("math-diagrams", session);
    await rec.init();

    // Wait for KaTeX math above the fold to render.
    await page.locator(".mdw-math math").first().waitFor({ state: "visible", timeout: 15_000 });
    await pause(350);

    rec.say("Local KaTeX math, Mermaid diagrams, YAML front matter & footnotes");
    await rec.hold(900);

    // Click display formula to reveal inline highlighted TeX editor, tweak, and press Esc to render.
    const blockMath = page.locator(".app-pane .mdw-math").first();
    rec.say("Click any equation to edit LaTeX inline");
    await rec.click(blockMath, { ms: 340, moveMs: 360 });
    const texInput = page.getByRole("textbox", { name: "LaTeX source", exact: true });
    await texInput.waitFor({ state: "visible", timeout: 5000 });
    await rec.hold(650);

    await texInput.fill("T_{\\text{frame}} = T_{\\text{tx}} + T_{\\text{layout}}(N_{\\text{visible}}) < 16\\,\\text{ms}");
    await rec.frame(520);
    await rec.key("Escape", { ms: 360, pauseAfter: 200 });
    await rec.hold(650);

    // Scroll smoothly to reveal the Mermaid flowchart (which lazily renders when entering viewport) + CodeMirror block + footnote.
    rec.say("Edit Mermaid diagrams locally with live SVG preview");
    await rec.scrollElement(".app-document-viewport", [160, 320, 460, 560], { stepMs: 110 });
    await page.locator('[data-mdw-diagram-kind="mermaid"] [data-mdw-diagram-preview] svg').waitFor({
      state: "visible",
      timeout: 20_000,
    });
    await pause(250);
    await rec.hold(750);

    // Click "Edit diagram source" to open the native Source child window, update a node label, and apply to see live SVG update!
    const diagram = page.locator('[data-mdw-diagram-kind="mermaid"]').first();
    const editBtn = diagram.getByRole("button", { name: "Edit diagram source", exact: true });
    if (await editBtn.isVisible().catch(() => false)) {
      const childPromise = session.app.waitForEvent("window", { timeout: 10_000 });
      await rec.click(editBtn, { ms: 340, moveMs: 320 });
      const sourcePage = await childPromise;
      const modalTextarea = sourcePage.getByRole("textbox", { name: "Preview source", exact: true });
      await modalTextarea.waitFor({ state: "visible", timeout: 10_000 });
      await rec.setChildOverlay(sourcePage, { title: "Edit Mermaid source", width: 560, height: 360 });
      await rec.hold(520);
      await modalTextarea.fill(
        "flowchart LR\n  MD[Markdown File] --> PM[ProseMirror State]\n  PM --> V[Block Virtualizer]\n  V --> DOM[60 FPS Viewport]\n  V --> CM[Lazy CodeMirror]",
      );
      await rec.frame(540);
      await rec.click(sourcePage.getByRole("button", { name: "Apply source", exact: true }), {
        page: sourcePage,
        ms: 420,
        moveMs: 300,
      });
      rec.clearChildOverlay();
      await pause(480);
      rec.hideCursor();
      await rec.hold(950);
    } else {
      await rec.hold(900);
    }

    await rec.save();
  } finally {
    await session.close();
  }
}

/** 3. Multi-tab & Multi-pane split workspace: reorder tabs, drag-to-split, resize divider, maximize, collapse sidebar. */
async function sceneTabsPanes(fixtures) {
  const profileDir = await createIsolatedProfile("tabs-panes");
  const readme = path.join(fixtures.workspaceDir, "README.md");
  const roadmap = path.join(fixtures.workspaceDir, "docs/roadmap.md");
  const arch = path.join(fixtures.workspaceDir, "architecture.md");
  const session = await launchMarkora({
    profileDir,
    env: {
      PATH: `${fixtures.binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
    seedStorage: {
      "markora-app.theme": "light",
      "markora-app.workspace-folder": fixtures.workspaceDir,
      "markora-app.workspace-session": makeWorkspaceSession([readme, roadmap, arch], 0),
      "markora-app.sidebar-open": "true",
      "markora-app.sidebar-width": "268",
    },
  });

  try {
    const { page } = session;
    const rec = new SceneRecorder("tabs-panes", session);
    await rec.init();

    const tabs = page.locator(".app-tab");
    await tabs.nth(2).waitFor({ state: "visible", timeout: 10_000 });
    await pause(350);

    rec.say("VS Code-style tabs — drag to reorder");
    await rec.hold(650);

    // Drag 3rd tab (architecture.md) inside the tab bar before 1st tab (README.md) to reorder.
    const firstBox = await tabs.nth(0).boundingBox();
    const thirdBox = await tabs.nth(2).boundingBox();
    await rec.drag(
      { x: thirdBox.x + thirdBox.width / 2, y: thirdBox.y + thirdBox.height / 2 },
      { x: firstBox.x + 28, y: firstBox.y + firstBox.height / 2 },
      { steps: 10, stepMs: 48, holdAfter: 400 },
    );
    await rec.hold(450);

    // Drag roadmap.md tab to right edge of pane body -> split into 2 side-by-side panes!
    rec.say("Drag any tab to an edge to split into side-by-side panes");
    const roadmapTab = page.locator(".app-tab", { hasText: "roadmap.md" }).first();
    const rBox = await roadmapTab.boundingBox();
    const bodyBox = await page.locator(".app-pane-body").first().boundingBox();
    await rec.drag(
      { x: rBox.x + rBox.width / 2, y: rBox.y + rBox.height / 2 },
      { x: bodyBox.x + bodyBox.width - 36, y: bodyBox.y + bodyBox.height * 0.48 },
      { steps: 14, stepMs: 52, holdBefore: 140, holdAfter: 520 },
    );
    await page.locator(".app-pane-divider").waitFor({ state: "visible", timeout: 5000 });
    await rec.hold(500);

    // Drag divider right, then double-click to reset 50/50.
    rec.say("Drag the divider to resize, double-click to reset 50/50");
    const divider = await page.locator(".app-pane-divider").first().boundingBox();
    await rec.drag(
      { x: divider.x + divider.width / 2, y: divider.y + divider.height * 0.45 },
      { x: divider.x + 115, y: divider.y + divider.height * 0.45 },
      { steps: 9, stepMs: 50, holdAfter: 350 },
    );
    const dividerAfter = await page.locator(".app-pane-divider").first().boundingBox();
    await rec.dblclick({ x: dividerAfter.x + dividerAfter.width / 2, y: dividerAfter.y + dividerAfter.height * 0.45 }, { ms: 460 });

    // Collapse left sidebar to showcase full-width side-by-side writing!
    rec.say("Collapse the sidebar for full-width split editing");
    const collapseBtn = page.getByRole("button", { name: "Collapse sidebar", exact: true });
    await rec.click(collapseBtn, { ms: 550, moveMs: 360 });
    await rec.hold(950);

    await rec.save();
  } finally {
    await session.close();
  }
}

/** 4. Workspace file tree, Quick Open (Ctrl+P), Quick Actions (Ctrl+Shift+P), and Find in Folder (Ctrl+Shift+H). */
async function sceneWorkspaceSearch(fixtures) {
  const profileDir = await createIsolatedProfile("workspace-search");
  const readme = path.join(fixtures.workspaceDir, "README.md");
  const session = await launchMarkora({
    profileDir,
    env: {
      PATH: `${fixtures.binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
    seedStorage: {
      "markora-app.theme": "light",
      "markora-app.workspace-folder": fixtures.workspaceDir,
      "markora-app.workspace-session": makeWorkspaceSession([readme], 0),
      "markora-app.sidebar-open": "true",
      "markora-app.sidebar-width": "268",
    },
  });

  try {
    const { page } = session;
    const rec = new SceneRecorder("workspace-search", session);
    await rec.init();

    await page.getByRole("tab", { name: /Files/ }).click();
    await page.locator(".app-tree-item").first().waitFor({ state: "visible", timeout: 10_000 });
    await pause(350);

    rec.say("Quick Open (Ctrl+P) jumps to any file in your workspace");
    await rec.hold(550);
    await rec.key("Control+p", { ms: 340, pauseAfter: 140 });
    await page.getByRole("dialog", { name: "Quick open" }).waitFor({ state: "visible", timeout: 5000 });
    await rec.type("design", { perChar: 85 });
    await rec.hold(500);
    await rec.key("Enter", { ms: 420, pauseAfter: 180 });
    await rec.hold(450);

    rec.say("Quick Actions (Ctrl+Shift+P) puts every command at your fingertips");
    await rec.key("Control+Shift+p", { ms: 360, pauseAfter: 140 });
    await page.getByRole("dialog", { name: "Quick actions" }).waitFor({ state: "visible", timeout: 5000 });
    await rec.type("theme", { perChar: 80 });
    await rec.hold(700);
    await rec.key("Escape", { ms: 260, pauseAfter: 100 });

    rec.say("Find in Folder (Ctrl+Shift+H) searches every Markdown file");
    await rec.key("Control+Shift+h", { ms: 340, pauseAfter: 140 });
    const searchInput = page.getByRole("textbox", { name: "Search in folder" });
    await searchInput.waitFor({ state: "visible", timeout: 5000 });
    await rec.type("virtualization", { perChar: 60, captureEvery: 2 });
    await page.locator(".app-search-line").first().waitFor({ state: "visible", timeout: 8000 });
    await rec.hold(650);

    // Click a match in roadmap.md to open it and highlight the occurrence!
    const roadmapHit = page.locator(".app-search-file", { hasText: "roadmap.md" }).locator(".app-search-line").first();
    const targetHit = (await roadmapHit.count()) > 0 ? roadmapHit : page.locator(".app-search-line").nth(1);
    await rec.click(targetHit, { ms: 480, moveMs: 360 });
    await rec.hold(950);

    await rec.save();
  } finally {
    await session.close();
  }
}

/** 5. Built-in themes, Custom CSS themes (Rose Pine), and Editor Zoom. */
async function sceneThemesCustomCss(fixtures) {
  const profileDir = await createIsolatedProfile("themes-custom-css");
  const essay = path.join(fixtures.workspaceDir, "notes/essay.md");
  const session = await launchMarkora({
    profileDir,
    env: {
      PATH: `${fixtures.binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
    seedStorage: {
      "markora-app.theme": "light",
      "markora-app.workspace-folder": fixtures.workspaceDir,
      "markora-app.workspace-session": makeWorkspaceSession([essay], 0),
      "markora-app.sidebar-open": "true",
      "markora-app.sidebar-width": "268",
    },
  });

  try {
    const { page } = session;
    const rec = new SceneRecorder("themes-custom-css", session);
    await rec.init();

    const themeSelect = page.getByRole("combobox", { name: "Theme", exact: true });
    await themeSelect.waitFor({ state: "visible", timeout: 10_000 });
    await pause(450);

    rec.say("Built-in themes + live-reloaded Custom CSS themes");
    await rec.hold(700);

    const pickTheme = async (value, label) => {
      await rec.goto(themeSelect, { ms: 260 });
      await rec.frame(70, { clickRipple: 0.3 });
      await themeSelect.selectOption(value);
      await pause(180);
      rec.say(label);
      await rec.hold(950);
    };

    await pickTheme("sepia", "Sepia — warm paper palette for long reading");
    await pickTheme("night", "Night — calm low-glare dark canvas");
    await pickTheme("user-rose-pine", "Custom CSS theme — Rose Pine loaded from themes/");

    // Live typography zoom with Ctrl+= and reset with Ctrl+Shift+0.
    rec.hideCursor();
    rec.say("Scale typography smoothly with Ctrl+= / Ctrl+-");
    await rec.key("Control+=", { ms: 340, pauseAfter: 120 });
    await rec.key("Control+=", { ms: 480, pauseAfter: 120 });
    await rec.key("Control+=", { ms: 720, pauseAfter: 120 });
    await rec.key("Control+Shift+0", { ms: 650, pauseAfter: 120 });

    await rec.save();
  } finally {
    await session.close();
  }
}

/** 6. Distraction-free Focus mode (active-paragraph dimming), Typewriter feel, and clean exit. */
async function sceneFocusTypewriter(fixtures) {
  const profileDir = await createIsolatedProfile("focus-typewriter");
  const essay = path.join(fixtures.workspaceDir, "notes/essay.md");
  const session = await launchMarkora({
    profileDir,
    env: {
      PATH: `${fixtures.binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
    seedStorage: {
      "markora-app.theme": "sepia",
      "markora-app.workspace-folder": fixtures.workspaceDir,
      "markora-app.workspace-session": makeWorkspaceSession([essay], 0),
      "markora-app.sidebar-open": "true",
      "markora-app.sidebar-width": "268",
      "markora-app.preferences": {
        fontFamily: "serif",
        pageWidth: "balanced",
        lineHeight: "relaxed",
        autoPair: true,
        spellcheck: false,
        typewriterMode: true,
        dimInactiveParagraphs: true,
        autoSave: false,
        imageMode: "path",
        imageUploaderCommand: "",
        checkUpdatesOnLaunch: false,
      },
    },
  });

  try {
    const { page } = session;
    const rec = new SceneRecorder("focus-typewriter", session);
    await rec.init();

    const paragraphs = page.locator(".app-pane .ProseMirror p");
    await paragraphs.first().waitFor({ state: "visible", timeout: 10_000 });
    await pause(350);

    rec.say("Click a paragraph and press Ctrl+Shift+F for Focus mode");
    await rec.click(paragraphs.nth(0), { ms: 360, moveMs: 320 });
    await rec.hold(550);

    await rec.key("Control+Shift+f", { ms: 420, pauseAfter: 240 });
    rec.say("Focus mode hides chrome and spotlights your active paragraph");
    await rec.hold(850);

    // Move spotlight to second paragraph and type a fresh thought.
    await rec.click(paragraphs.nth(1), { ms: 420, moveMs: 380 });
    await rec.hold(650);

    // Move spotlight to the last paragraph and append a sentence at the very end.
    const lastP = page.locator(".app-pane .ProseMirror p").last();
    await rec.click(lastP, { ms: 380, moveMs: 360 });
    rec.hideCursor();
    await rec.key("Control+End", { ms: 160 });
    rec.say("Typewriter mode keeps your active line comfortably centered");
    await rec.type(" Pure focus, zero distractions.", { perChar: 45, captureEvery: 2 });
    await rec.hold(900);

    // Exit Focus mode back to the full workspace cleanly.
    rec.say("Press Escape or Ctrl+Shift+F to return to the workspace");
    await rec.key("Control+Shift+f", { ms: 450, pauseAfter: 240 });
    await rec.hold(800);

    await rec.save();
  } finally {
    await session.close();
  }
}

/** 7. Non-base64 images & Custom CLI uploader (Preferences child window + live JSONL progress overlay). */
async function sceneImageUpload(fixtures) {
  const cdn = await startStaticCdnServer(fixtures.cdnDir);
  const profileDir = await createIsolatedProfile("image-upload");
  const releaseNotes = path.join(fixtures.workspaceDir, "notes/release-notes.md");

  const session = await launchMarkora({
    profileDir,
    env: { MARKORA_DEMO_CDN: cdn.baseUrl },
    seedStorage: {
      "markora-app.theme": "light",
      "markora-app.workspace-folder": fixtures.workspaceDir,
      "markora-app.workspace-session": makeWorkspaceSession([releaseNotes], 0),
      "markora-app.sidebar-open": "true",
      "markora-app.sidebar-width": "268",
      "markora-app.preferences": {
        fontFamily: "theme",
        pageWidth: "balanced",
        lineHeight: "comfortable",
        autoPair: true,
        spellcheck: false,
        typewriterMode: false,
        dimInactiveParagraphs: true,
        autoSave: false,
        imageMode: "custom-cli",
        imageUploaderCommand: fixtures.uploaderCommand,
        checkUpdatesOnLaunch: false,
      },
    },
  });

  try {
    const { app, page } = session;
    const rec = new SceneRecorder("image-upload", session);
    await rec.init();

    await page.locator(".app-pane .ProseMirror").first().waitFor({ state: "visible", timeout: 10_000 });
    await pause(350);

    // Open native Preferences child window and show Images -> Custom CLI + Test button!
    rec.say("Preferences -> Images: Local path, .assets, or Custom CLI");
    const prefsBtn = page.getByRole("button", { name: "Preferences", exact: true });
    const childPromise = app.waitForEvent("window", { timeout: 10_000 });
    await rec.click(prefsBtn, { ms: 320, moveMs: 320 });
    const prefsPage = await childPromise;
    await prefsPage.getByRole("tab", { name: "Images" }).waitFor({ state: "visible", timeout: 10_000 });
    await rec.setChildOverlay(prefsPage, { title: "Preferences", width: 650, height: 545 });
    await rec.hold(350);

    await rec.click(prefsPage.getByRole("tab", { name: "Images" }), { page: prefsPage, ms: 420, moveMs: 320 });
    await rec.hold(750);

    rec.say("Test your CLI uploader directly from Preferences");
    const testBtn = prefsPage.getByRole("button", { name: "Test", exact: true });
    await rec.click(testBtn, { page: prefsPage, ms: 400, moveMs: 300 });
    await prefsPage.locator(".app-pref-test-status").waitFor({ state: "visible", timeout: 10_000 });
    await rec.hold(850);

    await rec.click(prefsPage.getByRole("button", { name: "Done", exact: true }), { page: prefsPage, ms: 260, moveMs: 280 });
    rec.clearChildOverlay();
    await pause(220);

    // Now paste the crisp benchmark PNG into a clean body paragraph below Visual Overview!
    rec.say("Paste any image — live JSONL progress overlay, then final URL");
    const lastParagraph = page.locator(".app-pane .ProseMirror p").last();
    await rec.click(lastParagraph, { ms: 260, moveMs: 280 });
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    rec.hideCursor();
    await rec.hold(240);

    const pngBase64 = (await readFile(fixtures.cardPngPath)).toString("base64");
    await page.evaluate((b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const file = new File([bytes], "architecture-card.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const pm = document.querySelector(".app-pane .ProseMirror");
      const event = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      pm.dispatchEvent(event);
    }, pngBase64);

    // Sample frames every ~140ms across the 1.2s real JSONL upload so viewers watch 24% -> 58% -> 88% -> Done!
    for (let i = 0; i < 12; i += 1) {
      await pause(135);
      await rec.frame(145);
    }

    rec.say("Overlay clears seamlessly once the uploaded URL lands");
    await rec.hold(1100);

    await rec.save();
  } finally {
    await session.close();
    await cdn.close();
  }
}

/** 8. Virtualized long documents (1,000+ blocks, 60 FPS scroll & Outline jump) + Export & App settings. */
async function sceneLongDocExport(fixtures) {
  const profileDir = await createIsolatedProfile("long-doc-export");
  const handbook = path.join(fixtures.workspaceDir, "handbook-long.md");
  const session = await launchMarkora({
    profileDir,
    env: {
      PATH: `${fixtures.binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    },
    seedStorage: {
      "markora-app.theme": "light",
      "markora-app.workspace-folder": fixtures.workspaceDir,
      "markora-app.workspace-session": makeWorkspaceSession([handbook], 0),
      "markora-app.sidebar-open": "true",
      "markora-app.sidebar-width": "268",
    },
  });

  try {
    const { app, page } = session;
    const rec = new SceneRecorder("long-doc-export", session);
    await rec.init();

    await page.locator(".app-pane .ProseMirror h1").waitFor({ state: "visible", timeout: 15_000 });
    await pause(350);

    // Switch sidebar to Outline tab so viewers see the virtualized outline tracking live!
    const outlineTab = page.getByRole("tab", { name: /Outline/ });
    rec.say("Block virtualization keeps 1,000+ block handbooks locked at 60 FPS");
    await rec.click(outlineTab, { ms: 380, moveMs: 280 });
    await page.locator(".app-outline-item").first().waitFor({ state: "visible", timeout: 10_000 });
    await rec.hold(550);

    // Smooth rapid scroll down through chapters while Outline scroll-spy updates in real time!
    rec.say("Binary-search Outline scroll-spy tracks smoothly while scrolling");
    const maxScroll = await page.evaluate(() => {
      const el = document.querySelector(".app-document-viewport");
      return el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0;
    });
    const stops = [0.08, 0.22, 0.40, 0.58, 0.76].map((f) => Math.round(maxScroll * f));
    await rec.scrollElement(".app-document-viewport", stops, { stepMs: 175 });
    await rec.hold(420);

    // Filter outline for "Benchmark" and click to jump instantaneously!
    rec.say("Filter the virtualized outline and jump instantly to any section");
    const filterInput = page.getByRole("textbox", { name: "Filter outline" });
    await rec.click(filterInput, { ms: 260, moveMs: 320 });
    await rec.type("Benchmark", { perChar: 65 });
    await rec.hold(420);
    const benchItem = page.locator(".app-outline-item", { hasText: "Benchmark" }).first();
    await rec.click(benchItem, { ms: 420, moveMs: 300 });
    await page.locator(".app-pane .ProseMirror h2", { hasText: "Benchmark Methodology" }).scrollIntoViewIfNeeded().catch(() => undefined);
    await pause(120);
    await rec.hold(720);

    // Open Preferences -> Export & App tab to showcase Pandoc export, custom themes, and updates!
    rec.say("Export HTML, PDF, Word (.docx), EPUB & LaTeX via Pandoc");
    const prefsBtn = page.getByRole("button", { name: "Preferences", exact: true });
    const childPromise = app.waitForEvent("window", { timeout: 10_000 });
    await rec.click(prefsBtn, { ms: 320, moveMs: 340 });
    const prefsPage = await childPromise;
    await prefsPage.getByRole("tab", { name: "Export & App" }).waitFor({ state: "visible", timeout: 10_000 });
    await rec.setChildOverlay(prefsPage, { title: "Preferences", width: 650, height: 545 });
    await rec.click(prefsPage.getByRole("tab", { name: "Export & App" }), { page: prefsPage, ms: 440, moveMs: 320 });
    await rec.hold(1150);

    await rec.save({ maxColors: 160 });
  } finally {
    await session.close();
  }
}

export const ALL_SCENES = {
  "writing-slash": sceneWritingSlash,
  "math-diagrams": sceneMathDiagrams,
  "tabs-panes": sceneTabsPanes,
  "workspace-search": sceneWorkspaceSearch,
  "themes-custom-css": sceneThemesCustomCss,
  "focus-typewriter": sceneFocusTypewriter,
  "image-upload": sceneImageUpload,
  "long-doc-export": sceneLongDocExport,
};

async function main() {
  const args = process.argv.slice(2);
  const wanted = args.length > 0 ? args : Object.keys(ALL_SCENES);
  for (const name of wanted) {
    if (!ALL_SCENES[name]) {
      console.error(`Unknown scene "${name}". Available: ${Object.keys(ALL_SCENES).join(", ")}`);
      process.exit(1);
    }
  }

  const fixtures = await prepareFixtures();
  for (const name of wanted) {
    console.log(`Recording ${name}...`);
    await ALL_SCENES[name](fixtures);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
