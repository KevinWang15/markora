import type { DocumentOutlineItem } from "./document";
import { isMarkdownPath } from "./markdownPath";

export type ClassifiedMarkdownLink =
  | Readonly<{ kind: "heading"; fragment: string }>
  | Readonly<{ kind: "localMarkdown"; filePath: string; fragment: string | null; displayName: string }>
  | Readonly<{ kind: "external"; url: string }>;

/** Generate a GitHub/Typora-compatible slug from a heading's plain text. */
export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

/** Find the outline entry (and its index) matching a URL `#fragment`. */
export function findHeadingByFragment(
  outline: readonly DocumentOutlineItem[],
  rawFragment: string,
): Readonly<{ item: DocumentOutlineItem; index: number }> | null {
  let decoded = rawFragment.replace(/^#/u, "").trim();
  if (!decoded) return null;
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep raw fragment if not valid percent-encoding.
  }
  const target = slugifyHeading(decoded);
  if (!target) return null;

  const counts = new Map<string, number>();
  for (let index = 0; index < outline.length; index += 1) {
    const item = outline[index];
    const base = slugifyHeading(item.text);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    const suffixed = seen === 0 ? base : `${base}-${seen}`;
    if (suffixed === target || (seen === 0 && base === target)) {
      return { item, index };
    }
  }

  // Fallback: match case-insensitive plain heading text directly.
  const lower = decoded.toLowerCase();
  const directIdx = outline.findIndex((item) => item.text.trim().toLowerCase() === lower);
  return directIdx >= 0 ? { item: outline[directIdx], index: directIdx } : null;
}

function splitUrlAndFragment(raw: string): Readonly<{ pathPart: string; fragment: string | null }> {
  const hashIndex = raw.indexOf("#");
  if (hashIndex < 0) return { pathPart: raw, fragment: null };
  const fragment = raw.slice(hashIndex + 1).trim();
  return {
    pathPart: raw.slice(0, hashIndex),
    fragment: fragment || null,
  };
}

function decodePathSegments(rawPath: string): string {
  return rawPath
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}

function normalizePosix(segments: readonly string[]): string[] {
  const out: string[] = [];
  for (const part of segments) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (out.length > 0) out.pop();
    } else {
      out.push(part);
    }
  }
  return out;
}

function isWindowsPath(value: string): boolean {
  return /^[A-Za-z]:[\\/]/u.test(value) || value.startsWith("\\\\");
}

