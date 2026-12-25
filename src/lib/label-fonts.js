// Fonts for an event name the bundled Inter subset can't draw: 会議, Встреча,
// 회의. Google Fonts cuts a font down to the characters asked for, so each is a
// few kilobytes, fetched only when an image with such a name is first drawn.
// The request carries the characters sorted, each once, and nothing else of
// the link.

const API = "https://fonts.googleapis.com/css2";
const TIMEOUT = 3000; // ms, for all of a label's fonts
const MAX_CHARACTERS = 80; // more than fit on the image

// Which family draws which characters. A character may be in more than one (a
// kanji in the Japanese and Chinese ones): the first that has it wins.
const FAMILIES = [
  [/[\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Latin}\u2000-\u20cf]|[\u0300-\u036f]/u, "Inter"],
  [/[\p{Script=Han}\p{scx=Hiragana}\p{scx=Katakana}\u3000-\u303f\uff00-\uffef]/u, "Noto Sans JP"],
  [/\p{Script=Han}/u, "Noto Sans SC"],
  [/\p{Script=Han}/u, "Noto Sans TC"],
  [/\p{Script=Hangul}/u, "Noto Sans KR"],
  [/\p{scx=Arabic}/u, "Noto Sans Arabic"],
  [/\p{Script=Hebrew}/u, "Noto Sans Hebrew"],
  [/\p{Script=Thai}/u, "Noto Sans Thai"],
  [/\p{scx=Devanagari}/u, "Noto Sans Devanagari"],
];

// in: a TrueType or OpenType file
// out: { character: advance width in em } for those of `characters` it draws,
//      or null if the bytes aren't such a font
export function glyphWidths(bytes, characters) {
  try {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = v.getUint32(0);
    if (version !== 0x00010000 && version !== 0x4f54544f) return null;
    const tables = {};
    for (let i = 0; i < v.getUint16(4); i++) {
      const at = 12 + i * 16;
      tables[String.fromCharCode(...bytes.subarray(at, at + 4))] = v.getUint32(at + 8);
    }
    const unitsPerEm = v.getUint16(tables.head + 18);
    const metricCount = v.getUint16(tables.hhea + 34);
    const glyphOf = cmapReader(v, tables.cmap);
    const widths = {};
    for (const c of characters) {
      const glyph = glyphOf(c.codePointAt(0));
      if (glyph)
        widths[c] = v.getUint16(tables.hmtx + Math.min(glyph, metricCount - 1) * 4) / unitsPerEm;
    }
    return widths;
  } catch {
    return null; // cut short, or a table missing
  }
}

// The font's map from code point to glyph number (0: none), from its Unicode
// subtables of format 4 or 12, the two in use
function cmapReader(v, cmap) {
  const subtables = [];
  for (let i = 0; i < v.getUint16(cmap + 2); i++) {
    const platform = v.getUint16(cmap + 4 + i * 8);
    if (platform === 0 || platform === 3) subtables.push(cmap + v.getUint32(cmap + 8 + i * 8));
  }
  const inFormat4 = (at, code) => {
    const segX2 = v.getUint16(at + 6);
    for (let i = 0; i < segX2; i += 2) {
      if (v.getUint16(at + 14 + i) < code) continue;
      const start = v.getUint16(at + 16 + segX2 + i);
      if (start > code) return 0;
      const delta = v.getUint16(at + 16 + segX2 * 2 + i);
      const rangeAt = at + 16 + segX2 * 3 + i;
      const range = v.getUint16(rangeAt);
      if (!range) return (code + delta) & 0xffff;
      const glyph = v.getUint16(rangeAt + range + (code - start) * 2);
      return glyph && (glyph + delta) & 0xffff;
    }
    return 0;
  };
  const inFormat12 = (at, code) => {
    for (let i = 0; i < v.getUint32(at + 12); i++) {
      const group = at + 16 + i * 12;
      if (code >= v.getUint32(group) && code <= v.getUint32(group + 4))
        return v.getUint32(group + 8) + code - v.getUint32(group);
    }
    return 0;
  };
  return (code) => {
    for (const at of subtables) {
      const format = v.getUint16(at);
      const glyph =
        format === 12
          ? inFormat12(at, code)
          : format === 4 && code < 0xffff
            ? inFormat4(at, code)
            : 0;
      if (glyph) return glyph;
    }
    return 0;
  };
}

async function fetchFont(family, characters, signal) {
  const text = encodeURIComponent([...characters].sort().join(""));
  const css = await fetch(`${API}?family=${family.replace(/ /g, "+")}:wght@700&text=${text}`, {
    // Google picks the file format by browser. To one it doesn't know it gives
    // TrueType, the only kind the renderer reads.
    headers: { "User-Agent": "timezone.fyi" },
    signal,
  });
  // 400, here or for the file, is its answer when the family has none of the
  // characters
  if (css.status === 400) return null;
  if (!css.ok) throw new Error(`Google Fonts answered ${css.status} for ${family}`);
  const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/.exec(await css.text())?.[1];
  if (!url) throw new Error(`No font file for ${family}`);
  const file = await fetch(url, { signal });
  if (file.status === 400) return null;
  if (!file.ok) throw new Error(`The ${family} file answered ${file.status}`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const widths = glyphWidths(bytes, characters);
  if (!widths) throw new Error(`The ${family} file isn't TrueType`);
  return { bytes, widths };
}

// in: the characters the bundled font lacks
// out: { families, fonts, widths, failed }: family names and files in the order
//      to try them, and each character's width in em. A character no family
//      has (an emoji) is in none of them. `failed` is true when a fetch failed,
//      so an image drawn without it shouldn't be kept.
export async function labelFonts(characters) {
  const out = { families: [], fonts: [], widths: {}, failed: false };
  let left = characters.slice(0, MAX_CHARACTERS);
  const signal = AbortSignal.timeout(TIMEOUT);
  for (const [script, family] of FAMILIES) {
    const wanted = left.filter((c) => script.test(c));
    if (!wanted.length) continue;
    try {
      const font = await fetchFont(family, wanted, signal);
      if (!font || !Object.keys(font.widths).length) continue;
      if (family !== "Inter") out.families.push(family);
      out.fonts.push(font.bytes);
      Object.assign(out.widths, font.widths);
      left = left.filter((c) => !(c in font.widths));
    } catch (error) {
      console.error(`label font: ${error.message}`);
      out.failed = true;
    }
  }
  return out;
}
