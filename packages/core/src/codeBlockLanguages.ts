import type { StreamParser } from "@codemirror/language";
import type { Extension } from "@codemirror/state";

export type CodeBlockLanguageSupport = Extension | (() => Extension | Promise<Extension>);
export type CodeBlockLanguageRegistry = Record<string, CodeBlockLanguageSupport>;

type PendingLanguageSubscriber = {
  onResolved: (extension: Extension) => void;
  // Return true when this subscriber is still live and can claim the shared
  // failure. Every live subscriber is notified, but only one reports it.
  onRejected: (error: unknown, reportSharedFailure: boolean) => boolean;
};

type PendingLanguageSupport = {
  status: "pending";
  subscribers: Map<number, PendingLanguageSubscriber>;
};

type ResolvedLanguageSupport = {
  extension: Extension;
  status: "resolved";
};

type CachedLanguageSupport = PendingLanguageSupport | ResolvedLanguageSupport;

export type CodeBlockLanguageSubscription =
  | { status: "missing" }
  | ResolvedLanguageSupport
  | { status: "pending"; unsubscribe: () => void };

export type CodeBlockLanguageSubscriber = PendingLanguageSubscriber;

function lazyModuleLanguage<TModule>(
  loadModule: () => Promise<TModule>,
  createExtension: (module: TModule) => Extension,
) {
  return () => loadModule().then((module) => createExtension(module));
}

function lazyStreamLanguage<TModule>(
  loadModule: () => Promise<TModule>,
  pickParser: (module: TModule) => StreamParser<unknown>,
) {
  return () => Promise.all([
    import("@codemirror/language"),
    loadModule(),
  ]).then(([{ StreamLanguage }, module]) => StreamLanguage.define(pickParser(module)));
}

function registerAliases(
  names: readonly string[],
  loader: CodeBlockLanguageSupport,
): CodeBlockLanguageRegistry {
  return Object.fromEntries(names.map((name) => [name, loader]));
}

function hasOwnLanguage(registry: CodeBlockLanguageRegistry, key: string) {
  return Object.prototype.hasOwnProperty.call(registry, key);
}

export function normalizeCodeBlockLanguage(language: string) {
  return language.trim().toLowerCase();
}

