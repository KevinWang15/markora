export type UploadedImagePreviewEntry = Readonly<{
  previewUrl: string;
  release: () => void;
}>;

export type UploadedImagePreviewHandoff = Readonly<{
  register: (storedUrl: string, previewUrl: string, revoke: () => void) => () => void;
  claim: (storedUrl: string) => UploadedImagePreviewEntry | null;
  dispose: () => void;
}>;

type PendingPreviewEntry = {
  previewUrl: string;
  revoke: () => void;
  revoked: boolean;
};

/**
 * Transfers an already-decoded local object URL from an active upload placeholder
 * to the newly mounted ImageView so the image stays visibly painted at its exact
 * dimensions while the remote URL fetches and decodes in the background.
 */
export function createUploadedImagePreviewHandoff(): UploadedImagePreviewHandoff {
  const pending = new Map<string, PendingPreviewEntry[]>();

  const revokeEntry = (entry: PendingPreviewEntry) => {
    if (entry.revoked) {
      return;
    }
    entry.revoked = true;
    try {
      entry.revoke();
    } catch {
      // Ignore teardown revocation errors.
    }
  };

  return {
    register(storedUrl, previewUrl, revoke) {
      const entry: PendingPreviewEntry = { previewUrl, revoke, revoked: false };
      const queue = pending.get(storedUrl) ?? [];
      queue.push(entry);
      pending.set(storedUrl, queue);

      return () => {
        const list = pending.get(storedUrl);
        if (!list) {
          return;
        }
        const index = list.indexOf(entry);
        if (index >= 0) {
          list.splice(index, 1);
          if (list.length === 0) {
            pending.delete(storedUrl);
          }
          revokeEntry(entry);
        }
      };
    },

    claim(storedUrl) {
      const list = pending.get(storedUrl);
      if (!list || list.length === 0) {
        return null;
      }
      const entry = list.shift()!;
      if (list.length === 0) {
        pending.delete(storedUrl);
      }
      return Object.freeze({
        previewUrl: entry.previewUrl,
        release: () => revokeEntry(entry),
      });
    },

    dispose() {
      for (const list of pending.values()) {
        for (const entry of list) {
          revokeEntry(entry);
        }
      }
      pending.clear();
    },
  };
}
