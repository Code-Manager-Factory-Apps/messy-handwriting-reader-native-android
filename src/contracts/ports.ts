import type { NativeCapturePort } from "../capture/types";
import type { NativeExportPort } from "../export/types";
import type { StorageAdapter } from "../storage/types";

/** Platform services are injected at the application boundary. */
export interface RuntimePorts<T = Record<string, unknown>> {
  readonly platform: "browser" | "tauri";
  readonly storage: StorageAdapter<T>;
  readonly capture?: NativeCapturePort;
  readonly export?: NativeExportPort;
}

export type RuntimeStatus =
  | { kind: "ready"; platform: RuntimePorts["platform"] }
  | { kind: "limited"; platform: RuntimePorts["platform"]; reason: string };
