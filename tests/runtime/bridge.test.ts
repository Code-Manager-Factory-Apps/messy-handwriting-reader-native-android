import { afterEach, describe, expect, it, vi } from "vitest";
import { hasTauriBridge } from "../../src/runtime/bridge";

describe("runtime bridge guard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps standalone browsers outside the native bridge", () => {
    vi.stubGlobal("window", {});
    expect(hasTauriBridge()).toBe(false);
  });

  it("recognizes the Tauri marker before native loading", () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    expect(hasTauriBridge()).toBe(true);
  });
});
