// Connects a Discord application to the Worker: stores its public key, points
// it at /_/discord, and adds /tz and /time to one server. Safe to run again, and needed
// again when COMMANDS changes. See "Discord" in the README.
//
//   npm run discord:setup -- <server id> [--v2]
//
// Asks for the application's bot token and doesn't show or store it.
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { COMMANDS } from "../src/lib/discord-command.js";

const args = process.argv.slice(2);
const production = !args.includes("--v2");
const guild = args.find((arg) => /^\d{15,}$/.test(arg));
if (!guild) {
  console.error("Usage: npm run discord:setup -- <server id> [--v2]");
  process.exit(1);
}
const origin = production ? "https://timezone.fyi" : "https://v2.timezone.fyi";

// readline echoes what's typed through this, so muting it hides the token
let muted = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!muted) process.stdout.write(chunk);
    done();
  },
});
const readline = createInterface({ input: process.stdin, output, terminal: true });

async function askHidden(question) {
  process.stdout.write(question);
  muted = true;
  const answer = await readline.question("");
  muted = false;
  process.stdout.write("\n");
  return answer.trim();
}

const token = process.env.DISCORD_BOT_TOKEN || (await askHidden("Bot token (hidden): "));

async function discord(method, path, body) {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method,
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

try {
  const app = await discord("GET", "/applications/@me");
  // This replaces how the application receives commands, so never do it to one
  // that already has its own
  const endpoint = `${origin}/_/discord`;
  const current = app.interactions_endpoint_url;
  const ours = ["https://timezone.fyi/_/discord", "https://v2.timezone.fyi/_/discord"];
  if (current && !ours.includes(current))
    throw new Error(`${app.name} already sends its commands to ${current}. Use a new application.`);
  const go = await readline.question(`Connect "${app.name}" to ${endpoint}? [y/N] `);
  if (!/^y/i.test(go)) throw new Error("Stopped. Nothing was changed.");

  console.log("Storing the public key in the Worker");
  const put = spawnSync(
    "npx",
    ["wrangler", "secret", "put", "DISCORD_PUBLIC_KEY", `--env=${production ? "production" : ""}`],
    { input: app.verify_key, stdio: ["pipe", "inherit", "inherit"] },
  );
  if (put.status !== 0) throw new Error("wrangler couldn't store the key.");

  // Discord checks the endpoint as it's set. The key takes a moment to reach it.
  for (let attempt = 1; ; attempt++) {
    try {
      await discord("PATCH", "/applications/@me", { interactions_endpoint_url: endpoint });
      break;
    } catch (error) {
      if (attempt === 6) throw error;
      await new Promise((done) => setTimeout(done, 5000));
    }
  }
  console.log(`Commands go to ${endpoint}`);

  console.log("\nAdd the application to the server, if it isn't there yet:");
  console.log(
    `https://discord.com/oauth2/authorize?client_id=${app.id}&scope=applications.commands&guild_id=${guild}`,
  );
  await readline.question("Press Return once it's added. ");

  for (const command of COMMANDS) {
    await discord("POST", `/applications/${app.id}/guilds/${guild}/commands`, command);
    console.log(`/${command.name} is ready.`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  readline.close();
}
