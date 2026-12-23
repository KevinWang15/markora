import {
  defineMarkdownEditorPreset,
  readMarkdownEditorExtensionPreset,
  type AnyMarkdownEditorExtension,
  type MarkdownEditorExtensionPreset,
} from "./extensionApi";
import { MARKORA_VERSION } from "./extensionVersion";
import {
  createAlertsExtension,
  type AlertsExtensionOptions,
} from "./alerts/index";

const ALERTS_EXTENSION_NAME = "markora-extension-alerts";
const defaultAlertsExtension = createAlertsExtension();

const defaultPreset = defineMarkdownEditorPreset({
  name: "markora/default",
  version: MARKORA_VERSION,
  extensions: [defaultAlertsExtension],
});

const defaultPresetWithoutCallouts = defineMarkdownEditorPreset({
  name: "markora/default",
  version: MARKORA_VERSION,
  extensions: [],
});

export function createDefaultMarkdownEditorPreset(): MarkdownEditorExtensionPreset {
  return defaultPreset;
}

function hasExplicitAlertsExtension(
  extensions: readonly AnyMarkdownEditorExtension[] | undefined,
): boolean {
  if (!Array.isArray(extensions)) {
    return false;
  }

  return extensions.some(
    (entry) => Boolean(
      entry
      && typeof entry === "object"
      && (entry as { name?: unknown }).name === ALERTS_EXTENSION_NAME,
    ),
  );
}

/** @internal */
export function resolveEditorPresetWithCallouts(options: Readonly<{
  basePreset: MarkdownEditorExtensionPreset | undefined;
  defaultEnabled: boolean;
  defaultPreset: MarkdownEditorExtensionPreset;
  callouts: boolean | AlertsExtensionOptions | undefined;
  extensions: readonly AnyMarkdownEditorExtension[] | undefined;
}>): MarkdownEditorExtensionPreset {
  const { basePreset, callouts, defaultEnabled, defaultPreset: fallbackPreset, extensions } = options;

  if (
    callouts !== undefined
    && typeof callouts !== "boolean"
    && (typeof callouts !== "object" || callouts === null || Array.isArray(callouts))
  ) {
    throw new TypeError("Callout options must be a boolean or a plain alert options object.");
  }

  const explicitAlerts = hasExplicitAlertsExtension(extensions);

  if (basePreset === undefined) {
    if (!defaultEnabled) {
      if (callouts === true && !explicitAlerts) {
        return defineMarkdownEditorPreset({
          name: "markora/minimal",
          version: MARKORA_VERSION,
          extensions: [defaultAlertsExtension],
        });
      }
      if (typeof callouts === "object" && !explicitAlerts) {
        return defineMarkdownEditorPreset({
          name: "markora/minimal",
          version: MARKORA_VERSION,
          extensions: [createAlertsExtension(callouts)],
        });
      }
      return fallbackPreset;
    }

    if (callouts === false || explicitAlerts) {
      return defaultPresetWithoutCallouts;
    }

    if (typeof callouts === "object") {
      return defineMarkdownEditorPreset({
        name: "markora/default",
        version: MARKORA_VERSION,
        extensions: [createAlertsExtension(callouts)],
      });
    }

    return fallbackPreset;
  }

  if (callouts === undefined) {
    return basePreset;
  }

  const internalPreset = readMarkdownEditorExtensionPreset(basePreset);
  const existingWithoutAlerts = internalPreset.extensions.filter(
    (entry) => (entry as { name?: unknown }).name !== ALERTS_EXTENSION_NAME,
  );

  if (callouts === false) {
    if (existingWithoutAlerts.length === internalPreset.extensions.length) {
      return basePreset;
    }
    return defineMarkdownEditorPreset({
      name: internalPreset.name,
      version: internalPreset.version,
      extensions: existingWithoutAlerts,
    });
  }

  if (explicitAlerts) {
    return existingWithoutAlerts.length === internalPreset.extensions.length
      ? basePreset
      : defineMarkdownEditorPreset({
          name: internalPreset.name,
          version: internalPreset.version,
          extensions: existingWithoutAlerts,
        });
  }

  const alertsExt = typeof callouts === "object"
    ? createAlertsExtension(callouts)
    : defaultAlertsExtension;
  return defineMarkdownEditorPreset({
    name: internalPreset.name,
    version: internalPreset.version,
    extensions: [...existingWithoutAlerts, alertsExt],
  });
}
