import { cloneRecord, validateBundle, validId } from "./validate.ts";
import { STORAGE_APP_ID, STORAGE_SCHEMA_VERSION, type ChangeListener, type PortableBundle, type StorageAdapter, type StoredRecord } from "./types.ts";

type BlobRow = { id: string; mimeType: string; bytes: Uint8Array };
const DB_NAME = "messy-handwriting-reader-private";
const DB_VERSION = 1;

/** Tier 1 browser store. All record/blob changes share a single IDB transaction. */
export class IndexedDbStorage<T = Record<string, unknown>> implements StorageAdapter<T> {
  readonly tier = 1 as const;
  private dbPromise: Promise<IDBDatabase>;
  private listeners = new Set<ChangeListener<T>>();
  constructor(factory: IDBFactory = indexedDB, name = DB_NAME) {
    this.dbPromise = new Promise((resolve, reject) => {
      const req = factory.open(name, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("records")) db.createObjectStore("records", { keyPath: "id" });
        if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("Unable to open private storage"));
      req.onblocked = () => reject(new Error("Private storage upgrade is blocked by another tab"));
    });
  }
  private async snapshot(): Promise<StoredRecord<T>[]> {
    const db = await this.dbPromise;
    return new Promise((resolve, reject) => {
      const tx = db.transaction("records", "readonly");
      const req = tx.objectStore("records").getAll();
      req.onsuccess = () => resolve((req.result as StoredRecord<T>[]).map(cloneRecord).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)));
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? new Error("Storage read aborted"));
    });
  }
  private async emit(): Promise<void> {
    const rows = await this.snapshot();
    for (const listener of this.listeners) listener(rows.map(cloneRecord));
  }
  async list() { return this.snapshot(); }
  async get(id: string) {
    if (!validId(id)) throw new Error("Invalid record ID");
    const db = await this.dbPromise;
    return new Promise<StoredRecord<T> | null>((resolve, reject) => {
      const tx = db.transaction("records", "readonly");
      const req = tx.objectStore("records").get(id);
      req.onsuccess = () => resolve(req.result ? cloneRecord(req.result as StoredRecord<T>) : null);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? new Error("Storage read aborted"));
    });
  }
  async upsert(id: string, data: T, blobIds: string[] = []) {
    if (!validId(id) || !Array.isArray(blobIds) || !blobIds.every(validId)) throw new Error("Invalid record or blob ID");
    const record: StoredRecord<T> = { id, updatedAt: new Date().toISOString(), data: structuredClone(data), blobIds: [...new Set(blobIds)] };
    const db = await this.dbPromise;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["records", "blobs"], "readwrite");
      const records = tx.objectStore("records"), blobs = tx.objectStore("blobs");
      const oldReq = records.get(id);
      oldReq.onsuccess = () => {
        const old = oldReq.result as StoredRecord<T> | undefined;
        for (const blobId of record.blobIds ?? []) {
          const blobReq = blobs.get(blobId);
          blobReq.onsuccess = () => { if (!blobReq.result) tx.abort(); };
        }
        records.put(record);
        this.cleanup(idsOf(old).filter(x => !record.blobIds!.includes(x)), records, blobs);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Atomic save failed"));
    });
    await this.emit(); return cloneRecord(record);
  }
  async remove(id: string) {
    if (!validId(id)) throw new Error("Invalid record ID");
    const db = await this.dbPromise; let existed = false;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["records", "blobs"], "readwrite");
      const records = tx.objectStore("records"), blobs = tx.objectStore("blobs");
      const req = records.get(id);
      req.onsuccess = () => { const old = req.result as StoredRecord<T> | undefined; existed = !!old; if (old) { records.delete(id); this.cleanup(idsOf(old), records, blobs); } };
      tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Atomic delete failed"));
    });
    if (existed) await this.emit(); return existed;
  }
  private cleanup(candidates: string[], records: IDBObjectStore, blobs: IDBObjectStore) {
    for (const id of candidates) {
      const req = records.getAll();
      req.onsuccess = () => { const referenced = (req.result as StoredRecord<T>[]).some(r => idsOf(r).includes(id)); if (!referenced) blobs.delete(id); };
    }
  }
  subscribe(listener: ChangeListener<T>) { this.listeners.add(listener); void this.list().then(rows => { if (this.listeners.has(listener)) listener(rows); }); return () => this.listeners.delete(listener); }
  async putBlob(id: string, bytes: Uint8Array, mimeType: string) {
    if (!validId(id) || !/^[\w.+-]+\/[\w.+-]+$/.test(mimeType)) throw new Error("Invalid blob metadata");
    const db = await this.dbPromise;
    await new Promise<void>((resolve, reject) => { const tx = db.transaction("blobs", "readwrite"); tx.objectStore("blobs").put({ id, mimeType, bytes: bytes.slice() } satisfies BlobRow); tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Blob save failed")); });
  }
  async getBlob(id: string) {
    if (!validId(id)) throw new Error("Invalid blob ID"); const db = await this.dbPromise;
    return new Promise<{ bytes: Uint8Array; mimeType: string } | null>((resolve,reject) => { const tx = db.transaction("blobs","readonly"), req = tx.objectStore("blobs").get(id); req.onsuccess = () => { const b = req.result as BlobRow | undefined; resolve(b ? { bytes: new Uint8Array(b.bytes), mimeType:b.mimeType } : null); }; req.onerror = () => reject(req.error); tx.onabort = () => reject(tx.error); });
  }
  async exportBundle(): Promise<PortableBundle<T>> {
    const records = await this.list(), ids = [...new Set(records.flatMap(idsOf))], blobs: PortableBundle<T>["blobs"] = [];
    for (const id of ids) { const blob = await this.getBlob(id); if (!blob) throw new Error(`Referenced private blob is missing: ${id}`); blobs.push({ id, mimeType: blob.mimeType, base64: encode(blob.bytes) }); }
    return { schemaVersion: STORAGE_SCHEMA_VERSION, appId: STORAGE_APP_ID, exportedAt: new Date().toISOString(), records, blobs };
  }
  async importBundle(bundle: PortableBundle<T>, mode: "merge" | "replace" = "merge") {
    validateBundle<T>(bundle); const db = await this.dbPromise;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["records", "blobs"], "readwrite"), records = tx.objectStore("records"), blobs = tx.objectStore("blobs");
      const incomingBlobs = new Set((bundle.blobs ?? []).map(b => b.id));
      const all = records.getAll();
      all.onsuccess = () => {
        const existing = all.result as StoredRecord<T>[];
        const existingBlobIds = new Set<string>();
        // Missing blob checks and all writes occur before commit; any quota/error aborts the whole tx.
        for (const row of existing) idsOf(row).forEach(id => existingBlobIds.add(id));
        for (const r of bundle.records) for (const id of idsOf(r)) {
          if (incomingBlobs.has(id)) continue;
          if (mode !== "merge" || !existingBlobIds.has(id)) { tx.abort(); return; }
          const blobReq = blobs.get(id);
          blobReq.onsuccess = () => { if (!blobReq.result) tx.abort(); };
        }
        if (mode === "replace") records.clear();
        for (const r of bundle.records) records.put(cloneRecord(r));
        for (const b of bundle.blobs ?? []) blobs.put({ id:b.id, mimeType:b.mimeType, bytes:decode(b.base64) } satisfies BlobRow);
        const after = mode === "replace" ? bundle.records : [...existing.filter(x => !bundle.records.some(r => r.id === x.id)), ...bundle.records];
        const used = new Set(after.flatMap(idsOf));
        const oldBlobRows = blobs.getAll(); oldBlobRows.onsuccess = () => { for (const b of oldBlobRows.result as BlobRow[]) if (!used.has(b.id)) blobs.delete(b.id); };
      };
      tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Atomic bundle import failed"));
    });
    await this.emit(); return bundle.records.length;
  }
}
function idsOf<T>(r?: StoredRecord<T>) { return r?.blobIds ?? []; }
function encode(bytes: Uint8Array) { let binary = ""; for (const b of bytes) binary += String.fromCharCode(b); return btoa(binary); }
function decode(value: string) { const binary = atob(value), out = new Uint8Array(binary.length); for (let i=0;i<binary.length;i++) out[i]=binary.charCodeAt(i); return out; }
