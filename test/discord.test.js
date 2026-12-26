/**
 * Discord's /tz: the typed text as a link, and the endpoint's answers, with
 * Discord's API replaced.
 */
import { handleDiscord } from "../src/discord.js";
import { COMMANDS, commandPath } from "../src/lib/discord-command.js";
import { expect, section } from "./harness.js";

section("what's typed after /tz");
const path = (time, name) => {
  const read = commandPath({ time, name });
  return read.path ? decodeURIComponent(read.path) : `error: ${read.error}`;
};
for (const [time, expected] of [
  ["10am nyc lon tok", "/10am,nyc,lon,tok"],
  ["10am nyc,lon, tok", "/10am,nyc,lon,tok"],
  ["10am,nyc,lon", "/10am,nyc,lon"],
  ["10 am nyc", "/10am,nyc"],
  ["10:30 PM nyc", "/10:30PM,nyc"],
  ["22:30 lon", "/22:30,lon"],
  ["2pm - 3pm nyc", "/2pm-3pm,nyc"],
  ["2 to 3pm nyc", "/2-3pm,nyc"],
  ["10am+45m nyc", "/10am+45m,nyc"],
  ["fri 10am nyc", "/fri/10am,nyc"],
  ["tomorrow 9am sf", "/tomorrow/9am,sf"],
  ["dec 3 10am nyc", "/dec3/10am,nyc"],
  ["3 dec 10am nyc", "/3dec/10am,nyc"],
  ["2027-01-05 10am nyc", "/2027-01-05/10am,nyc"],
  ["weekly fri 10am nyc", "/weekly/fri/10am,nyc"],
  ["every mon 10am nyc", "/every-mon/10am,nyc"],
  ["10am Europe/London gmt+5", "/10am,Europe/London,gmt+5"],
  ["10am sat nyc", "/10am,sat,nyc"],
  ["now nyc lon", "/now,nyc,lon"],
  ["nyc lon", "/now,nyc,lon"],
])
  expect(time, path(time), expected);
expect("a name", path("fri 10am nyc", "Team sync"), "/Team-sync/fri/10am,nyc");
expect(
  "hyphens in a name",
  path("10am nyc", "Pre-launch - go/no"),
  "/Pre--launch---go-no/10am,nyc",
);
expect("no zone", path("10am").startsWith("error: Add a time zone"), true);
expect("zones before the time", path("nyc 10am lon").startsWith('error: "nyc" isn\'t a day'), true);
expect("a name that is a day", path("10am nyc", "Friday").startsWith("error:"), true);
expect("nothing", path("  ").startsWith("error: Type a time"), true);

section("each part in its own option");
const filled = (options) => {
  const read = commandPath(options);
  return read.path ? decodeURIComponent(read.path) : `error: ${read.error}`;
};
for (const [options, expected] of [
  [{ time: "10am", zones: "nyc lon tok" }, "/10am,nyc,lon,tok"],
  [{ time: "10 am", zones: "nyc, lon" }, "/10am,nyc,lon"],
  [
    { time: "2 - 3pm", zones: "sf nyc", day: "fri", name: "Team sync" },
    "/Team-sync/fri/2-3pm,sf,nyc",
  ],
  [{ time: "22", zones: "lon", day: "3 dec" }, "/3dec/22,lon"],
  [{ time: "10am", zones: "nyc", day: "dec 3" }, "/dec3/10am,nyc"],
  [{ time: "10am", zones: "nyc", day: "2027-01-05" }, "/2027-01-05/10am,nyc"],
  [{ time: "10am", zones: "nyc", day: "fri", repeat: "weekly" }, "/weekly/fri/10am,nyc"],
  [{ time: "10am", zones: "sat nyc" }, "/10am,sat,nyc"],
  [{ time: "now", zones: "nyc lon" }, "/now,nyc,lon"],
  [{ time: "fri 10am", zones: "nyc" }, "/fri/10am,nyc"],
])
  expect(JSON.stringify(options), filled(options), expected);
expect(
  "a time that isn't one",
  filled({ time: "noonish", zones: "nyc" }).startsWith('error: "noonish" isn\'t a time'),
  true,
);
expect(
  "a day that isn't one",
  filled({ time: "10am", zones: "nyc", day: "someday" }).startsWith(
    'error: "someday" isn\'t a day',
  ),
  true,
);
expect(
  "two days",
  filled({ time: "fri 10am", zones: "nyc", day: "mon" }).startsWith("error:"),
  true,
);

expect(
  "now on a day",
  filled({ time: "now", zones: "nyc", day: "fri" }).startsWith("error: now shows"),
  true,
);

section("the command Discord is given");
expect("both names", COMMANDS.map(({ name }) => name).join(), "tz,time");
const [{ options: given }] = COMMANDS;
const required = given.map((option) => Boolean(option.required));
expect("required options first", required.join(), [...required].sort((a, b) => b - a).join());
expect(
  "descriptions within 100 characters",
  given.every(({ description }) => description.length <= 100),
  true,
);

