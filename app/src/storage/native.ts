import { validateBundle, validId } from "./validate.ts";
import { type ChangeListener, type PortableBundle, type StorageAdapter, type StoredRecord } from "./types.ts";

/** Invoke is injected by the host bootstrap, so importing storage never touches Tauri. */
export type NativeInvoke = <R>(command: string, args?: Record<string, unknown>) => Promise<R>;
export class NativeSqliteStorage<T = Record<string, unknown>> implements StorageAdapter<T> {
  readonly tier = 1 as const;
  private listeners = new Set<ChangeListener<T>>();
  private invoke: NativeInvoke;
  constructor(invoke: NativeInvoke) { this.invoke = invoke; }
  private async changed() { const rows = await this.list(); for (const l of this.listeners) l(rows); }
  list() { return this.invoke<StoredRecord<T>[]>("storage_list"); }
  get(id: string) { if (!validId(id)) return Promise.reject(new Error("Invalid record ID")); return this.invoke<StoredRecord<T> | null>("storage_get", { id }); }
  async upsert(id: string, data: T, blobIds: string[] = []) {
    if (!validId(id) || !blobIds.every(validId)) throw new Error("Invalid record or blob ID");
    const row = await this.invoke<StoredRecord<T>>("storage_upsert", { id, data, blobIds: [...new Set(blobIds)] }); await this.changed(); return row;
  }
  async remove(id: string) { if (!validId(id)) throw new Error("Invalid record ID"); const ok = await this.invoke<boolean>("storage_remove", { id }); if (ok) await this.changed(); return ok; }
  subscribe(listener: ChangeListener<T>) { this.listeners.add(listener); void this.list().then(x => { if(this.listeners.has(listener)) listener(x); }); return () => this.listeners.delete(listener); }
  exportBundle() { return this.invoke<PortableBundle<T>>("storage_export_bundle"); }
  async importBundle(bundle: PortableBundle<T>, mode: "merge" | "replace" = "merge") { validateBundle<T>(bundle); const n = await this.invoke<number>("storage_import_bundle", { bundle, mode }); await this.changed(); return n; }
  putBlob(id: string, bytes: Uint8Array, mimeType: string) { if (!validId(id)) return Promise.reject(new Error("Invalid blob ID")); return this.invoke<void>("storage_put_blob", { id, bytes: Array.from(bytes), mimeType }); }
  async getBlob(id: string) { if (!validId(id)) throw new Error("Invalid blob ID"); const b = await this.invoke<{bytes:number[];mimeType:string}|null>("storage_get_blob", { id }); return b ? { bytes: new Uint8Array(b.bytes), mimeType:b.mimeType } : null; }
}

/** Pass the lazily imported Tauri invoke only after this guarded check succeeds. */
export function isNativeRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
