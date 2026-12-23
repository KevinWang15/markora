import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as Y from "yjs";
import {
  absolutePositionToRelativePosition,
  defaultSelectionBuilder,
  prosemirrorToYXmlFragment,
  redoCommand as yRedoCommand,
  relativePositionToAbsolutePosition,
  undoCommand as yUndoCommand,
  yCursorPlugin,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yUndoPluginKey,
  yXmlFragmentToProseMirrorRootNode,
} from "y-prosemirror";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import {
  Plugin,
  codeBlockRemoteCursorsPluginKey,
  defineMarkdownEditorExtension,
  type CodeBlockRemoteCursor,
  type Command,
  type EditorState,
  type MarkdownEditorCodec,
  type MarkdownEditorExtensionRuntime,
  type MarkdownEditorPluginContributionFactory,
  type Plugin as ProseMirrorPlugin,
} from "./extension-api";
import { setMarkdownEditorSilentViewTransaction } from "./transactionOrigin";
import { MARKORA_VERSION } from "./extensionVersion";

export type CollabUser = Readonly<{
  name: string;
  color: string;
  colorLight?: string;
  avatar?: string;
  id?: string;
}>;

export type CollabUserInput = Readonly<{
  name: string;
  /** Optional cursor color; when omitted, a distinct color is deterministically assigned per user. */
  color?: string;
  colorLight?: string;
  avatar?: string;
  id?: string;
}>;

export type CollabPeer = Readonly<{
  clientId: number;
  user: CollabUser;
  hasCursor: boolean;
}>;

export type CollabCursorLabelBehavior = "auto" | "always" | "hover";

export type CollabCursorOptions = Readonly<{
  /** Custom DOM factory for outer ProseMirror remote cursor carets. */
  renderCursor?: (user: CollabUser, clientId: number) => HTMLElement;
  /** Render remote collaborator carets & selections inside active CodeMirror code blocks. Default: true. */
  showCodeBlockCursors?: boolean;
  /**
   * Controls when a remote collaborator's floating name badge is displayed above
   * their cursor:
   * - `"auto"` (default): shows when the peer moves or edits, then fades out
   *   after `labelFadeDelayMs` of inactivity (hovering the cursor cap reveals it).
   * - `"always"`: keeps the name badge permanently visible.
   * - `"hover"`: shows the name badge only while hovered.
   */
  labelBehavior?: CollabCursorLabelBehavior;
  /** Idle delay in milliseconds before fading the name badge in `"auto"` mode. Default: 2400. */
  labelFadeDelayMs?: number;
  /** Filter which remote awareness states render cursors. */
  awarenessStateFilter?: (
    currentClientId: number,
    userClientId: number,
    state: Record<string, unknown>,
  ) => boolean;
}>;

export type CollabUndoOptions = Readonly<{
  /** Milliseconds before grouping consecutive edits into a new undo step. Default: 500. */
  captureTimeout?: number;
  /** Additional Yjs transaction origins tracked by this editor's per-user undo manager. */
  trackedOrigins?: readonly unknown[];
  /** Node names protected from empty-deletion pruning by y-prosemirror. */
  protectedNodes?: ReadonlySet<string>;
}>;

export type CollabExtensionOptions = Readonly<{
  /** Shared Y.Doc. When provided without `fragment`, binds `doc.getXmlFragment(field)`. */
  doc?: Y.Doc;
  /** Shared XmlFragment name inside `doc`. Default: `"prosemirror"`. */
  field?: string;
  /** Explicit shared Y.XmlFragment (must belong to a Y.Doc). */
  fragment?: Y.XmlFragment;
  /** Yjs Awareness instance (e.g., `provider.awareness` or `new Awareness(doc)`). */
  awareness?: Awareness;
  /** Local collaborator identity broadcast via Awareness. */
  user?: CollabUserInput;
  /** Awareness field name storing cursor positions. Default: `"cursor"`. */
  cursorStateField?: string;
  /** Configure or disable remote cursors. Default: enabled when `awareness` is provided. */
  cursors?: boolean | CollabCursorOptions;
  /** Configure or disable per-user CRDT undo/redo. Default: true. */
  undo?: boolean | CollabUndoOptions;
  /**
   * Optional initial Markdown used ONLY if the bound Y.XmlFragment is empty at
   * mount time. For networked rooms, wait for your provider's initial sync
   * before calling `seedFromMarkdown` / `seedYDocFromMarkdown` to avoid
   * duplicating content when two peers connect concurrently.
   */
  initialMarkdown?: string;
  /** Called whenever remote peers join, leave, or update their presence metadata. */
  onPeersChange?: (peers: readonly CollabPeer[]) => void;
  /** Called once when y-prosemirror completes its initial render into ProseMirror. */
  onFirstRender?: () => void;
}>;

export type CollabCommands = Readonly<{
  /** Update the local collaborator's awareness user profile (name/color/avatar). */
  setUser(user: CollabUserInput): boolean;
  /**
   * Seed the shared Y.XmlFragment from Markdown. By default only seeds when
   * the fragment is empty (`force: true` replaces existing shared content).
   */
  seedFromMarkdown(markdown: string, options?: Readonly<{ force?: boolean }>): boolean;
  /** Undo this user's last local edit without reverting other collaborators' edits. */
  undo(): boolean;
  /** Redo this user's last undone edit. */
  redo(): boolean;
  /** Break the current Yjs UndoManager capture window so the next edit starts a fresh undo step. */
  stopCapturing(): boolean;
}>;

export type CollabState = Readonly<{
  /** Current remote peers connected via Awareness (excludes the local client). */
  getPeers(): readonly CollabPeer[];
  /** Current local collaborator profile, or null if unset. */
  getUser(): CollabUser | null;
  /** Local Yjs clientID. */
  getClientId(): number;
  /** Whether the local user has at least one CRDT undo step available. */
  canUndo(): boolean;
  /** Whether the local user has at least one CRDT redo step available. */
  canRedo(): boolean;
  /** Whether y-prosemirror has completed its first render of the shared fragment. */
  isSynced(): boolean;
}>;

export type CollabExtension = ReturnType<typeof createCollabExtension>;

export type BroadcastChannelSyncHandle = Readonly<{
  /** Disconnect from the broadcast channel and remove local awareness state. */
  destroy(): void;
}>;

export type WebSocketSyncStatus = "connecting" | "connected" | "disconnected";

export type WebSocketSyncOptions = Readonly<{
  /** Called whenever the WebSocket connection state changes. */
  onStatusChange?: (status: WebSocketSyncStatus) => void;
  /** Called when the initial Yjs sync completes (`true`) or resets on disconnect (`false`). */
  onSynced?: (synced: boolean) => void;
  /** Minimum reconnect backoff delay in milliseconds. Default: 500. */
  reconnectMinDelayMs?: number;
  /** Maximum reconnect backoff delay in milliseconds. Default: 10000. */
  reconnectMaxDelayMs?: number;
  /** Custom WebSocket constructor (defaults to global `WebSocket`). */
  WebSocket?: typeof WebSocket;
}>;

