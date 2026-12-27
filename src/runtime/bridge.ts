/** Tauri internals marker is the sole gate for native module loading and calls. */
export function hasTauriBridge(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export type InvokePort = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

/** Native package code is loaded only after the runtime marker is present. */
export async function loadNativeInvoke(): Promise<InvokePort | undefined> {
  if (!hasTauriBridge()) return undefined;
  const { invoke } = await import("@tauri-apps/api/core");
  return <T>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args);
}
