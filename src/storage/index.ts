export * from "./types.ts";
export * from "./indexeddb.ts";
export * from "./native.ts";

import { IndexedDbStorage } from "./indexeddb.ts";
import { isNativeRuntime, NativeSqliteStorage, type NativeInvoke } from "./native.ts";
import type { StorageAdapter } from "./types.ts";

/** No native module is imported or invoked unless the host has already supplied invoke. */
export function createStorage<T = Record<string, unknown>>(nativeInvoke?: NativeInvoke): StorageAdapter<T> {
  if (isNativeRuntime()) {
    if (!nativeInvoke) throw new Error("Native storage bridge is not available");
    return new NativeSqliteStorage<T>(nativeInvoke);
  }
  return new IndexedDbStorage<T>();
}
