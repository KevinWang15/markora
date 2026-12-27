// @vitest-environment node
import { expect, it } from "vitest";
import { createMarkdownEditorCodec, defineMarkdownEditorExtension, MARKORA_EXTENSION_API_VERSION } from "../src";
import { Y, seedYDocFromMarkdown, yFragmentToMarkdown } from "../src/collab";

it("round trips a shared document and inline markup without a browser", () => {
  const codec = createMarkdownEditorCodec();
  const doc = new Y.Doc();
  try {
    const markdown = "A **bold** and *italic* [link](https://example.org/docs)\n\n> [!NOTE]\n> Body";
    expect(seedYDocFromMarkdown(codec, doc, markdown)).toBe(true);
    expect(yFragmentToMarkdown(codec, doc)).toBe(markdown);
    expect(seedYDocFromMarkdown(codec, doc, "replacement")).toBe(false);
  } finally {
    doc.destroy();
  }
});

it("compiles extension schemas and honors preset options without starting runtimes", () => {
  const custom = defineMarkdownEditorExtension({
    name: "test-widget",
    version: "1.0.0",
    compatibility: { markora: "^0.1.0", extensionApi: MARKORA_EXTENSION_API_VERSION },
    schema: { nodes: [{ name: "widget", spec: { group: "block", atom: true } }] },
    markdown: { serializer: { nodes: { widget: state => state.write("[widget]") } } },
    createRuntime() { throw new Error("unexpected editor runtime"); },
  });
  const codec = createMarkdownEditorCodec({ callouts: false, extensions: [custom] });
  expect(codec.schema.nodes.widget).toBeDefined();
  expect(createMarkdownEditorCodec().schema.nodes.widget).toBeUndefined();
  expect(codec.schema.nodes.alert).toBeUndefined();
  expect(createMarkdownEditorCodec().schema.nodes.alert).toBeDefined();
});
