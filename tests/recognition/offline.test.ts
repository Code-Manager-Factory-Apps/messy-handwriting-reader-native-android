import { describe, expect, it, vi } from 'vitest';
import { recognizeImage } from '../../src/recognition/offline';

describe('offline recognition', () => {
  it('does not call inference or invent text for a blank page', async () => {
    const image = { width: 96, height: 64, data: new Uint8ClampedArray(96 * 64 * 4).fill(255) } as ImageData;
    const factory = vi.fn(async () => { throw new Error('inference must not run for blank input'); });
    const result = await recognizeImage(image, factory, new AbortController().signal);
    expect(factory).not.toHaveBeenCalled();
    expect(result.blank).toBe(true);
    expect(result.lines).toEqual([]);
  });

  it('honors cancellation before loading the local model', async () => {
    const image = { width: 96, height: 64, data: new Uint8ClampedArray(96 * 64 * 4).fill(255) } as ImageData;
    image.data[0] = 0;
    const controller = new AbortController();
    controller.abort();
    const factory = vi.fn();
    await expect(recognizeImage(image, factory, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(factory).not.toHaveBeenCalled();
  });
});
