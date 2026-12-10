import { afterEach, expect, it, vi } from "vitest";
import type { MarkoraDesktopBridge } from "../electron/protocol";
import { desktop } from "../src/desktop";

afterEach(() => { delete window.markoraDesktop; });

it("uses one native write for both rich and plain text formats", async () => {
  const clipboardWrite = vi.fn().mockResolvedValue(undefined);
  const clipboardRead = vi.fn().mockResolvedValue({ text: "hello", html: "<strong>hello</strong>" });
  window.markoraDesktop = { clipboardWrite, clipboardRead } as unknown as MarkoraDesktopBridge;

  const clipboard = desktop.getClipboard()!;
  await clipboard.write!({ text: "hello", html: "<strong>hello</strong>" });
  expect(clipboardWrite).toHaveBeenCalledExactlyOnceWith({ text: "hello", html: "<strong>hello</strong>" });
  await expect(clipboard.read!()).resolves.toEqual({ text: "hello", html: "<strong>hello</strong>" });
});

it("leaves browser transport to the UI and reports unsupported native contents", async () => {
  expect(desktop.getClipboard()).toBeUndefined();
  const clipboardRead = vi.fn().mockRejectedValue(new Error("The clipboard does not contain supported text."));
  window.markoraDesktop = { clipboardRead, clipboardWrite: vi.fn() } as unknown as MarkoraDesktopBridge;
  await expect(desktop.getClipboard()!.read!()).rejects.toThrow("supported text");
});
