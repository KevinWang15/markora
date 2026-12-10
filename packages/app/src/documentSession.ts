export type DocumentSnapshot = Readonly<{
  id: number;
  revision: number;
  markdown: string;
  path: string | null;
  savedMarkdown: string;
}>;

/** An unsaved background tab carried in the recovery journal. */
export type RecoveredTab = Readonly<{
  path: string | null;
  markdown: string;
  savedMarkdown: string;
}>;

/** The recovery journal: the active document plus any other unsaved tabs. */
export type RecoveryRecord = DocumentSnapshot & Readonly<{ tabs?: readonly RecoveredTab[] }>;

/** Validate a parsed recovery file; returns null when nothing needs recovering. */
export function parseRecoveryRecord(value: unknown): RecoveryRecord | null {
  if (!value || typeof value !== "object") throw new Error("The recovery file is invalid.");
  const record = value as RecoveryRecord;
  const validDocument = (entry: Partial<RecoveredTab> | null | undefined) => Boolean(entry)
    && typeof entry!.markdown === "string"
    && typeof entry!.savedMarkdown === "string"
    && (entry!.path === null || typeof entry!.path === "string");
  if (!validDocument(record)) throw new Error("The recovery file is invalid.");
  const tabs = Array.isArray(record.tabs)
    ? record.tabs.filter(tab => validDocument(tab) && tab.markdown !== tab.savedMarkdown)
    : [];
  if (record.markdown === record.savedMarkdown && !tabs.length) return null;
  return { ...record, tabs };
}

// Document identities are unique for the whole renderer lifetime, so a snapshot that is
// stashed in a background tab and later restored never collides with a newer document.
let nextDocumentId = 1;

/** A document snapshot that is not (yet) loaded in the editor, e.g. a recovered tab. */
export function createDetachedSnapshot(path: string | null, markdown: string, savedMarkdown = markdown): DocumentSnapshot {
  return { id: nextDocumentId++, revision: 0, markdown, path, savedMarkdown };
}

/** One authority for live content, the disk baseline, and asynchronous ownership. */
export class DocumentSession {
  private current: DocumentSnapshot;

  constructor(markdown: string) {
    this.current = { id: nextDocumentId++, revision: 0, markdown, path: null, savedMarkdown: markdown };
  }

  get snapshot() { return this.current; }
  get markdown() { return this.current.markdown; }
  get path() { return this.current.path; }
  get dirty() { return this.current.markdown !== this.current.savedMarkdown; }

  edit(markdown: string) {
    if (markdown !== this.current.markdown) {
      this.current = { ...this.current, markdown, revision: this.current.revision + 1 };
    }
    return this.current;
  }

  replace(path: string | null, markdown: string, savedMarkdown = markdown) {
    this.current = {
      id: nextDocumentId++,
      revision: 0,
      markdown,
      path,
      savedMarkdown,
    };
    return this.current;
  }

  /** Reinstate a previously stashed snapshot (tab switch); identity is preserved. */
  restore(snapshot: DocumentSnapshot) {
    this.current = snapshot;
    return this.current;
  }

  /** The file moved on disk (rename/move); content and identity are unchanged. */
  relocate(path: string) {
    if (path !== this.current.path) this.current = { ...this.current, path };
    return this.current;
  }

  saved(snapshot: DocumentSnapshot, path: string | null) {
    if (snapshot.id !== this.current.id) return false;
    this.current = { ...this.current, path: path ?? this.current.path, savedMarkdown: snapshot.markdown };
    return !this.dirty;
  }
}
