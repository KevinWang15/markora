import type { Extension } from "@codemirror/state";
import { tags } from "@lezer/highlight";
import { describe, expect, it, vi } from "vitest";
import {
  createCodeBlockLanguageResolver,
  createDefaultCodeBlockLanguageRegistry,
} from "../src/codeBlockLanguages";
import { markdownEditorCodeHighlightStyle } from "../src/codeHighlightStyle";

function deferredExtension() {
  let resolve!: (extension: Extension) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Extension>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, reject, resolve };
}

describe("code-block language resolver", () => {
  it.each(["constructor", "__proto__", "constructor extra", "__proto__,foo"])(
    "does not resolve inherited object key %j as a language extension",
    (language) => {
      const resolver = createCodeBlockLanguageResolver();
      const subscription = resolver.subscribe(language, {
        onRejected: () => false,
        onResolved: () => undefined,
      });

      expect(subscription).toEqual({ status: "missing" });
    },
  );

  it("resolves every built-in lazy language loader cleanly", async () => {
    const registry = createDefaultCodeBlockLanguageRegistry();
    const loaders = new Set(Object.values(registry));

    expect(registry).toHaveProperty("toml");
    expect(registry).toHaveProperty("yaml");
    expect(registry).toHaveProperty("sql");
    expect(registry).toHaveProperty("go");
    expect(registry).toHaveProperty("tsx");
    expect(registry).toHaveProperty("dockerfile");
    expect(registry).toHaveProperty("wgsl");

    for (const support of loaders) {
      const extension = typeof support === "function" ? await support() : support;
      expect(extension).toBeTruthy();
    }
  });

  it("falls back to the leading language token for fence info strings with metadata and shares cache", async () => {
    const deferred = deferredExtension();
    const loader = vi.fn(() => deferred.promise);
    const exactLoader = vi.fn(() => []);
    const resolver = createCodeBlockLanguageResolver({
      demo: loader,
      "demo special=1": exactLoader,
    });
    const resolvedA = vi.fn();
    const resolvedB = vi.fn();

    const subA = resolver.subscribe('demo title="Cargo.toml"', {
      onRejected: () => false,
      onResolved: resolvedA,
    });
    const subB = resolver.subscribe("DEMO,no_run", {
      onRejected: () => false,
      onResolved: resolvedB,
    });

    expect(subA.status).toBe("pending");
    expect(subB.status).toBe("pending");
    expect(loader).toHaveBeenCalledTimes(1);
    expect(resolver.getPendingSubscriberCount("demo")).toBe(2);
    expect(resolver.getPendingSubscriberCount("demo{1,3}")).toBe(2);

    const extension: Extension = [];
    deferred.resolve(extension);
    await deferred.promise;
    await Promise.resolve();

    expect(resolvedA).toHaveBeenCalledExactlyOnceWith(extension);
    expect(resolvedB).toHaveBeenCalledExactlyOnceWith(extension);
    expect(resolver.subscribe("demo{1,3}", {
      onRejected: () => false,
      onResolved: vi.fn(),
    })).toEqual({ extension, status: "resolved" });

    // Exact keys continue to take precedence over the leading-token fallback.
    const exact = resolver.subscribe("demo special=1", {
      onRejected: () => false,
      onResolved: vi.fn(),
    });
    expect(exact.status).toBe("resolved");
    expect(exactLoader).toHaveBeenCalledTimes(1);
  });

  it("styles function names, function definitions, and standard builtins in code blocks", () => {
    const fnCallClass = markdownEditorCodeHighlightStyle.style([tags.function(tags.variableName)]);
    const fnDefClass = markdownEditorCodeHighlightStyle.style([tags.function(tags.definition(tags.variableName))]);
    const varDefClass = markdownEditorCodeHighlightStyle.style([tags.definition(tags.variableName)]);
    const propClass = markdownEditorCodeHighlightStyle.style([tags.propertyName]);
    const builtinClass = markdownEditorCodeHighlightStyle.style([tags.standard(tags.variableName)]);
    const literalClass = markdownEditorCodeHighlightStyle.style([tags.number]);

    expect(fnCallClass).toBe(propClass);
    expect(fnDefClass).toBe(propClass);
    expect(fnDefClass).not.toBe(varDefClass);
    expect(builtinClass).toBe(literalClass);
  });

  it("does not accumulate subscribers or host-promise handlers after cancellation", async () => {
    let hostThenCalls = 0;
    const neverSettlingHostPromise = {
      then() {
        hostThenCalls += 1;
      },
    } as unknown as Promise<Extension>;
    const loader = vi.fn(() => neverSettlingHostPromise);
    const resolver = createCodeBlockLanguageResolver({ pending: loader });

    for (let index = 0; index < 250; index += 1) {
      const subscription = resolver.subscribe("pending", {
        onRejected: () => false,
        onResolved: () => undefined,
      });

      expect(subscription.status).toBe("pending");
      expect(resolver.getPendingSubscriberCount("pending")).toBe(1);

      if (subscription.status === "pending") {
        subscription.unsubscribe();
        subscription.unsubscribe();
      }

      expect(resolver.getPendingSubscriberCount("pending")).toBe(0);
    }

    await Promise.resolve();
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(hostThenCalls).toBe(1);
    expect(resolver.getPendingSubscriberCount()).toBe(0);
  });

  it("delivers only to live subscribers and caches a resolved extension", async () => {
    const deferred = deferredExtension();
    const loader = vi.fn(() => deferred.promise);
    const resolver = createCodeBlockLanguageResolver({ cached: loader });
    const staleResolved = vi.fn();
    const liveResolved = vi.fn();
    const stale = resolver.subscribe("cached", {
      onRejected: () => false,
      onResolved: staleResolved,
    });
    const live = resolver.subscribe("cached", {
      onRejected: () => false,
      onResolved: liveResolved,
    });

    expect(stale.status).toBe("pending");
    expect(live.status).toBe("pending");
    expect(resolver.getPendingSubscriberCount("cached")).toBe(2);
    if (stale.status === "pending") {
      stale.unsubscribe();
    }

    const extension: Extension = [];
    deferred.resolve(extension);
    await deferred.promise;
    await Promise.resolve();

    expect(staleResolved).not.toHaveBeenCalled();
    expect(liveResolved).toHaveBeenCalledExactlyOnceWith(extension);
    expect(resolver.getPendingSubscriberCount("cached")).toBe(0);

    const cached = resolver.subscribe("cached", {
      onRejected: () => false,
      onResolved: vi.fn(),
    });
    expect(cached).toEqual({ extension, status: "resolved" });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("reports one shared rejection and permits a later retry", async () => {
    const first = deferredExtension();
    const second = deferredExtension();
    const loader = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const resolver = createCodeBlockLanguageResolver({ retry: loader });
    const reportDecisions: boolean[] = [];

    for (let index = 0; index < 2; index += 1) {
      resolver.subscribe("retry", {
        onRejected: (_error, reportSharedFailure) => {
          reportDecisions.push(reportSharedFailure);
          return true;
        },
        onResolved: () => undefined,
      });
    }

    const failure = new Error("language unavailable");
    first.reject(failure);
    await expect(first.promise).rejects.toBe(failure);
    await Promise.resolve();

    expect(reportDecisions).toEqual([true, false]);
    expect(resolver.getPendingSubscriberCount()).toBe(0);

    const retry = resolver.subscribe("retry", {
      onRejected: () => true,
      onResolved: () => undefined,
    });
    expect(retry.status).toBe("pending");
    expect(loader).toHaveBeenCalledTimes(2);

    if (retry.status === "pending") {
      retry.unsubscribe();
    }
  });
});
