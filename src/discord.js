// Discord sends each use of /tz or /time here (POST /_/discord) and takes the answer
// from the response. The card can take longer to draw than the 3 seconds
// Discord waits, so the response says one is coming, and the card is attached
// to it afterwards.
import { COMMANDS, commandPath } from "./lib/discord-command.js";
import { resolveEvent } from "./lib/event.js";
import { parsePath } from "./lib/parse-path.js";

const API = "https://discord.com/api/v10";
const PING = 1;
const COMMAND = 2;
const MESSAGE = 4;
const DEFERRED_MESSAGE = 5;
const EPHEMERAL = 64;

const bytes = (hex) =>
  Uint8Array.from(hex?.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

// Whether Discord signed this request. It sends bad signatures on purpose, and
// turns an endpoint off that accepts them.
async function signedByDiscord(request, body, publicKey) {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");
  if (!signature || !timestamp) return false;
  try {
    const key = await crypto.subtle.importKey("raw", bytes(publicKey), "Ed25519", false, [
      "verify",
    ]);
    const signed = new TextEncoder().encode(timestamp + body);
    return await crypto.subtle.verify("Ed25519", key, bytes(signature), signed);
  } catch {
    return false;
  }
}

// Only the person who typed the command sees this
const privately = (content) =>
  Response.json({
    type: MESSAGE,
    data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
  });

// in: a path from commandPath
// out: the event, with any relative date written into its path, or { error }
function readEvent(path, now) {
  let model = parsePath(path);
  if (model.kind === "error") return { error: model.message };
  let event = resolveEvent(model, now);
  if (event.redirect) {
    model = parsePath(event.redirect);
    event = resolveEvent(model, now);
  }
  // A time with no day means today. The link in a message is read later, so
  // it names the day.
  if (event.floating) {
    const segments = event.path.split("/");
    segments.splice(-1, 0, event.dateIso);
    event = resolveEvent(parsePath(segments.join("/")), now);
  }
  return event;
}

// The link in <>, so Discord doesn't add its own preview under the card, and
// the start in each reader's own time zone, which Discord fills in
function messageText(event, origin) {
  const link = `<${origin}${event.path}>`;
  return event.live ? link : `${link}\nYour time: <t:${Math.round(event.start / 1000)}:F>`;
}

async function attachCard(interaction, event, origin, getCard) {
  const url = `${API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`;
  const payload = { content: messageText(event, origin), allowed_mentions: { parse: [] } };
  let body;
  try {
    const card = await getCard(event);
    if (!card.ok) throw new Error(`card.png answered ${card.status}`);
    payload.attachments = [
      { id: 0, filename: "timezone.png", description: event.timesText.slice(0, 1024) },
    ];
    body = new FormData();
    body.append("payload_json", JSON.stringify(payload));
    body.append(
      "files[0]",
      new Blob([await card.arrayBuffer()], { type: "image/png" }),
      "timezone.png",
    );
  } catch (error) {
    // Send the times as text, so the message doesn't stay on "thinking"
    console.error("discord: no card", error);
    delete payload.attachments;
    payload.content = `${event.timesText}\n${payload.content}`;
    body = new FormData();
    body.append("payload_json", JSON.stringify(payload));
  }
  const sent = await fetch(url, { method: "PATCH", body });
  if (!sent.ok) console.error("discord: edit answered", sent.status, await sent.text());
}

// in: the request, and getCard(event), which gives the card.png response
export async function handleDiscord(request, env, ctx, origin, getCard) {
  if (!env.DISCORD_PUBLIC_KEY) return new Response("Not found", { status: 404 });
  const body = await request.text();
  if (!(await signedByDiscord(request, body, env.DISCORD_PUBLIC_KEY)))
    return new Response("Bad signature", { status: 401 });

  const interaction = JSON.parse(body);
  if (interaction.type === PING) return Response.json({ type: PING });
  if (interaction.type !== COMMAND || !COMMANDS.some(({ name }) => name === interaction.data?.name))
    return privately("This command isn't one timezone.fyi knows.");

  const options = Object.fromEntries(
    (interaction.data.options ?? []).map(({ name, value }) => [name, value]),
  );
  const { path, error } = commandPath(options);
  if (error) return privately(error);
  const event = readEvent(path, Date.now());
  if (event.error) return privately(event.error);

  ctx.waitUntil(attachCard(interaction, event, origin, getCard));
  return Response.json({ type: DEFERRED_MESSAGE });
}
