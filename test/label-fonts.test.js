/**
 * Fonts for event names the bundled Inter subset can't draw: reading a font's
 * widths, choosing families, and what happens when a fetch fails. No network:
 * fetch is replaced by one that answers with the bundled Inter file.
 */
import { readFileSync } from "node:fs";
import { glyphWidths, labelFonts } from "../src/lib/label-fonts.js";
import { expect } from "./harness.js";

const file = (name) =>
  new Uint8Array(readFileSync(new URL(`../src/fonts/${name}`, import.meta.url)));
const inter = file("Inter-Bold.subset.ttf");
const metrics = JSON.parse(
  readFileSync(new URL("../src/fonts/inter-metrics.json", import.meta.url), "utf8"),
);

console.log("\nReading a font");
const widths = glyphWidths(inter, ["A", "é", "…", "会"]);
expect("A's width is the one fontTools measured", widths.A.toFixed(4), metrics[700].A.toFixed(4));
expect("…'s too", widths["…"].toFixed(4), metrics[700]["…"].toFixed(4));
expect("a character it lacks isn't listed", "会" in widths, false);
expect("not a font", glyphWidths(new TextEncoder().encode("<html>nope</html>"), ["A"]), null);
expect("a font cut short", glyphWidths(inter.slice(0, 300), ["A"]), null);

console.log("\nFetching");
const real = globalThis.fetch;
const errors = console.error;
console.error = () => {};
let asked = [];
const answer = (css) => {
  asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return String(url).includes("googleapis") ? css() : new Response(inter);
  };
};
const good = () =>
  new Response("src: url(https://fonts.gstatic.com/l/font?kit=x) format('truetype');");

answer(good);
await labelFonts(["議", "会"]);
expect(
  "kanji ask the Japanese font first",
  asked[0].includes("family=Noto+Sans+JP:wght@700"),
  true,
);
expect("the characters go sorted", asked[0].endsWith(encodeURIComponent("会議")), true);

answer(good);
await labelFonts(["😀"]);
expect("an emoji asks for nothing", asked.length, 0);

answer(good);
await labelFonts([..."बैठक"]);
expect("a vowel sign goes with its script", asked.filter((u) => u.includes("css2")).length, 1);

answer(() => new Response("", { status: 400 }));
expect("a family without the characters isn't a failure", (await labelFonts(["会"])).failed, false);

answer(() => new Response("", { status: 503 }));
const down = await labelFonts(["会"]);
expect("a failed fetch is marked", down.failed, true);
expect("…and gives no fonts", down.fonts.length, 0);

globalThis.fetch = real;
console.error = errors;
