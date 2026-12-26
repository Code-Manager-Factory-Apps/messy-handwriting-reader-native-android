const encoder = new TextEncoder();
const PAGE_WIDTH = 612, PAGE_HEIGHT = 792, LEFT = 54, TOP = 738, LINE = 17, MAX_WIDTH = 45800;

/** Creates a paginated, searchable PDF and embeds the bundled Lato font. */
export async function makePdf(pages: readonly { text: string }[], fontUrl = "/fonts/Lato-Regular.ttf"): Promise<Uint8Array> {
  const response = await fetch(fontUrl);
  if (!response.ok) throw new Error("The bundled PDF font could not be loaded.");
  const font = new Uint8Array(await response.arrayBuffer());
  const cmap = readCmap(font);
  const widths = readWidths(font, cmap);
  const logical = pages.length ? pages : [{ text: "" }];
  const pageLines = logical.map(page => wrapMeasured(page.text, widths));
  const objects: Uint8Array[] = [];
  const add = (value: string | Uint8Array) => { objects.push(typeof value === "string" ? encoder.encode(value) : value); return objects.length; };
  const reserve = () => add(new Uint8Array());
  const catalogId = reserve(), pagesId = reserve();
  const fontFileId = add(stream(font, "/Length1 " + font.length));
  const descriptorId = add(`<< /Type /FontDescriptor /FontName /Lato /Flags 32 /FontBBox [-547 -268 1347 1079] /ItalicAngle 0 /Ascent 987 /Descent -213 /CapHeight 716 /StemV 80 /FontFile2 ${fontFileId} 0 R >>`);
  const cidMap = new Uint8Array(65536 * 2);
  for (const [cp, gid] of cmap) { cidMap[cp * 2] = gid >>> 8; cidMap[cp * 2 + 1] = gid & 255; }
  const cidMapId = add(stream(cidMap, ""));
  const unicodeMapId = add(stream(encoder.encode(toUnicode(cmap)), ""));
  const used = new Set<number>(); for (const lines of pageLines) for (const line of lines) for (const char of line) used.add(char.codePointAt(0)!);
  const widthArray = [...used].filter(cp => cp <= 0xffff).sort((a, b) => a - b).map(cp => `${cp} [${widths.get(cp) ?? 600}]`).join(" ");
  const cidFontId = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Lato /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /DW 600 /W [${widthArray}] /CIDToGIDMap ${cidMapId} 0 R >>`);
  const type0Id = add(`<< /Type /Font /Subtype /Type0 /BaseFont /Lato /Encoding /Identity-H /DescendantFonts [${cidFontId} 0 R] /ToUnicode ${unicodeMapId} 0 R >>`);
  const kids: number[] = [];
  for (const lines of pageLines) {
    let page = 0;
    while (page < lines.length || (lines.length === 0 && page === 0)) {
      const segment = lines.slice(page, page + 40); page += segment.length || 1;
      let y = TOP;
      const ops = ["BT", "/F1 11 Tf", `${LEFT} ${y} Td`, `${LINE} TL`];
      for (const line of segment) {
        ops.push(`<${toCidHex(line, cmap)}> Tj`, "T*"); y -= LINE;
      }
      ops.push("ET");
      const contentId = add(stream(encoder.encode(ops.join("\n")), ""));
      const pageId = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${type0Id} 0 R >> >> /Contents ${contentId} 0 R >>`);
      kids.push(pageId);
      if (lines.length === 0) break;
    }
  }
  objects[pagesId - 1] = encoder.encode(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(id => `${id} 0 R`).join(" ")}] >>`);
  objects[catalogId - 1] = encoder.encode(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  return assemble(objects, catalogId);
}

export function wrap(text: string): string[] {
  const estimate = new Map<number, number>();
  return wrapMeasured(text, estimate);
}
function wrapMeasured(text: string, widths: Map<number, number>): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (!raw) { out.push(""); continue; }
    let rest = raw;
    while (lineWidth(rest, widths) > MAX_WIDTH) {
      let split = 0, lastSpace = -1;
      for (const char of rest) { if (char === " ") lastSpace = split; split += char.length; if (lineWidth(rest.slice(0, split), widths) > MAX_WIDTH) break; }
      if (lastSpace > 0) split = lastSpace;
      if (split < 1) split = Math.max(1, [...rest][0]?.length ?? 1);
      out.push(rest.slice(0, split)); rest = rest.slice(split).replace(/^ +/, "");
    }
    out.push(rest);
  }
  return out;
}
function lineWidth(text: string, widths: Map<number, number>): number {
  let total = 0; for (const char of text) total += widths.get(char.codePointAt(0)!) ?? 560; return total;
}

function readCmap(data: Uint8Array): Map<number, number> {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (p: number) => v.getUint16(p, false), u32 = (p: number) => v.getUint32(p, false);
  const tableCount = u16(4); let cmapOffset = -1;
  for (let i = 0; i < tableCount; i++) { const p = 12 + i * 16; if (ascii(data, p, 4) === "cmap") cmapOffset = u32(p + 8); }
  if (cmapOffset < 0) throw new Error("Bundled font has no character map.");
  const count = u16(cmapOffset + 2); let chosen = -1, format = 0;
  for (let i = 0; i < count; i++) {
    const p = cmapOffset + 4 + i * 8, sub = cmapOffset + u32(p + 4), f = u16(sub);
    if (f === 12) { chosen = sub; format = f; break; }
    if (f === 4 && chosen < 0) { chosen = sub; format = f; }
  }
  if (chosen < 0) throw new Error("Bundled font character map is unsupported.");
  const map = new Map<number, number>();
  if (format === 12) {
    const groups = u32(chosen + 12);
    for (let i = 0; i < groups; i++) { const p = chosen + 16 + i * 12, start = u32(p), end = u32(p + 4), base = u32(p + 8);
      for (let cp = start; cp <= end && cp <= 0xffff; cp++) { const gid = base + cp - start; if (gid) map.set(cp, gid); }
    }
  } else {
    const segCount = u16(chosen + 6) / 2, endBase = chosen + 14, startBase = endBase + segCount * 2 + 2, deltaBase = startBase + segCount * 2, rangeBase = deltaBase + segCount * 2;
    for (let i = 0; i < segCount; i++) {
      const end = u16(endBase + i * 2), start = u16(startBase + i * 2), delta = v.getInt16(deltaBase + i * 2, false), roPos = rangeBase + i * 2, ro = u16(roPos);
      for (let cp = start; cp <= end && cp !== 0xffff; cp++) {
        let gid = ro === 0 ? (cp + delta) & 0xffff : u16(roPos + ro + (cp - start) * 2);
        if (ro !== 0 && gid) gid = (gid + delta) & 0xffff;
        if (gid) map.set(cp, gid);
      }
    }
  }
  return map;
}
function readWidths(data: Uint8Array, cmap: Map<number, number>): Map<number, number> {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength), u16 = (p: number) => v.getUint16(p, false), u32 = (p: number) => v.getUint32(p, false);
  let head = -1, hhea = -1, maxp = -1, hmtx = -1;
  for (let i = 0; i < u16(4); i++) { const p = 12 + i * 16, tag = ascii(data, p, 4), offset = u32(p + 8); if (tag === "head") head = offset; if (tag === "hhea") hhea = offset; if (tag === "maxp") maxp = offset; if (tag === "hmtx") hmtx = offset; }
  if ([head, hhea, maxp, hmtx].some(offset => offset < 0)) throw new Error("Bundled font metrics are unavailable.");
  const units = u16(head + 18), metrics = u16(hhea + 34), glyphCount = u16(maxp + 4), advances: number[] = [];
  for (let i = 0; i < metrics; i++) advances.push(u16(hmtx + i * 4));
  const last = advances.at(-1) ?? units * .6;
  for (let i = metrics; i < glyphCount; i++) advances.push(last);
  const result = new Map<number, number>();
  for (const [cp, gid] of cmap) if (gid < advances.length) result.set(cp, Math.round(advances[gid] * 1000 / units));
  return result;
}
function toCidHex(s: string, cmap: Map<number, number>): string {
  let out = "";
  for (const char of s) { const cp = char.codePointAt(0)!; out += (cp <= 0xffff && cmap.has(cp) ? cp : 0x25a1).toString(16).padStart(4, "0"); }
  return out.toUpperCase();
}
function toUnicode(cmap: Map<number, number>): string {
  const entries = [...cmap.keys()].filter(cp => cp >= 32).sort((a, b) => a - b);
  const lines = ["/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap", "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def", "/CMapName /Lato-UCS def", "/CMapType 2 def", "1 begincodespacerange", "<0000> <FFFF>", "endcodespacerange"];
  for (let i = 0; i < entries.length; i += 100) {
    const group = entries.slice(i, i + 100); lines.push(`${group.length} beginbfchar`);
    for (const cp of group) lines.push(`<${cp.toString(16).padStart(4, "0")}> <${cp.toString(16).padStart(4, "0")}>`);
    lines.push("endbfchar");
  }
  lines.push("endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end"); return lines.join("\n");
}
function stream(data: Uint8Array, extra: string): Uint8Array { return concat(encoder.encode(`<< /Length ${data.length}${extra ? ` ${extra}` : ""} >>\nstream\n`), data, encoder.encode("\nendstream")); }
function assemble(objects: Uint8Array[], root: number): Uint8Array {
  const parts: Uint8Array[] = [encoder.encode("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n")], offsets = [0]; let length = parts[0].length;
  objects.forEach((obj, i) => { offsets.push(length); const piece = concat(encoder.encode(`${i + 1} 0 obj\n`), obj, encoder.encode("\nendobj\n")); parts.push(piece); length += piece.length; });
  const xref = length; let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) tail += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root ${root} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  parts.push(encoder.encode(tail)); return concat(...parts);
}
function concat(...parts: Uint8Array[]): Uint8Array { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; }
function ascii(data: Uint8Array, start: number, length: number): string { return String.fromCharCode(...data.slice(start, start + length)); }
