import type { CreateEditorOptions } from "./editorApi";
import { normalizeMarkdownEditorMessages } from "./editorMessages";
import { createDefaultMarkdownEditorPreset, resolveEditorPresetWithCallouts } from "./defaultExtensionPreset";
import { resolveMarkdownEditorExtensions } from "./extensionResolver";
import { MARKORA_VERSION } from "./extensionVersion";
import { createMarkdownCodec, type MarkdownEditorCodec } from "./markdownCodec";
import { normalizeMarkdownEditorResources } from "./resourcePolicy";

export type MarkdownEditorCodecOptions = Pick<CreateEditorOptions,
  "extensions" | "extensionPreset" | "callouts" | "resources" | "messages"
>;

/** Compile the same Markdown dialect as createEditor without mounting a view
 * or initializing extension runtimes. Codec contributions must be DOM-free
 * when used in a non-browser environment. */
export function createMarkdownEditorCodec(options: MarkdownEditorCodecOptions = {}): MarkdownEditorCodec {
  return resolveEditorCodec(options).codec;
}

/** @internal */
export function resolveEditorCodec(options: MarkdownEditorCodecOptions) {
  const messages = normalizeMarkdownEditorMessages(options.messages);
  const resources = normalizeMarkdownEditorResources(options.resources);
  const preset = resolveEditorPresetWithCallouts({
    basePreset: options.extensionPreset,
    callouts: options.callouts,
    defaultPreset: createDefaultMarkdownEditorPreset(),
    extensions: options.extensions,
  });
  const extensionResolution = resolveMarkdownEditorExtensions({
    markoraVersion: MARKORA_VERSION,
    preset,
    extensions: options.extensions,
  });
  const codec = createMarkdownCodec(extensionResolution.extensions, resources, messages);
  return { codec, extensionResolution, messages, resources };
}