section("the endpoint");
const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
const hex = (buffer) => Buffer.from(buffer).toString("hex");
const env = { DISCORD_PUBLIC_KEY: hex(await crypto.subtle.exportKey("raw", keys.publicKey)) };
const ORIGIN = "https://v2.timezone.fyi";

const png = new Uint8Array([137, 80, 78, 71]);
let card = () => new Response(png);
let cardFor;
let waiting;
const ctx = { waitUntil: (promise) => (waiting = promise) };

async function post(interaction, { signedAs = interaction, settings = env } = {}) {
  const timestamp = "1798200000";
  const text = new TextEncoder().encode(timestamp + JSON.stringify(signedAs));
  const signature = hex(await crypto.subtle.sign("Ed25519", keys.privateKey, text));
  waiting = undefined;
  const request = new Request(`${ORIGIN}/_/discord`, {
    method: "POST",
    headers: { "X-Signature-Ed25519": signature, "X-Signature-Timestamp": timestamp },
    body: JSON.stringify(interaction),
  });
  return handleDiscord(request, settings, ctx, ORIGIN, async (event) => {
    cardFor = event.path;
    return card();
  });
}
const tz = (time, name) => ({
  type: 2,
  application_id: "1",
  token: "t",
  data: {
    name: "tz",
    options: [{ name: "time", value: time }, ...(name ? [{ name: "name", value: name }] : [])],
  },
});

const real = globalThis.fetch;
let sent;
globalThis.fetch = async (url, init) => {
  sent = { url, method: init.method, form: init.body };
  return new Response("{}");
};

expect("a ping", (await (await post({ type: 1 })).json()).type, 1);
expect("a changed body", (await post({ type: 1 }, { signedAs: { type: 2 } })).status, 401);
const unsigned = new Request(`${ORIGIN}/_/discord`, { method: "POST", body: "{}" });
expect("no signature", (await handleDiscord(unsigned, env, ctx, ORIGIN)).status, 401);
expect("no key set", (await post({ type: 1 }, { settings: {} })).status, 404);

expect(
  "a card is coming",
  (await (await post(tz("2027-01-05 10am nyc lon", "Sync"))).json()).type,
  5,
);
await waiting;
expect(
  "edits that answer",
  `${sent.method} ${sent.url}`,
  "PATCH https://discord.com/api/v10/webhooks/1/t/messages/@original",
);
expect("draws the event", cardFor, "/Sync/2027-01-05/10am,nyc,lon");
let payload = JSON.parse(sent.form.get("payload_json"));
expect(
  "the link and the reader's time",
  payload.content,
  "<https://v2.timezone.fyi/Sync/2027-01-05/10am,nyc,lon>\nYour time: <t:1799161200:F>",
);
expect("the image", hex(await sent.form.get("files[0]").arrayBuffer()), hex(png));
expect("described", payload.attachments[0].description, "10am NYC · 3pm LON");
expect("pings nobody", JSON.stringify(payload.allowed_mentions), '{"parse":[]}');

const options = { time: "10am", zones: "nyc lon", day: "2027-01-05", name: "Sync" };
await post({
  ...tz(""),
  data: { name: "tz", options: Object.entries(options).map(([name, value]) => ({ name, value })) },
});
await waiting;
expect("separate options draw the same event", cardFor, "/Sync/2027-01-05/10am,nyc,lon");

cardFor = undefined;
const asTime = tz("2027-01-05 10am nyc lon", "Sync");
asTime.data.name = "time";
await post(asTime);
await waiting;
expect("/time draws it too", cardFor, "/Sync/2027-01-05/10am,nyc,lon");
const unknown = { ...asTime, data: { ...asTime.data, name: "other" } };
expect("another command is refused", (await (await post(unknown)).json()).type, 4);

await post(tz("10am nyc"));
await waiting;
expect("a time with no day names it", /^\/\d{4}-\d\d-\d\d\/10am,nyc$/.test(cardFor), true);
await post(tz("weekly fri 10am nyc"));
await waiting;
expect("a repeat keeps its first day", /^\/weekly\/\d{4}-\d\d-\d\d\/10am,nyc$/.test(cardFor), true);

card = () => new Response("", { status: 500 });
const logError = console.error;
console.error = () => {};
await post(tz("2027-01-05 10am nyc"));
await waiting;
console.error = logError;
payload = JSON.parse(sent.form.get("payload_json"));
expect("no card: the times as text", payload.content.startsWith("10am NYC\n<https"), true);
expect("and no attachment", sent.form.get("files[0]"), null);

const wrong = await (await post(tz("10am nowhere"))).json();
expect("an unknown zone is told privately", `${wrong.type} ${wrong.data.flags}`, "4 64");
expect("and nothing is drawn", waiting, undefined);
globalThis.fetch = real;
