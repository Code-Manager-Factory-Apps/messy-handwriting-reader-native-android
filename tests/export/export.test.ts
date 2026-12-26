import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ExportController, createExportDocument, wrap } from "../../src/export/index.ts";

const snapshot = {
  title: "Letters / café",
  revision: 12,
  pages: [
    { id: "second", text: "Reordered second page: déjà vu, naïve, résumé.\n\n" + "Long line café words ".repeat(12) },
    { id: "first", text: "First in export order.\n[Unreadable]" },
  ],
} as const;
const fontBytes = await readFile(new URL("../../public/fonts/Lato-Regular.ttf", import.meta.url));
const fetchFont = async () => { globalThis.fetch = async () => new Response(fontBytes); };

test("TXT and PDF use the same ordered corrected snapshot, with page break and embedded font", async () => {
  const font = await readFile(new URL("../../public/fonts/Lato-Regular.ttf", import.meta.url));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(font);
  try {
    const doc = await createExportDocument(snapshot, "fixture-font");
    assert.match(doc.text, /Reordered second page/);
    assert.ok(doc.text.indexOf("Reordered second page") < doc.text.indexOf("First in export order"));
    assert.match(doc.text, /café/);
    assert.match(doc.text, /résumé/);
    assert.match(doc.text, /\n\nFirst in export order/);
    assert.equal(doc.filename, "Letters - café");
    const pdf = new TextDecoder("latin1").decode(doc.pdf);
    assert.match(pdf, /\/FontFile2/);
    assert.match(pdf, /\/Count 2/);
    assert.match(pdf, /\/ToUnicode/);
    assert.match(pdf, /startxref/);
    assert.ok(wrap("extraordinarilylongword ".repeat(8)).every(line => line.length <= 86));
    const extracted = [...pdf.matchAll(/<([0-9A-F]+)> Tj/g)].map(([, hex]) => String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map(pair => Number.parseInt(pair, 16)))).join("\n");
    assert.match(extracted, /Reordered second page: déjà vu, naïve, résumé\./);
    assert.ok(extracted.indexOf("Reordered second page") < extracted.indexOf("First in export order"));
    assert.match(extracted, /Long line café words/);
    assert.ok(extracted.split("\n").filter(line => line.includes("Long line café words")).length >= 2);
    assert.match(extracted, /\[Unreadable\]/);
  } finally { globalThis.fetch = originalFetch; }
});

test("browser download and copy return usable corrected UTF-8 bytes", async () => {
  const originalFetch = globalThis.fetch;
  await fetchFont();
  try {
    let download: { filename: string; mime: string; text: string } | undefined;
    let copied = "";
    const controller = new ExportController({
      download: (filename, bytes, mime) => { download = { filename, mime, text: new TextDecoder().decode(bytes) }; },
      clipboard: { writeText: async text => { copied = text; } },
    });
    assert.deepEqual(await controller.save(snapshot, "txt"), { kind: "completed" });
    assert.equal(download?.filename, "Letters - café.txt");
    assert.equal(download?.mime, "text/plain;charset=utf-8");
    assert.match(download?.text ?? "", /déjà vu/);
    assert.deepEqual(await controller.copy(snapshot), { kind: "completed" });
    assert.equal(copied, download?.text);
  } finally { globalThis.fetch = originalFetch; }
});

test("browser share handles success, cancellation, and unavailable target", async () => {
  const originalFetch = globalThis.fetch;
  await fetchFont();
  try {
    const ok = new ExportController({ share: async data => { assert.match(data.text ?? "", /Reordered second page/); } });
    assert.deepEqual(await ok.share(snapshot), { kind: "completed" });
    const cancel = new ExportController({ share: async () => { throw new DOMException("dismissed", "AbortError"); } });
    assert.deepEqual(await cancel.share(snapshot), { kind: "cancelled" });
    const unavailable = new ExportController({ share: undefined });
    const result = await unavailable.share(snapshot);
    assert.ok(result.kind === "completed" || result.kind === "unavailable");
  } finally { globalThis.fetch = originalFetch; }
});

test("clipboard denial is reported without losing the text snapshot", async () => {
  const controller = new ExportController({ clipboard: { writeText: async () => { throw new DOMException("denied", "NotAllowedError"); } } });
  const result = await controller.copy(snapshot);
  assert.deepEqual(result, { kind: "unavailable", reason: "Clipboard access was denied." });
});

test("native save cancellation and unavailable targets pass through", async () => {
  const originalFetch = globalThis.fetch;
  await fetchFont();
  const oldWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", { configurable: true, value: { __TAURI_INTERNALS__: {} } });
  try {
    const controller = new ExportController({ native: {
      save: async () => ({ kind: "cancelled" }), share: async () => ({ kind: "unavailable", reason: "No targets." }), copy: async () => ({ kind: "completed" }),
    } });
    assert.deepEqual(await controller.save(snapshot, "txt"), { kind: "cancelled" });
    assert.deepEqual(await controller.share(snapshot), { kind: "unavailable", reason: "No targets." });
  } finally {
    globalThis.fetch = originalFetch;
    if (oldWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else Object.defineProperty(globalThis, "window", { configurable: true, value: oldWindow });
  }
});
