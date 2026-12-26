import { afterEach, describe, expect, it, vi } from "vitest";
import { CaptureController } from "../../src/capture/capture";
import { normalizeImage, renderFrame } from "../../src/capture/image";

function imageBlob(color = "#ed7d31"): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 20;
  const context = canvas.getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, canvas.width, canvas.height);
  return new Promise(resolve => canvas.toBlob(blob => resolve(blob!), "image/png"));
}

describe("capture framing", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps preview bytes identical to the accepted scan bytes and skips edits", async () => {
    const controller = new CaptureController();
    const result = await controller.acceptScan(await imageBlob());
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    const previewResponse = await fetch(result.image.previewUrl);
    expect(new Uint8Array(await previewResponse.arrayBuffer())).toEqual(new Uint8Array(await result.image.blob.arrayBuffer()));
    expect(result.image.adjustments.crop).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(result.image.size).toEqual({ width: 32, height: 20 });
    controller.destroy();
  });

  it("returns a rotated sideways image upright and within the preview edge bound", async () => {
    const blob = await imageBlob();
    const upright = await normalizeImage(blob, "file", "sideways.jpg");
    const result = await renderFrame(upright, { quarterTurns: 1, straightenDegrees: 0, crop: { x: 0, y: 0, width: 1, height: 1 } });
    expect(result.size).toEqual({ width: 20, height: 32 });
    expect(result.blob.type).toBe("image/jpeg");
    URL.revokeObjectURL(result.previewUrl);
  });

  it("reports corrupt input without leaving a preview", async () => {
    const controller = new CaptureController();
    const result = await controller.acceptScan(new Blob(["not an image"], { type: "image/jpeg" }));
    expect(result.kind).toBe("unavailable");
    expect(controller.preview).toBeNull();
  });

  it("allows file import after camera denial", async () => {
    vi.spyOn(navigator.mediaDevices, "getUserMedia").mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const controller = new CaptureController();
    await expect(controller.startCamera(document.createElement("video"))).rejects.toMatchObject({ code: "camera-denied" });
    const result = await controller.importFile(new File([await imageBlob()], "note.png", { type: "image/png" }));
    expect(result.kind).toBe("accepted");
    expect(controller.cameraActive).toBe(false);
    controller.destroy();
  });

  it("treats a cancelled file picker as cancellation", async () => {
    const controller = new CaptureController({ pickBrowserFile: async () => null });
    await expect(controller.chooseFile()).resolves.toEqual({ kind: "cancelled" });
  });

  it("stops every camera track after capture", async () => {
    const track = { stop: vi.fn() } as unknown as MediaStreamTrack;
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(stream);
    const video = document.createElement("video");
    Object.defineProperty(video, "videoWidth", { value: 32 });
    Object.defineProperty(video, "videoHeight", { value: 20 });
    vi.spyOn(video, "play").mockResolvedValue();
    const controller = new CaptureController();
    await controller.startCamera(video);
    const captured = await controller.takePhoto(video);
    expect(captured.kind).toBe("accepted");
    expect(track.stop).toHaveBeenCalledOnce();
    expect(controller.cameraActive).toBe(false);
    controller.destroy(video);
  });
});
