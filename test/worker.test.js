/**
 * The v1.timezone.fyi proxy (v1/worker.js), with Netlify's answers replaced.
 */
import v1 from "../v1/worker.js";
import { expect } from "./harness.js";

console.log("\nv1.timezone.fyi");
const real = globalThis.fetch;
let asked;
const netlify = (body, init) => {
  globalThis.fetch = async (request) => {
    asked = request.url;
    return new Response(body, init);
  };
};
const get = (url, headers) => v1.fetch(new Request(url, { headers }));

netlify("location=https%3A%2F%2Ftimezone-fyi.netlify.app%2F10am", {
  headers: { "Content-Type": "text/html", ETag: "x" },
});
const page = await get("https://v1.timezone.fyi/10am,nyc,lon?a=1");
expect(
  "asks Netlify for the same link",
  asked,
  "https://timezone-fyi.netlify.app/10am,nyc,lon?a=1",
);
expect("calendar links say v1", await page.text(), "location=https%3A%2F%2Fv1.timezone.fyi%2F10am");
expect("the old ETag is gone", page.headers.get("ETag"), null);

netlify(new Uint8Array([255, 216, 0]), { headers: { "Content-Type": "image/jpeg" } });
const image = await get("https://v1.timezone.fyi/og?path=/10am,nyc");
expect("an image passes through", new Uint8Array(await image.arrayBuffer()).join(), "255,216,0");

netlify("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });
expect("so does a 404", (await get("https://v1.timezone.fyi/x")).status, 404);

const http = await get("http://v1.timezone.fyi/10am,nyc", { "X-Forwarded-Proto": "http" });
expect("http goes to https", http.headers.get("Location"), "https://v1.timezone.fyi/10am,nyc");
globalThis.fetch = real;