export type WebSocketSyncHandle = Readonly<{
  /** Close the WebSocket connection, cancel reconnects, and clear local awareness. */
  destroy(): void;
  /** Current connection status. */
  getStatus(): WebSocketSyncStatus;
  /** Whether the initial Yjs sync step with the server has completed. */
  isSynced(): boolean;
}>;

const DEFAULT_FIELD_NAME = "prosemirror";
const DEFAULT_CURSOR_STATE_FIELD = "cursor";
const DEFAULT_LABEL_FADE_DELAY_MS = 2400;
const SEED_ORIGIN = Symbol("markora-collab-seed");

/**
 * Curated high-distinctiveness collaborator cursor palette spanning both dark
 * saturated accents (white label text) and bright accents (black label text).
 */
export const COLLAB_CURSOR_PALETTE: readonly string[] = Object.freeze([
  "#2563eb",
  "#db2777",
  "#0d9488",
  "#facc15",
  "#7c3aed",
  "#ea580c",
  "#38bdf8",
  "#16a34a",
  "#e11d48",
  "#a3e635",
  "#0891b2",
  "#d97706",
]);

/**
 * Deterministically select a distinct collaborator cursor color from
 * `COLLAB_CURSOR_PALETTE` for a given user ID, name, or client ID. When
 * `usedColors` is supplied, probes forward to avoid colliding with colors
 * already held by active peers in the same room.
 */
export function pickCollabColor(
  seed: string | number,
  usedColors?: Iterable<string>,
): string {
  let hash: number;
  if (typeof seed === "number" && Number.isFinite(seed)) {
    hash = Math.abs(Math.trunc(seed));
  } else {
    const str = String(seed);
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    hash = h >>> 0;
  }
  const start = hash % COLLAB_CURSOR_PALETTE.length;
  if (!usedColors) {
    return COLLAB_CURSOR_PALETTE[start]!;
  }
  const taken = new Set<string>();
  for (const c of usedColors) {
    if (typeof c === "string" && c.trim()) {
      taken.add(c.trim().toLowerCase());
    }
  }
  for (let offset = 0; offset < COLLAB_CURSOR_PALETTE.length; offset += 1) {
    const candidate = COLLAB_CURSOR_PALETTE[(start + offset) % COLLAB_CURSOR_PALETTE.length]!;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return COLLAB_CURSOR_PALETTE[start]!;
}

function parseRgbChannels(color: string): readonly [number, number, number] | null {
  const trimmed = color.trim().toLowerCase();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16);
      const g = Number.parseInt(hex[1]! + hex[1]!, 16);
      const b = Number.parseInt(hex[2]! + hex[2]!, 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r, g, b];
      }
    } else if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r, g, b];
      }
    }
    return null;
  }

  const rgbMatch = trimmed.match(
    /^rgba?\(\s*([\d.]+)%?\s*[,\s]\s*([\d.]+)%?\s*[,\s]\s*([\d.]+)%?/,
  );
  if (rgbMatch) {
    const isPercent = trimmed.includes("%");
    const scale = isPercent ? 2.55 : 1;
    return [
      Math.max(0, Math.min(255, Number(rgbMatch[1]) * scale)),
      Math.max(0, Math.min(255, Number(rgbMatch[2]) * scale)),
      Math.max(0, Math.min(255, Number(rgbMatch[3]) * scale)),
    ];
  }

  const hslMatch = trimmed.match(
    /^hsla?\(\s*([\d.]+)(?:deg)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%/,
  );
  if (hslMatch) {
    const h = ((Number(hslMatch[1]) % 360) + 360) % 360;
    const s = Math.max(0, Math.min(1, Number(hslMatch[2]) / 100));
    const l = Math.max(0, Math.min(1, Number(hslMatch[3]) / 100));
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r1 = 0;
    let g1 = 0;
    let b1 = 0;
    if (h < 60) [r1, g1, b1] = [c, x, 0];
    else if (h < 120) [r1, g1, b1] = [x, c, 0];
    else if (h < 180) [r1, g1, b1] = [0, c, x];
    else if (h < 240) [r1, g1, b1] = [0, x, c];
    else if (h < 300) [r1, g1, b1] = [x, 0, c];
    else [r1, g1, b1] = [c, 0, x];
    return [
      Math.round((r1 + m) * 255),
      Math.round((g1 + m) * 255),
      Math.round((b1 + m) * 255),
    ];
  }

  return null;
}

function linearizeSrgb(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/**
 * Pick `"#ffffff"` or `"#000000"` for maximum WCAG contrast against a
 * collaborator's cursor badge background color.
 */
export function pickCollabContrastColor(backgroundColor: string): "#ffffff" | "#000000" {
  const rgb = parseRgbChannels(backgroundColor);
  if (!rgb) return "#ffffff";
  const luminance =
    0.2126 * linearizeSrgb(rgb[0])
    + 0.7152 * linearizeSrgb(rgb[1])
    + 0.0722 * linearizeSrgb(rgb[2]);
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function resolveFragment(options: CollabExtensionOptions): Readonly<{
  doc: Y.Doc;
  fragment: Y.XmlFragment;
}> {
  if (!isPlainObject(options)) {
    throw new TypeError("Collab extension options must be a plain object.");
  }

  if (options.fragment) {
    const doc = options.fragment.doc;
    if (!doc) {
      throw new TypeError("Collab fragment must be attached to a Y.Doc.");
    }
    return { doc, fragment: options.fragment };
  }

  if (options.doc) {
    const field = options.field ?? DEFAULT_FIELD_NAME;
    if (typeof field !== "string" || !field.trim()) {
      throw new TypeError("Collab field name must be a non-empty string.");
    }
    return { doc: options.doc, fragment: options.doc.getXmlFragment(field) };
  }

  throw new TypeError("Collab extension requires either `doc` or `fragment`.");
}

function normalizeUser(
  user: CollabUserInput,
  fallbackSeed: string | number,
  usedColors?: Iterable<string>,
): CollabUser {
  if (
    !isPlainObject(user)
    || typeof user.name !== "string"
    || (user.color !== undefined && typeof user.color !== "string")
  ) {
    throw new TypeError("Collab user must specify string `name` and optional string `color`.");
  }
  const color = user.color && user.color.trim()
    ? user.color.trim()
    : pickCollabColor(user.id || user.name || fallbackSeed, usedColors);
  return Object.freeze({
    name: user.name,
    color,
    ...(typeof user.colorLight === "string" ? { colorLight: user.colorLight } : {}),
    ...(typeof user.avatar === "string" ? { avatar: user.avatar } : {}),
    ...(typeof user.id === "string" ? { id: user.id } : {}),
  });
}

function buildDefaultCursorElement(
  ownerDocument: Document,
  user: CollabUser,
  clientId: number,
  labelVisible: boolean,
): HTMLElement {
  const color = user.color || pickCollabColor(user.id || user.name || clientId);
  const textColor = pickCollabContrastColor(color);
  const cursor = ownerDocument.createElement("span");
  cursor.className = "ProseMirror-yjs-cursor mdw-collab-cursor";
  cursor.style.setProperty("--mdw-collab-color", color);
  cursor.style.setProperty("--mdw-collab-label-text", textColor);
  cursor.style.borderColor = color;
  cursor.dataset.collabClient = String(clientId);
  cursor.dataset.collabLabelVisible = labelVisible ? "true" : "false";
  cursor.setAttribute("aria-hidden", "true");

  const cap = ownerDocument.createElement("span");
  cap.className = "mdw-collab-cursor-cap";
  cap.style.backgroundColor = color;
  cap.setAttribute("aria-hidden", "true");
  cursor.append(cap);

  if (user.name) {
    const label = ownerDocument.createElement("span");
    label.className = "mdw-collab-cursor-label";
    label.style.backgroundColor = color;
    label.style.color = textColor;
    label.textContent = user.name;
    cursor.append(label);
  }

  return cursor;
}

function extractUserFromAwarenessState(rawState: unknown, clientId: number): CollabUser | null {
  if (!rawState || typeof rawState !== "object") return null;
  const rawUser = (rawState as Record<string, unknown>).user;
  if (!rawUser || typeof rawUser !== "object") return null;
  const candidate = rawUser as Record<string, unknown>;
  const name = typeof candidate.name === "string" ? candidate.name : "";
  const id = typeof candidate.id === "string" ? candidate.id : undefined;
  const color = typeof candidate.color === "string" && candidate.color.trim()
    ? candidate.color.trim()
    : pickCollabColor(id || name || clientId);
  return Object.freeze({
    name,
    color,
    ...(typeof candidate.colorLight === "string" ? { colorLight: candidate.colorLight } : {}),
    ...(typeof candidate.avatar === "string" ? { avatar: candidate.avatar } : {}),
    ...(id !== undefined ? { id } : {}),
  });
}

function readPeers(
  awareness: Awareness | undefined,
  localClientId: number,
  cursorStateField: string,
): readonly CollabPeer[] {
  if (!awareness) return Object.freeze([]);
  const peers: CollabPeer[] = [];
  awareness.getStates().forEach((rawState, clientId) => {
    if (clientId === localClientId) return;
    const user = extractUserFromAwarenessState(rawState, clientId);
    if (!user) return;
    const cursor = (rawState as Record<string, unknown> | null)?.[cursorStateField];
    peers.push(Object.freeze({
      clientId,
      user,
      hasCursor: Boolean(cursor && typeof cursor === "object"),
    }));
  });
  peers.sort((a, b) => a.clientId - b.clientId);
  return Object.freeze(peers);
}

function samePeers(left: readonly CollabPeer[], right: readonly CollabPeer[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a.clientId !== b.clientId
      || a.hasCursor !== b.hasCursor
      || a.user.name !== b.user.name
      || a.user.color !== b.user.color
      || a.user.colorLight !== b.user.colorLight
      || a.user.avatar !== b.user.avatar
      || a.user.id !== b.user.id
    ) {
      return false;
    }
  }
  return true;
}

function sameCodeBlockCursors(
  left: readonly CodeBlockRemoteCursor[],
  right: readonly CodeBlockRemoteCursor[],
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a.clientId !== b.clientId
      || a.anchor !== b.anchor
      || a.head !== b.head
      || a.color !== b.color
      || a.colorLight !== b.colorLight
      || a.labelTextColor !== b.labelTextColor
      || a.labelVisible !== b.labelVisible
      || a.name !== b.name
    ) {
      return false;
    }
  }
  return true;
}

