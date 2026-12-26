/** Immutable export input. Pages must already be in the user's chosen order. */
export interface ExportSnapshot {
  title: string;
  pages: readonly { id: string; text: string }[];
  revision?: number;
}

export type ExportFormat = "txt" | "pdf";
export type HandoffResult = { kind: "completed" } | { kind: "cancelled" } | { kind: "unavailable"; reason: string };

/** Host adapter. Implementations must use the platform's save/share UI and return on cancellation. */
export interface NativeExportPort {
  save(format: ExportFormat, filename: string, bytes: Uint8Array, mime: string): Promise<HandoffResult>;
  share(filename: string, bytes: Uint8Array, mime: string, text: string): Promise<HandoffResult>;
  copy(text: string): Promise<HandoffResult>;
}

export interface ExportControllerOptions {
  native?: NativeExportPort;
  download?: (filename: string, bytes: Uint8Array, mime: string) => void;
  clipboard?: Pick<Clipboard, "writeText">;
  share?: (data: ShareData) => Promise<void>;
}

export interface ExportDocument {
  text: string;
  pdf: Uint8Array;
  filename: string;
}
