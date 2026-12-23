import type { Awareness } from "y-protocols/awareness";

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

const SAFE_HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const SAFE_RGB_RE = /^rgba?\(\s*(?:\d+(?:\.\d+)?%?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%?)(?:\s*(?:,|\/)\s*(?:\d+(?:\.\d+)?%?|\.\d+))?\s*\)$/i;
const SAFE_HSL_RE = /^hsla?\(\s*(?:\d+(?:\.\d+)?(?:deg)?)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%)(?:\s*,\s*|\s+)(?:\d+(?:\.\d+)?%)(?:\s*(?:,|\/)\s*(?:\d+(?:\.\d+)?%?|\.\d+))?\s*\)$/i;

/**
 * Validate a CSS color value before writing it into inline styles so untrusted
 * remote awareness payloads can never inject arbitrary CSS declarations.
 */
export function sanitizeCollabColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (SAFE_HEX_RE.test(trimmed) || SAFE_RGB_RE.test(trimmed) || SAFE_HSL_RE.test(trimmed)) {
    return trimmed;
  }
  return null;
}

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
  const safe = sanitizeCollabColor(color);
  if (!safe) return null;
  const trimmed = safe.toLowerCase();

  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16);
      const g = Number.parseInt(hex[1]! + hex[1]!, 16);
      const b = Number.parseInt(hex[2]! + hex[2]!, 16);
      return [r, g, b];
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      return [r, g, b];
    }
    return null;
  }

  const rgbMatch = trimmed.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)(%)?\s*[,\s]\s*(\d+(?:\.\d+)?)(%)?\s*[,\s]\s*(\d+(?:\.\d+)?)(%)?/,
  );
  if (rgbMatch) {
    const r = Number(rgbMatch[1]) * (rgbMatch[2] ? 2.55 : 1);
    const g = Number(rgbMatch[3]) * (rgbMatch[4] ? 2.55 : 1);
    const b = Number(rgbMatch[5]) * (rgbMatch[6] ? 2.55 : 1);
    return [
      Math.max(0, Math.min(255, r)),
      Math.max(0, Math.min(255, g)),
      Math.max(0, Math.min(255, b)),
    ];
  }

  const hslMatch = trimmed.match(
    /^hsla?\(\s*(\d+(?:\.\d+)?)(?:deg)?\s*[,\s]\s*(\d+(?:\.\d+)?)%\s*[,\s]\s*(\d+(?:\.\d+)?)%/,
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

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function normalizeUser(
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
  const safeColor = sanitizeCollabColor(user.color);
  const color = safeColor ?? pickCollabColor(user.id || user.name || fallbackSeed, usedColors);
  const safeColorLight = sanitizeCollabColor(user.colorLight);
  return Object.freeze({
    name: user.name,
    color,
    ...(safeColorLight ? { colorLight: safeColorLight } : {}),
    ...(typeof user.avatar === "string" ? { avatar: user.avatar } : {}),
    ...(typeof user.id === "string" ? { id: user.id } : {}),
  });
}

export function extractUserFromAwarenessState(
  rawState: unknown,
  clientId: number,
): CollabUser | null {
  if (!rawState || typeof rawState !== "object") return null;
  const rawUser = (rawState as Record<string, unknown>).user;
  if (!rawUser || typeof rawUser !== "object") return null;
  const candidate = rawUser as Record<string, unknown>;
  const name = typeof candidate.name === "string" ? candidate.name : "";
  const id = typeof candidate.id === "string" ? candidate.id : undefined;
  const color = sanitizeCollabColor(candidate.color)
    ?? pickCollabColor(id || name || clientId);
  const safeColorLight = sanitizeCollabColor(candidate.colorLight);
  return Object.freeze({
    name,
    color,
    ...(safeColorLight ? { colorLight: safeColorLight } : {}),
    ...(typeof candidate.avatar === "string" ? { avatar: candidate.avatar } : {}),
    ...(id !== undefined ? { id } : {}),
  });
}

export function readPeers(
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

export function samePeers(left: readonly CollabPeer[], right: readonly CollabPeer[]): boolean {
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