function parentDirOf(filePath: string): string {
  const normalized = filePath.replace(/\\/gu, "/");
  const slash = normalized.lastIndexOf("/");
  if (slash < 0) return "";
  if (slash === 0) return "/";
  const dir = normalized.slice(0, slash);
  if (/^[A-Za-z]:$/u.test(dir)) return `${dir}\\`;
  return isWindowsPath(filePath) ? dir.replace(/\//gu, "\\") : dir;
}

/** Resolve a relative path against a local POSIX or Windows base directory. */
export function resolveRelativeFilePath(baseDir: string, relativeRaw: string): string {
  const decodedRel = decodePathSegments(relativeRaw.replace(/\\/gu, "/"));

  if (isWindowsPath(decodedRel)) {
    return decodedRel.replace(/\//gu, "\\");
  }
  if (decodedRel.startsWith("/") && !decodedRel.startsWith("//")) {
    return decodedRel;
  }

  const win = isWindowsPath(baseDir);
  if (win) {
    const driveMatch = baseDir.match(/^([A-Za-z]:)[\\/]?(.*)$/u);
    if (driveMatch) {
      const drive = driveMatch[1];
      const baseParts = driveMatch[2].replace(/\\/gu, "/").split("/");
      const relParts = decodedRel.split("/");
      const resolved = normalizePosix([...baseParts, ...relParts]);
      return `${drive}\\${resolved.join("\\")}`;
    }
  }

  const baseParts = baseDir.replace(/\\/gu, "/").split("/");
  const relParts = decodedRel.split("/");
  const resolved = normalizePosix([...baseParts, ...relParts]);
  return `/${resolved.join("/")}`;
}

function fileUrlToLocalPath(fileUrl: string): string | null {
  try {
    const parsed = new URL(fileUrl);
    if (parsed.protocol !== "file:") return null;
    const decoded = decodePathSegments(parsed.pathname);
    if (/^\/[A-Za-z]:\//u.test(decoded)) {
      return decoded.slice(1).replace(/\//gu, "\\");
    }
    if (parsed.hostname && parsed.hostname !== "localhost") {
      return `\\\\${parsed.hostname}${decoded.replace(/\//gu, "\\")}`;
    }
    return decoded;
  } catch {
    return null;
  }
}

function basenameDisplay(filePath: string): string {
  const normalized = filePath.replace(/\\/gu, "/");
  const slash = normalized.lastIndexOf("/");
  return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

/**
 * Classify a clicked Markdown link into a same-document heading jump, a local
 * Markdown document navigation, or an external URL.
 */
export function classifyMarkdownLink(
  storedUrl: string,
  resolvedUrl: string,
  currentDocumentPath: string | null,
  workspaceRootPath: string | null,
): ClassifiedMarkdownLink {
  const trimmed = storedUrl.trim();
  if (!trimmed) return { kind: "external", url: resolvedUrl };

  // 1. Same-document heading anchor (#overview).
  if (trimmed.startsWith("#")) {
    return { kind: "heading", fragment: trimmed.slice(1) };
  }

  // 2. Explicit external protocol (http, https, mailto, tel).
  if (/^(?:https?|mailto|tel):/iu.test(trimmed)) {
    return { kind: "external", url: resolvedUrl || trimmed };
  }

  const { pathPart, fragment } = splitUrlAndFragment(trimmed);
  // Strip optional query string when resolving local files.
  const cleanPathPart = pathPart.split("?")[0] ?? "";

  // 3. Explicit file:// URL pointing to a Markdown file.
  if (/^file:/iu.test(cleanPathPart)) {
    const localPath = fileUrlToLocalPath(cleanPathPart);
    if (localPath && isMarkdownPath(localPath)) {
      return {
        kind: "localMarkdown",
        filePath: localPath,
        fragment,
        displayName: basenameDisplay(localPath),
      };
    }
    return { kind: "external", url: resolvedUrl || trimmed };
  }

  // 4. Direct local path or relative path to a Markdown file (e.g. ./guide.md, notes/plan.md#step-1).
  if (cleanPathPart && !/^[a-z][a-z\d+.-]*:/iu.test(cleanPathPart)) {
    const isDirectAbs = isWindowsPath(cleanPathPart) || (cleanPathPart.startsWith("/") && !cleanPathPart.startsWith("//"));
    const baseDir = currentDocumentPath ? parentDirOf(currentDocumentPath) : workspaceRootPath;
    if (isDirectAbs || baseDir) {
      const targetPath = isDirectAbs
        ? (isWindowsPath(cleanPathPart) ? decodePathSegments(cleanPathPart.replace(/\\/gu, "/")).replace(/\//gu, "\\") : decodePathSegments(cleanPathPart))
        : resolveRelativeFilePath(baseDir!, cleanPathPart);
      if (isMarkdownPath(targetPath)) {
        return {
          kind: "localMarkdown",
          filePath: targetPath,
          fragment,
          displayName: basenameDisplay(targetPath),
        };
      }
    }
  }

  return { kind: "external", url: resolvedUrl || trimmed };
}

/** Generate a clean starter Markdown heading from a newly created linked document's filename. */
export function starterMarkdownForFile(filePath: string): string {
  const base = basenameDisplay(filePath).replace(/\.[^.]+$/u, "");
  const title = base.replace(/[-_]+/gu, " ").replace(/\s+/gu, " ").trim();
  const heading = title ? title.replace(/\b[a-z]/gu, (ch) => ch.toUpperCase()) : "Untitled";
  return `# ${heading}\n\n`;
}
