import { describe, expect, it } from "vitest";
import {
  checkForAppUpdate,
  compareSemver,
  parseSemver,
  selectLatestAppRelease,
  type GitHubReleaseEntry,
} from "../electron/updateChecker";

const SAMPLE_RELEASES: readonly GitHubReleaseEntry[] = [
  {
    tag_name: "v1.9.0",
    html_url: "https://github.com/KevinWang15/markora/releases/tag/v1.9.0",
    assets: [],
  },
  {
    tag_name: "app-v0.5.0",
    html_url: "https://github.com/KevinWang15/markora/releases/tag/app-v0.5.0",
    draft: true,
    assets: [],
  },
  {
    tag_name: "app-v0.4.1",
    html_url: "https://github.com/KevinWang15/markora/releases/tag/app-v0.4.1",
    prerelease: true,
    assets: [],
  },
  {
    tag_name: "app-v0.4.0",
    html_url: "https://github.com/KevinWang15/markora/releases/tag/app-v0.4.0",
    published_at: "2026-12-10T10:00:00Z",
    assets: [
      { name: "Markora-0.4.0-macos-arm64.dmg", browser_download_url: "https://github.com/dl/arm64.dmg" },
      { name: "Markora-0.4.0-macos-x64.dmg", browser_download_url: "https://github.com/dl/x64.dmg" },
      { name: "Markora-0.4.0-windows-x64-setup.exe", browser_download_url: "https://github.com/dl/win-setup.exe" },
      { name: "Markora-0.4.0-windows-x64.zip", browser_download_url: "https://github.com/dl/win.zip" },
      { name: "Markora-0.4.0-linux-x64.tar.gz", browser_download_url: "https://github.com/dl/linux.tar.gz" },
    ],
  },
  {
    tag_name: "app-v0.3.0",
    html_url: "https://github.com/KevinWang15/markora/releases/tag/app-v0.3.0",
    assets: [],
  },
];

describe("GitHub Release update checker", () => {
  it("parses and compares semver tuples", () => {
    expect(parseSemver("0.3.0")).toEqual([0, 3, 0]);
    expect(parseSemver("app-v1.12.3")).toEqual([1, 12, 3]);
    expect(parseSemver("invalid")).toBeNull();
    expect(compareSemver([0, 4, 0], [0, 3, 9])).toBeGreaterThan(0);
    expect(compareSemver([0, 3, 0], [0, 3, 0])).toBe(0);
    expect(compareSemver([0, 2, 5], [0, 3, 0])).toBeLessThan(0);
  });

  it("filters strictly for published app-v* tags and picks platform download URLs", () => {
    const win = selectLatestAppRelease(SAMPLE_RELEASES, "0.3.0", "win32", "x64");
    expect(win).toEqual({
      status: "available",
      currentVersion: "0.3.0",
      latestVersion: "0.4.0",
      tag: "app-v0.4.0",
      releaseUrl: "https://github.com/KevinWang15/markora/releases/tag/app-v0.4.0",
      downloadUrl: "https://github.com/dl/win-setup.exe",
      publishedAt: "2026-12-10T10:00:00Z",
    });

    const macArm = selectLatestAppRelease(SAMPLE_RELEASES, "0.3.0", "darwin", "arm64");
    expect(macArm.status === "available" && macArm.downloadUrl).toBe("https://github.com/dl/arm64.dmg");

    const macX64 = selectLatestAppRelease(SAMPLE_RELEASES, "0.3.0", "darwin", "x64");
    expect(macX64.status === "available" && macX64.downloadUrl).toBe("https://github.com/dl/x64.dmg");

    const linux = selectLatestAppRelease(SAMPLE_RELEASES, "0.3.0", "linux", "x64");
    expect(linux.status === "available" && linux.downloadUrl).toBe("https://github.com/dl/linux.tar.gz");

    expect(selectLatestAppRelease(SAMPLE_RELEASES, "0.4.0", "linux", "x64")).toEqual({
      status: "up-to-date",
      currentVersion: "0.4.0",
      latestVersion: "0.4.0",
    });
  });

  it("handles HTTP errors cleanly during live fetch", async () => {
    const failed = await checkForAppUpdate({
      currentVersion: "0.3.0",
      fetchImpl: async () => new Response("rate limited", { status: 403 }),
    });
    expect(failed.status).toBe("error");
    expect(failed.status === "error" && failed.error).toContain("403");

    const ok = await checkForAppUpdate({
      currentVersion: "0.3.0",
      platform: "win32",
      arch: "x64",
      fetchImpl: async () => new Response(JSON.stringify(SAMPLE_RELEASES), { status: 200 }),
    });
    expect(ok.status).toBe("available");
    expect(ok.status === "available" && ok.latestVersion).toBe("0.4.0");
  });
});
