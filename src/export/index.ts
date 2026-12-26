import { makePdf } from "./pdf.ts";
import type { ExportControllerOptions, ExportDocument, ExportFormat, ExportSnapshot, HandoffResult } from "./types.ts";
export * from "./types.ts";
export { makePdf, wrap } from "./pdf.ts";

/** Both formats are derived from this one immutable, already-corrected snapshot. */
export async function createExportDocument(snapshot: ExportSnapshot, fontUrl?: string): Promise<ExportDocument> {
  const text = snapshot.pages.map(page => page.text.replace(/\r\n?/g, "\n")).join("\n\n");
  const safe = safeName(snapshot.title);
  return { text, pdf: await makePdf(snapshot.pages, fontUrl), filename: safe };
}

export class ExportController {
  private readonly options: ExportControllerOptions;
  constructor(options: ExportControllerOptions = {}) { this.options = options; }

  async save(snapshot: ExportSnapshot, format: ExportFormat): Promise<HandoffResult> {
    try {
      const doc = await createExportDocument(snapshot);
      const bytes = format === "txt" ? new TextEncoder().encode(doc.text) : doc.pdf;
      const filename = `${doc.filename}.${format}`, mime = format === "txt" ? "text/plain;charset=utf-8" : "application/pdf";
      if (this.isNative()) return await this.options.native!.save(format, filename, bytes, mime);
      this.download(filename, bytes, mime);
      return { kind: "completed" };
    } catch (error) { return unavailable(error); }
  }

  async copy(snapshot: ExportSnapshot): Promise<HandoffResult> {
    try {
      const text = snapshot.pages.map(page => page.text.replace(/\r\n?/g, "\n")).join("\n\n");
      if (this.isNative()) return await this.options.native!.copy(text);
      const clipboard = this.options.clipboard ?? (typeof navigator !== "undefined" ? navigator.clipboard : undefined);
      if (!clipboard?.writeText) return { kind: "unavailable", reason: "Clipboard access is unavailable in this browser." };
      await clipboard.writeText(text);
      return { kind: "completed" };
    } catch (error) {
      if (error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name)) return { kind: "unavailable", reason: "Clipboard access was denied." };
      return unavailable(error, "Clipboard access is unavailable.");
    }
  }

  async share(snapshot: ExportSnapshot, format: ExportFormat = "txt"): Promise<HandoffResult> {
    try {
      const doc = await createExportDocument(snapshot);
      const bytes = format === "txt" ? new TextEncoder().encode(doc.text) : doc.pdf;
      const filename = `${doc.filename}.${format}`, mime = format === "txt" ? "text/plain;charset=utf-8" : "application/pdf";
      if (this.isNative()) return await this.options.native!.share(filename, bytes, mime, doc.text);
      const share = this.options.share ?? (typeof navigator !== "undefined" ? navigator.share?.bind(navigator) : undefined);
      if (!share) return { kind: "unavailable", reason: "System sharing is not available here. You can save the file or copy its text." };
      const file = typeof File !== "undefined" ? new File([bytes], filename, { type: mime }) : undefined;
      const data: ShareData = file && (typeof navigator === "undefined" || !navigator.canShare || navigator.canShare({ files: [file] }))
        ? { title: snapshot.title, text: doc.text, files: [file] }
        : { title: snapshot.title, text: doc.text };
      await share(data);
      return { kind: "completed" };
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return { kind: "cancelled" };
      return unavailable(error, "System sharing is unavailable.");
    }
  }

  private isNative(): boolean { return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window && !!this.options.native; }
  private download(filename: string, bytes: Uint8Array, mime: string): void {
    if (this.options.download) return this.options.download(filename, bytes, mime);
    if (typeof document === "undefined" || typeof URL === "undefined") throw new Error("File downloads are unavailable in this environment.");
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename; anchor.hidden = true;
    document.body.append(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function safeName(title: string): string {
  const name = title.normalize("NFC").trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, " ").replace(/[. ]+$/g, "").slice(0, 100);
  return name || "transcription";
}
function unavailable(error: unknown, fallback = "The export could not be completed."): HandoffResult {
  if (error instanceof DOMException && error.name === "AbortError") return { kind: "cancelled" };
  return { kind: "unavailable", reason: error instanceof Error ? error.message : fallback };
}
