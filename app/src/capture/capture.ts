import { normalizeImage, renderFrame, DEFAULT_ADJUSTMENTS, releasePreview } from "./image";
import { CaptureError, type CaptureImage, type CaptureLimits, type CaptureOutcome, type FramedCapture, type NativeCapturePort } from "./types";

export interface CaptureControllerOptions {
  native?: NativeCapturePort;
  limits?: CaptureLimits;
  onCameraState?: (active: boolean) => void;
  /** Optional platform picker override, useful for web hosts and deterministic tests. */
  pickBrowserFile?: () => Promise<File | null>;
}

/** Browser-capable camera/file entry. Camera tracks are stopped before framing is shown. */
export class CaptureController {
  private stream: MediaStream | null = null;
  private base: CaptureImage | null = null;
  private current: FramedCapture | null = null;
  private readonly limits;

  constructor(private readonly options: CaptureControllerOptions = {}) {
    this.limits = options.limits;
  }

  get preview(): FramedCapture | null { return this.current; }
  get cameraActive(): boolean { return this.stream !== null; }

  async startCamera(video: HTMLVideoElement): Promise<void> {
    this.stopCamera();
    if (this.options.native && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      throw new CaptureError("Use takePhoto() to open the native camera.", "unsupported");
    }
    if (!navigator.mediaDevices?.getUserMedia) throw new CaptureError("Camera capture is not available here. Choose an image file instead.", "camera-unavailable");
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } });
      video.srcObject = this.stream;
      await video.play();
      this.options.onCameraState?.(true);
    } catch (error) {
      this.stopCamera();
      if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError")) {
        throw new CaptureError("Camera permission was denied. You can still choose an image file.", "camera-denied");
      }
      throw new CaptureError("The camera could not be opened. You can choose an image file instead.", "camera-unavailable");
    }
  }

  async takePhoto(video: HTMLVideoElement): Promise<CaptureOutcome> {
    if (this.options.native && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      try {
        const blob = await this.options.native.takePhoto();
        return blob ? await this.acceptBlob(blob, "camera", "camera.jpg") : { kind: "cancelled" };
      } catch (error) { return { kind: "unavailable", reason: message(error) }; }
    }
    if (!this.stream || !video.videoWidth || !video.videoHeight) return { kind: "unavailable", reason: "The camera is not ready." };
    const canvas = document.createElement("canvas");
    const edge = Math.max(video.videoWidth, video.videoHeight);
    if (video.videoWidth * video.videoHeight > 40_000_000) {
      this.stopCamera(video);
      return { kind: "unavailable", reason: "The camera image is beyond the safe decoding limit." };
    }
    const scale = Math.min(1, 4096 / edge);
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) {
      this.stopCamera(video);
      return { kind: "unavailable", reason: "Camera preview is unavailable." };
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.94));
    this.stopCamera(video);
    if (!blob) return { kind: "unavailable", reason: "The camera image could not be saved." };
    return this.acceptBlob(blob, "camera", "camera.jpg");
  }

  async chooseFile(): Promise<CaptureOutcome> {
    if (this.options.native && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      try {
        const selected = await this.options.native.chooseImage();
        return selected ? await this.acceptBlob(selected.blob, "file", selected.name) : { kind: "cancelled" };
      } catch (error) { return { kind: "unavailable", reason: message(error) }; }
    }
    if (this.options.pickBrowserFile) {
      try {
        const file = await this.options.pickBrowserFile();
        return file ? this.importFile(file) : { kind: "cancelled" };
      } catch (error) { return { kind: "unavailable", reason: message(error) }; }
    }
    return new Promise(resolve => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.setAttribute("aria-label", "Choose an image");
      let settled = false;
      const finish = (outcome: CaptureOutcome) => { if (!settled) { settled = true; resolve(outcome); } };
      input.addEventListener("change", async () => {
        const file = input.files?.[0];
        if (!file) return finish({ kind: "cancelled" });
        try { finish(await this.acceptBlob(file, "file", file.name)); }
        catch (error) { finish({ kind: "unavailable", reason: message(error) }); }
      }, { once: true });
      // Some browser pickers return focus on cancel without dispatching change.
      const onFocus = () => window.setTimeout(() => {
        if (!settled && !input.files?.length) finish({ kind: "cancelled" });
        window.removeEventListener("focus", onFocus);
      }, 300);
      window.addEventListener("focus", onFocus, { once: true });
      input.click();
    });
  }

  /** Import a file supplied by a browser or host picker. */
  async importFile(file: File): Promise<CaptureOutcome> {
    return this.acceptBlob(file, "file", file.name || "image");
  }

  async acceptScan(blob: Blob, name = "scan.jpg"): Promise<CaptureOutcome> {
    // An already-cropped scan gets only safe upright normalization, with no framing edits.
    return this.acceptBlob(blob, "scan", name);
  }

  async applyFrame(adjustments: Parameters<typeof renderFrame>[1]): Promise<FramedCapture> {
    if (!this.base || !this.current) throw new CaptureError("Choose or capture an image first.", "invalid-image");
    const source = this.current;
    const framed = await renderFrame(this.base, adjustments, this.limits);
    releasePreview(source);
    this.current = framed;
    return framed;
  }

  discard(): void { releasePreview(this.current); this.current = null; this.base = null; }

  stopCamera(video?: HTMLVideoElement): void {
    if (this.stream) this.stream.getTracks().forEach(track => track.stop());
    this.stream = null;
    if (video) video.srcObject = null;
    this.options.onCameraState?.(false);
  }

  destroy(video?: HTMLVideoElement): void { this.stopCamera(video); this.discard(); }

  private async acceptBlob(blob: Blob, source: "camera" | "file" | "scan", name: string): Promise<CaptureOutcome> {
    try {
      this.discard();
      this.base = await normalizeImage(blob, source, name, this.limits);
      this.current = await renderFrame(this.base, DEFAULT_ADJUSTMENTS, this.limits);
      return { kind: "accepted", image: this.current };
    } catch (error) { this.discard(); return { kind: "unavailable", reason: message(error) }; }
  }
}

function message(error: unknown): string { return error instanceof Error ? error.message : "The image could not be opened."; }