type CursorActivityTracker = Readonly<{
  syncFromAwareness(): void;
  isLabelVisible(clientId: number): boolean;
  subscribe(listener: () => void): () => void;
  destroy(): void;
}>;

function createCursorActivityTracker(options: Readonly<{
  awareness: Awareness;
  localClientId: number;
  cursorStateField: string;
  labelBehavior: CollabCursorLabelBehavior;
  labelFadeDelayMs: number;
  getHostDom: () => HTMLElement | null;
}>): CursorActivityTracker {
  type Entry = {
    fingerprint: string;
    active: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  };
  const entries = new Map<number, Entry>();
  const listeners = new Set<() => void>();
  let destroyed = false;

  const notify = () => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  const updateOuterDomVisibility = (clientId: number, visible: boolean) => {
    const dom = options.getHostDom();
    if (!dom) return;
    const elements = dom.querySelectorAll<HTMLElement>(
      `.mdw-collab-cursor[data-collab-client="${clientId}"]`,
    );
    for (const el of elements) {
      el.dataset.collabLabelVisible = visible ? "true" : "false";
    }
  };

  const clearEntryTimer = (entry: Entry) => {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  };

  const syncFromAwareness = () => {
    if (destroyed) return;
    const seen = new Set<number>();

    options.awareness.getStates().forEach((rawState, clientId) => {
      if (clientId === options.localClientId) return;
      if (!rawState || typeof rawState !== "object") return;
      const rawCursor = (rawState as Record<string, unknown>)[options.cursorStateField];
      if (!rawCursor || typeof rawCursor !== "object") return;

      seen.add(clientId);
      let fingerprint = "";
      try {
        fingerprint = JSON.stringify(rawCursor);
      } catch {
        fingerprint = String(Date.now());
      }

      const existing = entries.get(clientId);
      if (existing && existing.fingerprint === fingerprint) {
        return;
      }

      if (existing) {
        clearEntryTimer(existing);
      }

      const active = options.labelBehavior !== "hover";
      const entry: Entry = { fingerprint, active, timer: null };
      entries.set(clientId, entry);
      updateOuterDomVisibility(clientId, active);

      if (options.labelBehavior === "auto" && options.labelFadeDelayMs > 0) {
        entry.timer = setTimeout(() => {
          entry.timer = null;
          if (destroyed) return;
          entry.active = false;
          updateOuterDomVisibility(clientId, false);
          notify();
        }, options.labelFadeDelayMs);
      }
    });

    for (const [clientId, entry] of [...entries]) {
      if (!seen.has(clientId)) {
        clearEntryTimer(entry);
        entries.delete(clientId);
      }
    }
  };

  return Object.freeze({
    syncFromAwareness,
    isLabelVisible(clientId: number) {
      if (options.labelBehavior === "always") return true;
      if (options.labelBehavior === "hover") return false;
      syncFromAwareness();
      return entries.get(clientId)?.active ?? true;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    destroy() {
      destroyed = true;
      for (const entry of entries.values()) {
        clearEntryTimer(entry);
      }
      entries.clear();
      listeners.clear();
    },
  });
}

function computeRemoteCodeBlockCursors(
  state: EditorState,
  awareness: Awareness,
  doc: Y.Doc,
  fragment: Y.XmlFragment,
  cursorStateField: string,
  awarenessStateFilter?: CollabCursorOptions["awarenessStateFilter"],
  isLabelVisible?: (clientId: number) => boolean,
): readonly CodeBlockRemoteCursor[] {
  const syncState = ySyncPluginKey.getState(state) as
    | { binding?: { mapping?: Map<Y.AbstractType<unknown>, unknown> } }
    | undefined;
  const mapping = syncState?.binding?.mapping;
  if (!mapping) return Object.freeze([]);

  const localClientId = doc.clientID;
  const maxPos = state.doc.content.size;
  const cursors: CodeBlockRemoteCursor[] = [];

  awareness.getStates().forEach((rawState, clientId) => {
    if (clientId === localClientId) return;
    if (!rawState || typeof rawState !== "object") return;
    const record = rawState as Record<string, unknown>;
    if (awarenessStateFilter && !awarenessStateFilter(localClientId, clientId, record)) {
      return;
    }
    const rawCursor = record[cursorStateField] as
      | { anchor?: unknown; head?: unknown }
      | undefined;
    if (!rawCursor || !rawCursor.anchor || !rawCursor.head) return;

    try {
      const anchor = relativePositionToAbsolutePosition(
        doc,
        fragment,
        Y.createRelativePositionFromJSON(rawCursor.anchor),
        mapping as never,
      );
      const head = relativePositionToAbsolutePosition(
        doc,
        fragment,
        Y.createRelativePositionFromJSON(rawCursor.head),
        mapping as never,
      );
      if (anchor == null || head == null) return;

      const user = extractUserFromAwarenessState(rawState, clientId);
      const color = user?.color ?? pickCollabColor(clientId);
      cursors.push(Object.freeze({
        clientId,
        name: user?.name ?? "",
        color,
        ...(user?.colorLight ? { colorLight: user.colorLight } : {}),
        labelTextColor: pickCollabContrastColor(color),
        labelVisible: isLabelVisible ? isLabelVisible(clientId) : true,
        anchor: Math.max(0, Math.min(maxPos, anchor)),
        head: Math.max(0, Math.min(maxPos, head)),
      }));
    } catch {
      // Ignore transient relative positions during concurrent structural edits.
    }
  });

  cursors.sort((a, b) => a.clientId - b.clientId);
  return Object.freeze(cursors);
}

function getActiveElementInRoot(dom: HTMLElement): Element | null {
  const root = dom.getRootNode();
  if (root instanceof ShadowRoot) {
    return root.activeElement;
  }
  return dom.ownerDocument.activeElement;
}

function isFocusInsideNestedEditor(view: { dom: HTMLElement; hasFocus(): boolean }): boolean {
  if (view.hasFocus()) return false;
  const active = getActiveElementInRoot(view.dom);
  return Boolean(active && active !== view.dom && view.dom.contains(active));
}

function createCodeBlockCursorSyncPlugin(options: Readonly<{
  awareness: Awareness;
  doc: Y.Doc;
  fragment: Y.XmlFragment;
  cursorStateField: string;
  awarenessStateFilter?: CollabCursorOptions["awarenessStateFilter"];
  activityTracker?: CursorActivityTracker;
  onAttachView?: (view: { dom: HTMLElement; hasFocus(): boolean } | null) => void;
}>): ProseMirrorPlugin<readonly CodeBlockRemoteCursor[]> {
  const readCursors = (state: EditorState) => computeRemoteCodeBlockCursors(
    state,
    options.awareness,
    options.doc,
    options.fragment,
    options.cursorStateField,
    options.awarenessStateFilter,
    options.activityTracker
      ? (clientId) => options.activityTracker!.isLabelVisible(clientId)
      : undefined,
  );

  return new Plugin<readonly CodeBlockRemoteCursor[]>({
    key: codeBlockRemoteCursorsPluginKey,
    state: {
      init(_config, state) {
        return readCursors(state);
      },
      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(codeBlockRemoteCursorsPluginKey) as
          | readonly CodeBlockRemoteCursor[]
          | undefined;
        if (meta) {
          return sameCodeBlockCursors(prev, meta) ? prev : meta;
        }
        if (tr.docChanged) {
          const next = readCursors(newState);
          return sameCodeBlockCursors(prev, next) ? prev : next;
        }
        return prev;
      },
    },
    view(editorView) {
      options.onAttachView?.(editorView);

      const syncLocalNestedCursor = () => {
        if (editorView.isDestroyed || !isFocusInsideNestedEditor(editorView)) return;
        const syncState = ySyncPluginKey.getState(editorView.state) as
          | { type?: Y.XmlFragment; binding?: { mapping?: Map<Y.AbstractType<unknown>, unknown> } }
          | undefined;
        if (!syncState?.type || !syncState.binding?.mapping) return;
        const { selection } = editorView.state;
        try {
          const anchor = absolutePositionToRelativePosition(
            selection.anchor,
            syncState.type,
            syncState.binding.mapping as never,
          );
          const head = absolutePositionToRelativePosition(
            selection.head,
            syncState.type,
            syncState.binding.mapping as never,
          );
          const current = (options.awareness.getLocalState() ?? {}) as Record<string, unknown>;
          const existing = current[options.cursorStateField] as
            | { anchor?: unknown; head?: unknown }
            | null
            | undefined;
          if (
            !existing?.anchor
            || !existing?.head
            || !Y.compareRelativePositions(Y.createRelativePositionFromJSON(existing.anchor), anchor)
            || !Y.compareRelativePositions(Y.createRelativePositionFromJSON(existing.head), head)
          ) {
            options.awareness.setLocalStateField(options.cursorStateField, { anchor, head });
          }
        } catch {
          // Ignore transient positions while a code block is mounting/unmounting.
        }
      };

      const syncFromAwareness = () => {
        if (editorView.isDestroyed || editorView.composing) return;
        const next = readCursors(editorView.state);
        const prev = codeBlockRemoteCursorsPluginKey.getState(editorView.state) ?? [];
        if (sameCodeBlockCursors(prev, next)) return;

        const tr = setMarkdownEditorSilentViewTransaction(
          editorView.state.tr
            .setMeta(codeBlockRemoteCursorsPluginKey, next)
            .setMeta("addToHistory", false),
        );
        editorView.dispatch(tr);
      };

      const handleFocusOut = (event: FocusEvent) => {
        const nextFocus = event.relatedTarget as Node | null;
        if (nextFocus && editorView.dom.contains(nextFocus)) {
          return;
        }
        const current = (options.awareness.getLocalState() ?? {}) as Record<string, unknown>;
        if (current[options.cursorStateField] != null) {
          options.awareness.setLocalStateField(options.cursorStateField, null);
        }
      };

      const unsubscribeActivity = options.activityTracker?.subscribe(syncFromAwareness);
      options.awareness.on("change", syncFromAwareness);
      editorView.dom.addEventListener("focusin", syncLocalNestedCursor);
      editorView.dom.addEventListener("focusout", handleFocusOut);
      return {
        update() {
          syncLocalNestedCursor();
        },
        destroy() {
          options.onAttachView?.(null);
          unsubscribeActivity?.();
          options.awareness.off("change", syncFromAwareness);
          editorView.dom.removeEventListener("focusin", syncLocalNestedCursor);
          editorView.dom.removeEventListener("focusout", handleFocusOut);
        },
      };
    },
  });
}

