import { filterMentions, type MentionActiveState, type MentionItem, type MentionSource } from "./types";

type Location = Pick<MentionActiveState, "trigger" | "query" | "range" | "coords">;

/** One lookup per picker. Cancelling also guards against resolvers that ignore abort. */
export function createMentionLookup(
  maxResults: number,
  emptyMessage: string | null | undefined,
  render: (state: MentionActiveState | null) => void,
) {
  let current: AbortController | undefined;
  const cancel = () => {
    current?.abort();
    current = undefined;
  };

  function search(source: MentionSource, location: Location) {
    cancel();
    const request = new AbortController();
    current = request;
    const provider = "search" in source ? source : undefined;
    const empty = emptyMessage === undefined ? provider?.emptyMessage : emptyMessage;

    function show(items: readonly MentionItem[], loading: boolean, message?: string | null) {
      if (current !== request) return;
      if (!loading) current = undefined;
      if (!loading && !items.length && !message) {
        render(null);
        return;
      }
      render(Object.freeze({
        ...location, items, loading, activeIndex: 0,
        ...(!items.length && message ? { message } : {}),
      }));
    }

    const success = (result: readonly MentionItem[]) => {
      if (current !== request) return;
      const items = provider
        ? Object.freeze(result.slice(0, Math.max(1, maxResults)))
        : filterMentions(location.query, result, maxResults);
      show(items, false, empty);
    };
    const failure = () => show([], false, provider?.errorMessage ?? "Search failed");
    let result: readonly MentionItem[] | Promise<readonly MentionItem[]>;
    try {
      if (typeof source === "function") result = source(location.query);
      else if ("search" in source) result = source.search(location.query, request.signal);
      else result = source;
    } catch {
      failure();
      return;
    }
    if (Array.isArray(result)) {
      success(result);
    } else {
      // Never leave a previous query selectable while the next result is pending.
      show([], true);
      void Promise.resolve(result).then(success, failure);
    }
  }

  return { cancel, search };
}
