/** Storage boundary shared by native and standalone web builds. */
export interface StoredRecord<T = Record<string, unknown>> {
  id: string;
  updatedAt: string;
  data: T;
  /** Private blob IDs referenced by this record. */
  blobIds?: string[];
}

export interface PortableBlob {
  id: string;
  mimeType: string;
  base64: string;
}

export interface PortableBundle<T = Record<string, unknown>> {
  schemaVersion: number;
  appId: string;
  exportedAt: string;
  records: StoredRecord<T>[];
  blobs?: PortableBlob[];
}

export type ChangeListener<T> = (records: StoredRecord<T>[]) => void;
export interface StorageAdapter<T = Record<string, unknown>> {
  readonly tier: 1;
  list(): Promise<StoredRecord<T>[]>;
  get(id: string): Promise<StoredRecord<T> | null>;
  /** Atomically save a draft and its blob references. */
  upsert(id: string, data: T, blobIds?: string[]): Promise<StoredRecord<T>>;
  remove(id: string): Promise<boolean>;
  subscribe(listener: ChangeListener<T>): () => void;
  exportBundle(): Promise<PortableBundle<T>>;
  importBundle(bundle: PortableBundle<T>, mode?: "merge" | "replace"): Promise<number>;
  putBlob(id: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  getBlob(id: string): Promise<{ bytes: Uint8Array; mimeType: string } | null>;
}

export const STORAGE_SCHEMA_VERSION = 1;
export const STORAGE_APP_ID = "messy-handwriting-reader";
