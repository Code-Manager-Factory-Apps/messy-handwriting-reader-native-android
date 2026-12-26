import { STORAGE_APP_ID, STORAGE_SCHEMA_VERSION, type PortableBundle, type StoredRecord } from "./types.ts";

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
export function validId(id: unknown): id is string {
  return typeof id === "string" && idPattern.test(id);
}
function validRecord<T>(value: unknown): value is StoredRecord<T> {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return validId(r.id) && typeof r.updatedAt === "string" && Number.isFinite(Date.parse(r.updatedAt)) &&
    Object.hasOwn(r, "data") && (r.blobIds === undefined || (Array.isArray(r.blobIds) && r.blobIds.every(validId)));
}
export function validateBundle<T>(value: unknown): asserts value is PortableBundle<T> {
  if (!value || typeof value !== "object") throw new Error("Invalid storage bundle");
  const b = value as Record<string, unknown>;
  if (b.schemaVersion !== STORAGE_SCHEMA_VERSION || b.appId !== STORAGE_APP_ID ||
      typeof b.exportedAt !== "string" || !Number.isFinite(Date.parse(b.exportedAt)) || !Array.isArray(b.records))
    throw new Error("Unsupported or malformed storage bundle");
  const ids = new Set<string>();
  for (const record of b.records) {
    if (!validRecord(record)) throw new Error("Malformed record in storage bundle");
    if (ids.has(record.id)) throw new Error("Duplicate record ID in storage bundle");
    ids.add(record.id);
  }
  if (b.blobs !== undefined) {
    if (!Array.isArray(b.blobs)) throw new Error("Malformed blob list");
    const blobIds = new Set<string>();
    for (const blob of b.blobs) {
      if (!blob || typeof blob !== "object") throw new Error("Malformed blob in storage bundle");
      const x = blob as Record<string, unknown>;
      if (!validId(x.id) || typeof x.mimeType !== "string" || !/^[\w.+-]+\/[\w.+-]+$/.test(x.mimeType) ||
          typeof x.base64 !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(x.base64))
        throw new Error("Malformed blob in storage bundle");
      if (blobIds.has(x.id)) throw new Error("Duplicate blob ID in storage bundle");
      blobIds.add(x.id);
    }
  }
}
export function cloneRecord<T>(r: StoredRecord<T>): StoredRecord<T> {
  return { ...r, data: structuredClone(r.data), ...(r.blobIds ? { blobIds: [...new Set(r.blobIds)] } : {}) };
}
