import type { UpdateCheckResult } from "./protocol";

export const DEFAULT_RELEASES_API_URL = "https://api.github.com/repos/KevinWang15/markora/releases?per_page=15";
const APP_TAG_RE = /^app-v(\d+)\.(\d+)\.(\d+)$/u;
const CHECK_TIMEOUT_MS = 10_000;

export type GitHubReleaseAsset = Readonly<{
  name: string;
  browser_download_url: string;
}>;

export type GitHubReleaseEntry = Readonly<{
  tag_name: string;
  html_url: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  assets?: readonly GitHubReleaseAsset[];
}>;

type SemverTuple = readonly [number, number, number];

export function parseSemver(raw: string): SemverTuple | null {
  const cleaned = raw.trim().replace(/^(?:app-)?v/iu, "");
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)$/u);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(a: SemverTuple, b: SemverTuple): number {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function pickDownloadUrl(
  release: GitHubReleaseEntry,
  platform: NodeJS.Platform,
  arch: string,
): string {
  const assets = release.assets ?? [];
  const patterns: RegExp[] = [];
  if (platform === "darwin") {
    const macArch = arch === "arm64" ? "arm64" : "x64";
    patterns.push(
      new RegExp(`macos-${macArch}\\.dmg$`, "iu"),
      new RegExp(`macos-${macArch}\\.zip$`, "iu"),
    );
  } else if (platform === "win32") {
    patterns.push(/windows-x64-setup\.exe$/iu, /windows-x64\.zip$/iu);
  } else {
    patterns.push(/linux-x64\.tar\.gz$/iu);
  }

  for (const pattern of patterns) {
    const matched = assets.find((asset) => pattern.test(asset.name) && /^https:\/\//iu.test(asset.browser_download_url));
    if (matched) return matched.browser_download_url;
  }
  return release.html_url;
}

/**
 * Filter GitHub releases strictly for desktop `app-vX.Y.Z` releases (ignoring npm
 * core `v*` releases, drafts, and prereleases) and compare against `currentVersion`.
 */
export function selectLatestAppRelease(
  releases: readonly GitHubReleaseEntry[],
  currentVersion: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): UpdateCheckResult {
  const current = parseSemver(currentVersion);
  if (!current) {
    return { status: "error", currentVersion, error: `Invalid app version: ${currentVersion}` };
  }

  let best: { release: GitHubReleaseEntry; version: SemverTuple; versionString: string } | null = null;
  for (const release of releases) {
    if (!release || release.draft || release.prerelease) continue;
    if (typeof release.tag_name !== "string" || typeof release.html_url !== "string") continue;
    const match = release.tag_name.match(APP_TAG_RE);
    if (!match) continue;
    const parsed: SemverTuple = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (!best || compareSemver(parsed, best.version) > 0) {
      best = { release, version: parsed, versionString: `${parsed[0]}.${parsed[1]}.${parsed[2]}` };
    }
  }

  if (!best) {
    return { status: "up-to-date", currentVersion, latestVersion: currentVersion };
  }

  if (compareSemver(best.version, current) > 0) {
    return {
      status: "available",
      currentVersion,
      latestVersion: best.versionString,
      tag: best.release.tag_name,
      releaseUrl: best.release.html_url,
      downloadUrl: pickDownloadUrl(best.release, platform, arch),
      publishedAt: best.release.published_at ?? null,
    };
  }

  return {
    status: "up-to-date",
    currentVersion,
    latestVersion: best.versionString,
  };
}

export async function checkForAppUpdate(options: Readonly<{
  currentVersion: string;
  platform?: NodeJS.Platform;
  arch?: string;
  apiUrl?: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
}>): Promise<UpdateCheckResult> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);

  try {
    const response = await fetchFn(options.apiUrl ?? DEFAULT_RELEASES_API_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `Markora/${options.currentVersion}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        status: "error",
        currentVersion: options.currentVersion,
        error: `GitHub Releases returned HTTP ${response.status}.`,
      };
    }
    const payload = (await response.json()) as unknown;
    if (!Array.isArray(payload)) {
      return {
        status: "error",
        currentVersion: options.currentVersion,
        error: "Unexpected response format from GitHub Releases.",
      };
    }
    return selectLatestAppRelease(
      payload as GitHubReleaseEntry[],
      options.currentVersion,
      options.platform ?? process.platform,
      options.arch ?? process.arch,
    );
  } catch (cause) {
    return {
      status: "error",
      currentVersion: options.currentVersion,
      error: cause instanceof Error ? cause.message : String(cause),
    };
  } finally {
    clearTimeout(timeout);
  }
}