/**
 * Seed a Yjs XmlFragment from Markdown using a Markora codec (from an editor
 * or extension context). By default this is a safe no-op if the fragment
 * already has content; pass `force: true` to replace existing content.
 */
export function seedYDocFromMarkdown(
  codec: MarkdownEditorCodec,
  target: Y.Doc | Y.XmlFragment,
  markdown: string,
  options?: Readonly<{ field?: string; force?: boolean }>,
): boolean {
  const fragment = target instanceof Y.XmlFragment
    ? target
    : target.getXmlFragment(options?.field ?? DEFAULT_FIELD_NAME);
  const yDoc = fragment.doc;
  if (!yDoc) {
    throw new TypeError("Target Y.XmlFragment must be attached to a Y.Doc.");
  }

  if (fragment.length > 0 && !options?.force) {
    return false;
  }

  const parsed = codec.parse(markdown);
  if (!parsed) {
    return false;
  }

  yDoc.transact(() => {
    if (fragment.length > 0) {
      fragment.delete(0, fragment.length);
    }
    prosemirrorToYXmlFragment(parsed, fragment);
  }, SEED_ORIGIN);

  return true;
}

/**
 * Serialize a shared Y.XmlFragment directly to canonical Markora Markdown
 * using a Markora codec (useful for server-side snapshots or persistence).
 */
