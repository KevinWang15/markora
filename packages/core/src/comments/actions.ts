import type { CommentMessage, CommentSelectionSnapshot, CommentsState, CommentThread, HighlightColor } from "./types";

/** A UI intent. The host owns identity, persistence and reconciliation. */
export type CommentMutation =
  | { type: "createThread"; selection: CommentSelectionSnapshot; color: HighlightColor; body: string }
  | { type: "reply"; threadId: string; body: string }
  | { type: "editMessage"; threadId: string; messageId: string; body: string }
  | { type: "deleteMessage"; threadId: string; messageId: string }
  | { type: "setStatus"; threadId: string; status: CommentThread["status"] }
  | { type: "setColor"; threadId: string; color: HighlightColor }
  | { type: "deleteThread"; threadId: string };

export type CommentActionOptions = Readonly<{
  canReply?: (thread: CommentThread) => boolean;
  /** Receives the current thread, so a host can distinguish resolve from reopen. */
  canChangeThreadStatus?: (thread: CommentThread) => boolean;
  canDeleteThread?: (thread: CommentThread) => boolean;
  canChangeThreadColor?: (thread: CommentThread) => boolean;
  canEditMessage?: (message: CommentMessage, thread: CommentThread) => boolean;
  /** Defaults to canEditMessage. */
  canDeleteMessage?: (message: CommentMessage, thread: CommentThread) => boolean;
  /** Replaces local UI writes. Return true to clear the draft after applying authoritative state. */
  onMutation?: (action: CommentMutation) => Promise<boolean>;
  onMutationError?: (error: unknown) => void;
}>;

/** One per editor. A pending write locks only its thread (null for a new selection). */
export function createCommentActions(options: CommentActionOptions) {
  const pending = new Set<string | null>();
  const views = new Map<() => void, CommentActionOptions | undefined>();
  const refresh = () => views.forEach((_, render) => render());

  // Extension hooks live for the editor's lifetime. A mounted panel can supply missing hooks.
  function get<K extends keyof CommentActionOptions>(key: K): CommentActionOptions[K] {
    if (options[key]) return options[key];
    for (const panel of views.values()) {
      if (panel?.[key]) return panel[key];
    }
    return undefined;
  }

  const canReply = (thread: CommentThread) =>
    thread.status === "open" && (get("canReply")?.(thread) ?? true);
  const canChangeColor = (thread: CommentThread) =>
    thread.status === "open" && (get("canChangeThreadColor")?.(thread) ?? true);
  const canDeleteThread = (thread: CommentThread) => get("canDeleteThread")?.(thread) ?? true;

  function mutate(state: CommentsState, action: CommentMutation, local: () => boolean, accepted?: () => void): boolean {
    const key = action.type === "createThread" ? null : action.threadId;
    if (pending.has(key) || !state.canAnnotate()) return false;
    // A floating composer can outlive the thread or the capabilities it opened with.
    if (key !== null) {
      const thread = state.getThread(key);
      if (!thread) return false;
      if (action.type === "reply" && !canReply(thread)) return false;
      if (action.type === "setColor" && !canChangeColor(thread)) return false;
      if (action.type === "deleteThread" && !canDeleteThread(thread)) return false;
      if (action.type === "setStatus" && get("canChangeThreadStatus")?.(thread) === false) return false;
    }
    const submit = get("onMutation");
    if (!submit) {
      const ok = local();
      if (ok) accepted?.();
      return ok;
    }
    const onError = get("onMutationError");
    pending.add(key);
    void (async () => {
      try {
        refresh();
        if (await submit(action)) accepted?.();
      } catch (error) {
        if (onError && get("onMutationError") === onError && views.size) onError(error);
      } finally {
        pending.delete(key);
        refresh();
      }
    })();
    return true;
  }

  return {
    get, mutate, refresh, canReply, canChangeColor, canDeleteThread,
    isPending: (id: string | null) => pending.has(id),
    subscribe(listener: () => void, hooks?: CommentActionOptions) {
      views.set(listener, hooks);
      if (hooks) refresh();
      return () => {
        views.delete(listener);
        if (hooks) refresh();
      };
    },
  };
}

export type CommentActions = ReturnType<typeof createCommentActions>;
