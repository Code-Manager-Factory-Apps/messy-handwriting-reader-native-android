import type { RuntimePorts } from "../contracts/ports";
import type { StorageAdapter } from "../storage/types";
import { IndexedDbStorage } from "../storage/indexeddb";
import { NativeSqliteStorage } from "../storage/native";
import { loadNativeInvoke } from "./bridge";

/** Compose a browser-safe runtime. Native imports happen only after the bridge check. */
export async function createRuntime<T = Record<string, unknown>>(): Promise<RuntimePorts<T>> {
  const invoke = await loadNativeInvoke();
  if (invoke) return { platform: "tauri", storage: new NativeSqliteStorage<T>(invoke) };
  const storage: StorageAdapter<T> = new IndexedDbStorage<T>();
  return { platform: "browser", storage };
}