export function yFragmentToMarkdown(
  codec: MarkdownEditorCodec,
  target: Y.Doc | Y.XmlFragment,
  options?: Readonly<{ field?: string }>,
): string {
  const fragment = target instanceof Y.XmlFragment
    ? target
    : target.getXmlFragment(options?.field ?? DEFAULT_FIELD_NAME);
  if (fragment.length === 0) {
    return "";
  }
  const root = yXmlFragmentToProseMirrorRootNode(fragment, codec.schema);
  return codec.serialize(root);
}

/**
 * Create a Markora collaborative (CRDT) editing extension powered by Yjs and
 * y-prosemirror. Transport-agnostic: pair with `y-websocket`, Hocuspocus,
 * `y-webrtc`, `createBroadcastChannelSync`, or any custom Yjs update transport.
 */
export function createCollabExtension(options: CollabExtensionOptions) {
  const { doc: yDoc, fragment } = resolveFragment(options);
  const awareness = options.awareness;
  const cursorStateField = options.cursorStateField ?? DEFAULT_CURSOR_STATE_FIELD;
  const undoConfig = options.undo === false
    ? null
    : isPlainObject(options.undo)
      ? options.undo
      : {};
  const cursorConfig = options.cursors === false || !awareness
    ? null
    : isPlainObject(options.cursors)
      ? options.cursors
      : {};
  const labelBehavior: CollabCursorLabelBehavior = cursorConfig?.labelBehavior ?? "auto";
  const labelFadeDelayMs = typeof cursorConfig?.labelFadeDelayMs === "number"
    && Number.isFinite(cursorConfig.labelFadeDelayMs)
    && cursorConfig.labelFadeDelayMs >= 0
    ? cursorConfig.labelFadeDelayMs
    : DEFAULT_LABEL_FADE_DELAY_MS;
  let autoAssignedColor = Boolean(options.user && !(options.user.color && options.user.color.trim()));
  let currentUser: CollabUser | null = options.user
    ? normalizeUser(
        options.user,
        yDoc.clientID,
        awareness
          ? readPeers(awareness, yDoc.clientID, cursorStateField).map((p) => p.user.color)
          : undefined,
      )
    : null;

  return defineMarkdownEditorExtension({
    name: "markora-collab",
    version: MARKORA_VERSION,
    compatibility: { extensionApi: "^1.5.0", markora: "^0.1.0" },
    createRuntime({ codec, getState, ids, ownerDocument, runCommand }) {
      const ySyncId = ids.qualify("y-sync");
      let synced = false;

      if (options.initialMarkdown !== undefined && fragment.length === 0) {
        seedYDocFromMarkdown(codec, fragment, options.initialMarkdown, { force: false });
      }

      if (awareness && currentUser) {
        awareness.setLocalStateField("user", currentUser);
      }

      const undoCmd: Command = (state, dispatch, view) => (
        Boolean(undoConfig && !view?.composing && yUndoCommand(state, dispatch, view))
      );
      const redoCmd: Command = (state, dispatch, view) => (
        Boolean(undoConfig && !view?.composing && yRedoCommand(state, dispatch, view))
      );

      const plugins: MarkdownEditorPluginContributionFactory<undefined>[] = [{
        id: "y-sync",
        create: () => ySyncPlugin(fragment, {
          onFirstRender: () => {
            synced = true;
            options.onFirstRender?.();
          },
        }) as ProseMirrorPlugin,
      }];

      let activityTracker: CursorActivityTracker | null = null;
      let hostDomForCursors: HTMLElement | null = null;

      if (awareness && cursorConfig) {
        let activeViewForCursor: { dom: HTMLElement; hasFocus(): boolean } | null = null;
        activityTracker = createCursorActivityTracker({
          awareness,
          localClientId: yDoc.clientID,
          cursorStateField,
          labelBehavior,
          labelFadeDelayMs,
          getHostDom: () => hostDomForCursors ?? activeViewForCursor?.dom ?? null,
        });
        // Guard yCursorPlugin against clearing local cursor awareness when focus
        // moves from outer `.ProseMirror` into an embedded CodeMirror code block
        // (ProseMirror's `view.hasFocus()` checks strict `activeElement === view.dom`).
        const guardedAwareness = new Proxy(awareness, {
          get(target, prop, receiver) {
            if (prop === "setLocalStateField") {
              return (field: string, value: unknown) => {
                if (
                  field === cursorStateField
                  && value === null
                  && activeViewForCursor
                  && isFocusInsideNestedEditor(activeViewForCursor)
                ) {
                  return;
                }
                return target.setLocalStateField(field, value);
              };
            }
            const value = Reflect.get(target, prop, receiver);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
        const yCursorId = ids.qualify("y-cursor");

        plugins.push({
          id: "y-cursor",
          after: [ySyncId],
          create: () => yCursorPlugin(
            guardedAwareness,
            {
              ...(cursorConfig.awarenessStateFilter
                ? { awarenessStateFilter: cursorConfig.awarenessStateFilter }
                : {}),
              cursorBuilder: (rawUser: unknown, clientId: number) => {
                const user = extractUserFromAwarenessState({ user: rawUser }, clientId) ?? {
                  name: "",
                  color: pickCollabColor(clientId),
                };
                if (cursorConfig.renderCursor) {
                  return cursorConfig.renderCursor(user, clientId);
                }
                const labelVisible = activityTracker
                  ? activityTracker.isLabelVisible(clientId)
                  : true;
                return buildDefaultCursorElement(ownerDocument, user, clientId, labelVisible);
              },
              selectionBuilder: (rawUser: unknown, clientId: number) => {
                const user = extractUserFromAwarenessState({ user: rawUser }, clientId);
                if (user?.colorLight) {
                  return {
                    class: "ProseMirror-yjs-selection",
                    style: `background-color: ${user.colorLight};`,
                  };
                }
                const color = user?.color ?? pickCollabColor(clientId);
                return {
                  ...defaultSelectionBuilder({ color }),
                  style: `background-color: color-mix(in srgb, ${color} 24%, transparent);`,
                };
              },
            },
            cursorStateField,
          ) as ProseMirrorPlugin,
        });

        if (cursorConfig.showCodeBlockCursors !== false) {
          plugins.push({
            id: "code-block-cursors",
            after: [ySyncId, yCursorId],
            create: () => createCodeBlockCursorSyncPlugin({
              awareness,
              doc: yDoc,
              fragment,
              cursorStateField,
              awarenessStateFilter: cursorConfig.awarenessStateFilter,
              activityTracker: activityTracker ?? undefined,
              onAttachView: (v) => {
                activeViewForCursor = v;
                if (v) hostDomForCursors = v.dom;
              },
            }),
          });
        }
      }

      if (undoConfig) {
        plugins.push({
          id: "y-undo",
          after: [ySyncId],
          create: () => {
            const plugin = yUndoPlugin({
              ...(undoConfig.protectedNodes
                ? { protectedNodes: new Set(undoConfig.protectedNodes) }
                : {}),
              ...(undoConfig.trackedOrigins
                ? { trackedOrigins: [...undoConfig.trackedOrigins] }
                : {}),
            });
            if (typeof undoConfig.captureTimeout === "number") {
              const originalInit = plugin.spec.state?.init;
              if (originalInit && plugin.spec.state) {
                plugin.spec.state.init = (config, state) => {
                  const undoState = originalInit(config, state);
                  if (undoState?.undoManager) {
                    undoState.undoManager.captureTimeout = undoConfig.captureTimeout!;
                  }
                  return undoState;
                };
              }
            }
            return plugin as ProseMirrorPlugin;
          },
        });
      }

      const commands: CollabCommands = {
        setUser(nextUser) {
          autoAssignedColor = !(nextUser.color && nextUser.color.trim());
          const normalized = normalizeUser(
            nextUser,
            yDoc.clientID,
            awareness
              ? readPeers(awareness, yDoc.clientID, cursorStateField).map((p) => p.user.color)
              : undefined,
          );
          currentUser = normalized;
          awareness?.setLocalStateField("user", normalized);
          return true;
        },
        seedFromMarkdown(markdown, seedOptions) {
          return seedYDocFromMarkdown(codec, fragment, markdown, {
            force: seedOptions?.force ?? false,
          });
        },
        undo() {
          return runCommand(undoCmd);
        },
        redo() {
          return runCommand(redoCmd);
        },
        stopCapturing() {
          const undoState = yUndoPluginKey.getState(getState());
          if (!undoState?.undoManager) return false;
          undoState.undoManager.stopCapturing();
          return true;
        },
      };

      const state: CollabState = {
        getPeers: () => readPeers(awareness, yDoc.clientID, cursorStateField),
        getUser: () => currentUser,
        getClientId: () => yDoc.clientID,
        canUndo: () => Boolean(
          undoConfig && yUndoPluginKey.getState(getState())?.undoManager?.canUndo(),
        ),
        canRedo: () => Boolean(
          undoConfig && yUndoPluginKey.getState(getState())?.undoManager?.canRedo(),
        ),
        isSynced: () => synced,
      };

      return {
        commands,
        state,
        plugins,
        history: {
          undo: undoCmd,
          redo: redoCmd,
          preservePluginsOnReset: true,
          classifyRemoteTransaction(transaction) {
            const syncMeta = transaction.getMeta(ySyncPluginKey) as
              | { isChangeOrigin?: boolean }
              | undefined;
            if (syncMeta?.isChangeOrigin) {
              return "extension:markora-collab";
            }
            return undefined;
          },
        },
        setup({ lifecycle, view }) {
          hostDomForCursors = view.dom;
          if (!awareness) return;

          activityTracker?.syncFromAwareness();

          const resolveAutoColorCollision = (peers: readonly CollabPeer[]) => {
            if (!autoAssignedColor || !currentUser) return;
            const myColor = currentUser.color.toLowerCase();
            // Deterministic tie-breaker: only the higher clientID steps forward
            // so concurrent peers never ping-pong.
            const hasLowerClientConflict = peers.some(
              (peer) => peer.clientId < yDoc.clientID && peer.user.color.toLowerCase() === myColor,
            );
            if (!hasLowerClientConflict) return;
            const taken = peers.map((peer) => peer.user.color);
            const nextColor = pickCollabColor(
              currentUser.id || currentUser.name || yDoc.clientID,
              taken,
            );
            if (nextColor.toLowerCase() !== myColor) {
              currentUser = Object.freeze({ ...currentUser, color: nextColor });
              awareness.setLocalStateField("user", currentUser);
            }
          };

          let lastPeers = readPeers(awareness, yDoc.clientID, cursorStateField);
          resolveAutoColorCollision(lastPeers);
          if (options.onPeersChange && lastPeers.length > 0) {
            options.onPeersChange(lastPeers);
          }

          const handleAwarenessChange = () => {
            activityTracker?.syncFromAwareness();
            const nextPeers = readPeers(awareness, yDoc.clientID, cursorStateField);
            resolveAutoColorCollision(nextPeers);
            if (!options.onPeersChange) return;
            if (!samePeers(lastPeers, nextPeers)) {
              lastPeers = nextPeers;
              options.onPeersChange(nextPeers);
            }
          };

          awareness.on("change", handleAwarenessChange);

          // Keep remote cursor coordinates fresh inside code blocks on mount.
          const ensureInitialCursors = () => {
            if (view.isDestroyed || !cursorConfig || cursorConfig.showCodeBlockCursors === false) {
              return;
            }
            const next = computeRemoteCodeBlockCursors(
              view.state,
              awareness,
              yDoc,
              fragment,
              cursorStateField,
              cursorConfig.awarenessStateFilter,
              activityTracker
                ? (clientId) => activityTracker!.isLabelVisible(clientId)
                : undefined,
            );
            if (next.length > 0) {
              const tr = setMarkdownEditorSilentViewTransaction(
                view.state.tr
                  .setMeta(codeBlockRemoteCursorsPluginKey, next)
                  .setMeta("addToHistory", false),
              );
              view.dispatch(tr);
            }
          };
          ensureInitialCursors();

          lifecycle.addCleanup(() => {
            hostDomForCursors = null;
            activityTracker?.destroy();
            awareness.off("change", handleAwarenessChange);
            try {
              awareness.setLocalStateField(cursorStateField, null);
            } catch {
              // Host may have already destroyed awareness before editor teardown.
            }
          });
        },
      } satisfies MarkdownEditorExtensionRuntime<
        undefined,
        CollabCommands,
        CollabState
      >;
    },
  });
}

// ---------------------------------------------------------------------------
// Built-in local BroadcastChannel / in-memory sync transport
// ---------------------------------------------------------------------------

type SyncMessage =
  | { type: "sync-request"; sender: number; stateVector: Uint8Array }
  | { type: "doc-update"; sender: number; update: Uint8Array }
  | { type: "awareness-update"; sender: number; update: Uint8Array };

const localChannelRegistry = new Map<string, Set<(message: SyncMessage) => void>>();
const BROADCAST_ORIGIN = Symbol("markora-collab-broadcast");

/**
 * Connect a Y.Doc + optional Awareness to a local `BroadcastChannel` room
 * (synchronizing multiple Markora editors across browser tabs or side-by-side
 * within the same page, with an automatic in-process fallback when
 * `BroadcastChannel` is unavailable).
 */
export function createBroadcastChannelSync(
  doc: Y.Doc,
  awareness: Awareness | undefined,
  channelName: string,
): BroadcastChannelSyncHandle {
  if (typeof channelName !== "string" || !channelName.trim()) {
    throw new TypeError("Broadcast channel name must be a non-empty string.");
  }

  let destroyed = false;
  const senderId = doc.clientID;
  const useNativeBroadcast = typeof BroadcastChannel === "function";
  const bc = useNativeBroadcast ? new BroadcastChannel(channelName) : null;

  let localPeers = localChannelRegistry.get(channelName);
  if (!localPeers) {
    localPeers = new Set();
    localChannelRegistry.set(channelName, localPeers);
  }

  const handleMessage = (message: SyncMessage) => {
    if (destroyed || !message || message.sender === senderId) return;

    if (message.type === "doc-update") {
      Y.applyUpdate(doc, message.update, BROADCAST_ORIGIN);
    } else if (message.type === "sync-request") {
      const diff = Y.encodeStateAsUpdate(doc, message.stateVector);
      if (diff.byteLength > 2) {
        post({ type: "doc-update", sender: senderId, update: diff });
      }
      if (awareness) {
        const localState = awareness.getLocalState();
        if (localState) {
          post({
            type: "awareness-update",
            sender: senderId,
            update: encodeAwarenessUpdate(awareness, [doc.clientID]),
          });
        }
      }
    } else if (message.type === "awareness-update" && awareness) {
      applyAwarenessUpdate(awareness, message.update, BROADCAST_ORIGIN);
    }
  };

  const post = (message: SyncMessage) => {
    if (destroyed) return;
    if (bc) {
      bc.postMessage(message);
    } else {
      for (const listener of [...(localChannelRegistry.get(channelName) ?? [])]) {
        if (listener !== handleMessage) {
          listener(message);
        }
      }
    }
  };

  if (bc) {
    bc.addEventListener("message", (event) => {
      handleMessage(event.data as SyncMessage);
    });
  } else {
    localPeers.add(handleMessage);
  }

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === BROADCAST_ORIGIN) return;
    post({ type: "doc-update", sender: senderId, update });
  };

  const onAwarenessUpdate = (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (!awareness || origin === BROADCAST_ORIGIN) return;
    const changedClients = [...changes.added, ...changes.updated, ...changes.removed];
    if (changedClients.length === 0) return;
    post({
      type: "awareness-update",
      sender: senderId,
      update: encodeAwarenessUpdate(awareness, changedClients),
    });
  };

  doc.on("update", onDocUpdate);
  awareness?.on("update", onAwarenessUpdate);

  // Ask existing peers for missing updates and announce our own state.
  post({
    type: "sync-request",
    sender: senderId,
    stateVector: Y.encodeStateVector(doc),
  });
  const fullUpdate = Y.encodeStateAsUpdate(doc);
  if (fullUpdate.byteLength > 2) {
    post({ type: "doc-update", sender: senderId, update: fullUpdate });
  }
  if (awareness && awareness.getLocalState()) {
    post({
      type: "awareness-update",
      sender: senderId,
      update: encodeAwarenessUpdate(awareness, [doc.clientID]),
    });
  }

  const teardown = () => {
    if (destroyed) return;
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", handleUnload);
      window.removeEventListener("beforeunload", handleUnload);
    }
    doc.off("update", onDocUpdate);
    if (awareness) {
      removeAwarenessStates(awareness, [doc.clientID], "local");
      awareness.off("update", onAwarenessUpdate);
    }
    destroyed = true;
    if (bc) {
      bc.close();
    } else {
      const set = localChannelRegistry.get(channelName);
      set?.delete(handleMessage);
      if (set && set.size === 0) {
        localChannelRegistry.delete(channelName);
      }
    }
  };

  const handleUnload = () => {
    teardown();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", handleUnload);
    window.addEventListener("beforeunload", handleUnload);
  }

  return Object.freeze({
    destroy: teardown,
  });
}

