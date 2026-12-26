import { emptySnapshot, type LibraryRepository, type LibrarySnapshot } from "./model";

const STORAGE_KEY = "messy-reader.library.v1";

function browserStorage(): Pick<Storage, "getItem" | "setItem"> | undefined {
  try { return typeof window !== "undefined" ? window.localStorage : undefined; }
  catch { return undefined; }
}

function isSnapshot(value: unknown): value is LibrarySnapshot {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<LibrarySnapshot>;
  return candidate.schemaVersion === 1 && Array.isArray(candidate.documents) && Array.isArray(candidate.collections);
}

/** Local browser storage also works inside the Tauri webview and never contacts a server. */
export class LocalLibraryRepository implements LibraryRepository {
  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem"> | undefined =
    browserStorage()) {}

  async load(): Promise<LibrarySnapshot> {
    if (!this.storage) return emptySnapshot();
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return emptySnapshot();
      const value: unknown = JSON.parse(raw);
      return isSnapshot(value) ? structuredClone(value) : emptySnapshot();
    } catch {
      return emptySnapshot();
    }
  }

  async save(snapshot: LibrarySnapshot): Promise<void> {
    if (!this.storage) throw new Error("Local storage is unavailable on this device.");
    this.storage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  }
}

export class MemoryLibraryRepository implements LibraryRepository {
  private value = emptySnapshot();
  async load(): Promise<LibrarySnapshot> { return structuredClone(this.value); }
  async save(snapshot: LibrarySnapshot): Promise<void> { this.value = structuredClone(snapshot); }
}