function resolveRegistryKey(registry: CodeBlockLanguageRegistry, language: string) {
  const normalized = normalizeCodeBlockLanguage(language);

  if (!normalized) {
    return null;
  }

  if (hasOwnLanguage(registry, normalized)) {
    return normalized;
  }

  // CommonMark / GFM / Rustdoc / MDX fences often attach metadata after the
  // language name (e.g. `toml title="Cargo.toml"`, `rust,no_run`, `ts{1,3}`).
  // Exact registry keys always win first; otherwise fall back to the leading token.
  const leadingToken = normalized.split(/[\s,{]/, 1)[0];

  if (leadingToken && leadingToken !== normalized && hasOwnLanguage(registry, leadingToken)) {
    return leadingToken;
  }

  return null;
}

export function createDefaultCodeBlockLanguageRegistry(): CodeBlockLanguageRegistry {
  const javascript = lazyModuleLanguage(() => import("@codemirror/lang-javascript"), (module) => module.javascript());
  const typescript = lazyModuleLanguage(
    () => import("@codemirror/lang-javascript"),
    (module) => module.javascript({ typescript: true }),
  );
  const jsx = lazyModuleLanguage(
    () => import("@codemirror/lang-javascript"),
    (module) => module.javascript({ jsx: true }),
  );
  const tsx = lazyModuleLanguage(
    () => import("@codemirror/lang-javascript"),
    (module) => module.javascript({ jsx: true, typescript: true }),
  );
  const json = lazyModuleLanguage(() => import("@codemirror/lang-json"), (module) => module.json());
  const css = lazyModuleLanguage(() => import("@codemirror/lang-css"), (module) => module.css());
  const html = lazyModuleLanguage(() => import("@codemirror/lang-html"), (module) => module.html());
  const xml = lazyModuleLanguage(() => import("@codemirror/lang-xml"), (module) => module.xml());
  const markdown = lazyModuleLanguage(() => import("@codemirror/lang-markdown"), (module) => module.markdown());
  const python = lazyModuleLanguage(() => import("@codemirror/lang-python"), (module) => module.python());
  const cpp = lazyModuleLanguage(() => import("@codemirror/lang-cpp"), (module) => module.cpp());
  const java = lazyModuleLanguage(() => import("@codemirror/lang-java"), (module) => module.java());
  const rust = lazyModuleLanguage(() => import("@codemirror/lang-rust"), (module) => module.rust());

  const shell = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/shell"), (module) => module.shell);
  const powerShell = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/powershell"), (module) => module.powerShell);
  const toml = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/toml"), (module) => module.toml);
  const yaml = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/yaml"), (module) => module.yaml);
  const properties = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/properties"), (module) => module.properties);
  const dockerfile = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/dockerfile"), (module) => module.dockerFile);
  const diff = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/diff"), (module) => module.diff);
  const nginx = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/nginx"), (module) => module.nginx);
  const protobuf = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/protobuf"), (module) => module.protobuf);
  const cmake = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/cmake"), (module) => module.cmake);
  const http = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/http"), (module) => module.http);

  const standardSQL = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/sql"), (module) => module.standardSQL);
  const pgSQL = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/sql"), (module) => module.pgSQL);
  const mySQL = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/sql"), (module) => module.mySQL);
  const sqlite = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/sql"), (module) => module.sqlite);
  const msSQL = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/sql"), (module) => module.msSQL);
  const plSQL = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/sql"), (module) => module.plSQL);

  const go = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/go"), (module) => module.go);
  const ruby = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/ruby"), (module) => module.ruby);
  const lua = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/lua"), (module) => module.lua);
  const swift = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/swift"), (module) => module.swift);
  const kotlin = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/clike"), (module) => module.kotlin);
  const csharp = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/clike"), (module) => module.csharp);
  const scala = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/clike"), (module) => module.scala);
  const dart = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/clike"), (module) => module.dart);
  const objectiveC = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/clike"), (module) => module.objectiveC);
  const objectiveCpp = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/clike"), (module) => module.objectiveCpp);
  const shader = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/clike"), (module) => module.shader);

  const scss = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/css"), (module) => module.sCSS);
  const less = lazyStreamLanguage(() => import("@codemirror/legacy-modes/mode/css"), (module) => module.less);

  return {
    ...registerAliases(["javascript", "js", "mjs", "cjs"], javascript),
    ...registerAliases(["typescript", "ts", "mts", "cts"], typescript),
    jsx,
    tsx,
    ...registerAliases(["json", "jsonc", "json5"], json),
    css,
    scss,
    less,
    ...registerAliases(["html", "htm"], html),
    ...registerAliases(["xml", "svg"], xml),
    ...registerAliases(["markdown", "md", "mdx"], markdown),
    ...registerAliases(["python", "py", "py3", "python3"], python),
    ...registerAliases(["c", "cpp", "c++", "cc", "cxx", "h", "hpp"], cpp),
    java,
    ...registerAliases(["rust", "rs"], rust),
    ...registerAliases(["bash", "sh", "shell", "zsh", "fish", "console"], shell),
    ...registerAliases(["powershell", "ps1", "pwsh"], powerShell),

    toml,
    ...registerAliases(["yaml", "yml"], yaml),
    ...registerAliases(["ini", "conf", "cfg", "properties", "env", "dotenv"], properties),
    ...registerAliases(["dockerfile", "docker"], dockerfile),
    ...registerAliases(["diff", "patch"], diff),
    nginx,
    ...registerAliases(["proto", "protobuf"], protobuf),
    cmake,
    http,

    sql: standardSQL,
    ...registerAliases(["postgres", "postgresql", "pgsql", "psql"], pgSQL),
    ...registerAliases(["mysql", "mariadb"], mySQL),
    ...registerAliases(["sqlite", "sqlite3"], sqlite),
    ...registerAliases(["mssql", "tsql"], msSQL),
    plsql: plSQL,

    ...registerAliases(["go", "golang"], go),
    ...registerAliases(["ruby", "rb"], ruby),
    lua,
    swift,
    ...registerAliases(["kotlin", "kt", "kts"], kotlin),
    ...registerAliases(["csharp", "cs", "c#"], csharp),
    scala,
    dart,
    ...registerAliases(["objc", "objective-c", "objectivec"], objectiveC),
    ...registerAliases(["objcpp", "objective-c++", "objectivecpp"], objectiveCpp),
    ...registerAliases(["glsl", "hlsl", "wgsl", "shader"], shader),
  };
}

export function createCodeBlockLanguageResolver(languageRegistry?: CodeBlockLanguageRegistry) {
  const registry = {
    ...createDefaultCodeBlockLanguageRegistry(),
    ...languageRegistry,
  };
  const cache = new Map<string, CachedLanguageSupport>();
  let nextSubscriberId = 1;

  function subscribe(
    language: string,
    subscriber: CodeBlockLanguageSubscriber,
  ): CodeBlockLanguageSubscription {
    const resolvedKey = resolveRegistryKey(registry, language);

    if (!resolvedKey) {
      return { status: "missing" };
    }

    const cached = cache.get(resolvedKey);

    if (cached) {
      if (cached.status === "resolved") {
        return cached;
      }

      return addPendingSubscriber(cached, subscriber);
    }

    const support = registry[resolvedKey];

    if (!support) {
      return { status: "missing" };
    }

    if (typeof support !== "function") {
      const resolved = { extension: support, status: "resolved" } as const;
      cache.set(resolvedKey, resolved);
      return resolved;
    }

    const loadedSupport = support();

    if (isPromiseLike(loadedSupport)) {
      const pending: PendingLanguageSupport = {
        status: "pending",
        subscribers: new Map(),
      };
      cache.set(resolvedKey, pending);
      const subscription = addPendingSubscriber(pending, subscriber);

      // Observe each shared host promise exactly once. Individual active code
      // blocks live only in the subscriber map and can remove themselves while
      // a loader remains pending, so a host promise cannot retain every editor
      // created by repeated viewport activation.
      void Promise.resolve(loadedSupport).then(
        (extension) => settleResolved(resolvedKey, pending, extension),
        (error: unknown) => settleRejected(resolvedKey, pending, error),
      );
      return subscription;
    }

    const resolved = { extension: loadedSupport, status: "resolved" } as const;
    cache.set(resolvedKey, resolved);
    return resolved;
  }

  function addPendingSubscriber(
    pending: PendingLanguageSupport,
    subscriber: CodeBlockLanguageSubscriber,
  ): Extract<CodeBlockLanguageSubscription, { status: "pending" }> {
    const subscriberId = nextSubscriberId;
    nextSubscriberId += 1;
    pending.subscribers.set(subscriberId, subscriber);
    let subscribed = true;

    return {
      status: "pending",
      unsubscribe() {
        if (!subscribed) {
          return;
        }

        subscribed = false;
        pending.subscribers.delete(subscriberId);
      },
    };
  }

  function settleResolved(
    normalized: string,
    pending: PendingLanguageSupport,
    extension: Extension,
  ) {
    if (cache.get(normalized) !== pending) {
      return;
    }

    cache.set(normalized, { extension, status: "resolved" });
    const subscribers = [...pending.subscribers.values()];
    pending.subscribers.clear();

    for (const subscriber of subscribers) {
      subscriber.onResolved(extension);
    }
  }

  function settleRejected(
    normalized: string,
    pending: PendingLanguageSupport,
    error: unknown,
  ) {
    if (cache.get(normalized) !== pending) {
      return;
    }

    cache.delete(normalized);
    const subscribers = [...pending.subscribers.values()];
    pending.subscribers.clear();
    let sharedFailureReported = false;

    for (const subscriber of subscribers) {
      const current = subscriber.onRejected(error, !sharedFailureReported);

      if (!sharedFailureReported && current) {
        sharedFailureReported = true;
      }
    }
  }

  function getPendingSubscriberCount(language?: string) {
    if (language !== undefined) {
      const resolvedKey = resolveRegistryKey(registry, language);
      const cached = resolvedKey ? cache.get(resolvedKey) : undefined;
      return cached?.status === "pending" ? cached.subscribers.size : 0;
    }

    let count = 0;

    for (const cached of cache.values()) {
      if (cached.status === "pending") {
        count += cached.subscribers.size;
      }
    }

    return count;
  }

  function peek(language: string): Extension | null {
    const resolvedKey = resolveRegistryKey(registry, language);

    if (!resolvedKey) {
      return null;
    }

    const cached = cache.get(resolvedKey);
    return cached?.status === "resolved" ? cached.extension : null;
  }

  return { getPendingSubscriberCount, peek, subscribe };
}

function isPromiseLike(value: Extension | Promise<Extension>): value is Promise<Extension> {
  return (
    typeof value === "object"
    && value !== null
    && "then" in value
    && typeof value.then === "function"
  );
}