// ---------------------------------------------------------------------------
// Standard Yjs WebSocket sync transport (`y-protocols` binary framing)
// ---------------------------------------------------------------------------

const WS_MSG_SYNC = 0;
const WS_MSG_AWARENESS = 1;
const WS_ORIGIN = Symbol("markora-collab-websocket");

/**
 * Connect a Y.Doc + optional Awareness to a standard Yjs WebSocket room
 * endpoint (compatible with `@markora/collab-server`, `y-websocket`, and any
 * server speaking `y-protocols` binary framing).
 */
export function createWebSocketSync(
  doc: Y.Doc,
  awareness: Awareness | undefined,
  url: string,
  options: WebSocketSyncOptions = {},
): WebSocketSyncHandle {
  if (typeof url !== "string" || !url.trim()) {
    throw new TypeError("WebSocket sync URL must be a non-empty string.");
  }

  const WebSocketCtor = options.WebSocket ?? globalThis.WebSocket;
  if (typeof WebSocketCtor !== "function") {
    throw new Error("WebSocket is not available in this environment.");
  }

  const minDelay = Math.max(50, options.reconnectMinDelayMs ?? 500);
  const maxDelay = Math.max(minDelay, options.reconnectMaxDelayMs ?? 10_000);

  let destroyed = false;
  let status: WebSocketSyncStatus = "disconnected";
  let synced = false;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let ws: WebSocket | null = null;

  const setStatus = (next: WebSocketSyncStatus) => {
    if (status === next) return;
    status = next;
    options.onStatusChange?.(next);
  };

  const setSynced = (next: boolean) => {
    if (synced === next) return;
    synced = next;
    options.onSynced?.(next);
  };

  const sendBinary = (payload: Uint8Array) => {
    if (!ws || ws.readyState !== 1 /* WebSocket.OPEN */) return;
    try {
      ws.send(payload);
    } catch {
      // Close handler will trigger reconnect.
    }
  };

  const handleBinaryPayload = (data: Uint8Array) => {
    if (destroyed || data.byteLength === 0) return;
    try {
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === WS_MSG_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, WS_MSG_SYNC);
        const syncType = syncProtocol.readSyncMessage(decoder, encoder, doc, WS_ORIGIN);
        if (encoding.length(encoder) > 1) {
          sendBinary(encoding.toUint8Array(encoder));
        }
        if (syncType === syncProtocol.messageYjsSyncStep2) {
          setSynced(true);
        }
      } else if (messageType === WS_MSG_AWARENESS && awareness) {
        applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), WS_ORIGIN);
      }
    } catch {
      // Ignore malformed frames without disrupting the editor.
    }
  };

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (destroyed || origin === WS_ORIGIN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, WS_MSG_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    sendBinary(encoding.toUint8Array(encoder));
  };

  const onAwarenessUpdate = (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (destroyed || !awareness || origin === WS_ORIGIN) return;
    const changed = [...changes.added, ...changes.updated, ...changes.removed];
    if (changed.length === 0) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, WS_MSG_AWARENESS);
    encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, changed));
    sendBinary(encoding.toUint8Array(encoder));
  };

  doc.on("update", onDocUpdate);
  awareness?.on("update", onAwarenessUpdate);

  const scheduleReconnect = () => {
    if (destroyed || reconnectTimer !== null) return;
    const baseDelay = Math.min(maxDelay, minDelay * (2 ** Math.min(reconnectAttempt, 6)));
    const jitter = Math.round(baseDelay * 0.2 * Math.random());
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, baseDelay + jitter);
  };

  const connect = () => {
    if (destroyed) return;
    setStatus("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocketCtor(url);
    } catch {
      setStatus("disconnected");
      scheduleReconnect();
      return;
    }
    ws = socket;
    socket.binaryType = "arraybuffer";

    socket.addEventListener("open", () => {
      if (destroyed || ws !== socket) {
        try { socket.close(); } catch { /* ignore */ }
        return;
      }
      reconnectAttempt = 0;
      setStatus("connected");

      const syncEnc = encoding.createEncoder();
      encoding.writeVarUint(syncEnc, WS_MSG_SYNC);
      syncProtocol.writeSyncStep1(syncEnc, doc);
      sendBinary(encoding.toUint8Array(syncEnc));

      if (awareness && awareness.getLocalState() !== null) {
        const awEnc = encoding.createEncoder();
        encoding.writeVarUint(awEnc, WS_MSG_AWARENESS);
        encoding.writeVarUint8Array(awEnc, encodeAwarenessUpdate(awareness, [doc.clientID]));
        sendBinary(encoding.toUint8Array(awEnc));
      }
    });

    socket.addEventListener("message", (event: MessageEvent) => {
      if (destroyed || ws !== socket) return;
      const raw = event.data;
      if (raw instanceof ArrayBuffer) {
        handleBinaryPayload(new Uint8Array(raw));
      } else if (ArrayBuffer.isView(raw)) {
        handleBinaryPayload(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
      } else if (typeof Blob !== "undefined" && raw instanceof Blob) {
        void raw.arrayBuffer().then((buf) => handleBinaryPayload(new Uint8Array(buf)));
      }
    });

    const handleCloseOrError = () => {
      if (ws !== socket) return;
      ws = null;
      setSynced(false);
      setStatus("disconnected");
      if (awareness && !destroyed) {
        const remoteIds = [...awareness.getStates().keys()].filter((id) => id !== doc.clientID);
        if (remoteIds.length > 0) {
          removeAwarenessStates(awareness, remoteIds, WS_ORIGIN);
        }
      }
      if (!destroyed) {
        scheduleReconnect();
      }
    };

    socket.addEventListener("close", handleCloseOrError);
    socket.addEventListener("error", () => {
      // Browser fires `close` right after `error`; ensure socket closes cleanly.
      if (socket.readyState === 0 || socket.readyState === 1) {
        try { socket.close(); } catch { /* ignore */ }
      }
    });
  };

  const teardown = () => {
    if (destroyed) return;
    destroyed = true;
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", handleUnload);
      window.removeEventListener("beforeunload", handleUnload);
    }
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    doc.off("update", onDocUpdate);
    if (awareness) {
      try {
        removeAwarenessStates(awareness, [doc.clientID], "local");
      } catch {
        // Awareness may already be destroyed.
      }
      awareness.off("update", onAwarenessUpdate);
    }
    if (ws) {
      const active = ws;
      ws = null;
      try {
        active.close(1000, "Client disconnected");
      } catch {
        // ignore
      }
    }
    setSynced(false);
    setStatus("disconnected");
  };

  const handleUnload = () => {
    teardown();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", handleUnload);
    window.addEventListener("beforeunload", handleUnload);
  }

  connect();

  return Object.freeze({
    destroy: teardown,
    getStatus: () => status,
    isSynced: () => synced,
  });
}

export { Awareness, Y };
