// Discord's /tz command, also called /time: its definition, and what someone filled in as a
// link's path. time "10am" and zones "nyc lon" → "/10am,nyc,lon".
import { readDate, readRecurrence } from "./parse-path.js";

const STRING = 3;

// Sent to Discord by scripts/discord-setup.mjs. Run it again after a change.
const COMMAND = {
  type: 1,
  description: "Show a time in several time zones, as a timezone.fyi card",
  // Discord wants the required ones first
  options: [
    {
      type: STRING,
      name: "time",
      description: "In the first zone: 10am, 14:30, 2-3pm, or now",
      required: true,
      max_length: 200,
    },
    {
      type: STRING,
      name: "zones",
      description: "Cities, airports or zones, the first one's time first: nyc lon tok",
      required: true,
      max_length: 200,
    },
    {
      type: STRING,
      name: "day",
      description: "fri, tomorrow, dec 3 or 2027-01-05. Today if left out",
      max_length: 40,
    },
    {
      type: STRING,
      name: "repeat",
      description: "How often it happens",
      choices: ["daily", "weekdays", "weekly", "monthly", "yearly"].map((value) => ({
        name: value,
        value,
      })),
    },
    {
      type: STRING,
      name: "name",
      description: "What the event is called: Team sync",
      max_length: 80,
    },
  ],
};

// Discord has no aliases, so each name is a command of its own
export const COMMANDS = ["tz", "time"].map((name) => ({ name, ...COMMAND }));

const MONTH_DAY =
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)([a-z]*)\s+(\d{1,2})(?=[\s,]|$)/gi;
const DAY_MONTH = /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)([a-z]*)\b/gi;
const TIME = /^(now(24)?|\d{1,4}(([:.h]\d\d)|:|h)?([ap]m?)?([-+].*)?)$/i;

// A name as a path segment: the reverse of decodePrettyComponent. A slash
// would start another segment, so it becomes a space.
function labelSegment(name) {
  return name
    .replace(/[/\s]+/g, " ")
    .trim()
    .replace(/ - |-| /g, (s) => ({ " - ": "---", "-": "--", " ": "-" })[s]);
}

// Text as words, with the pieces a person writes with spaces pulled together:
// "10 am", "2pm - 3pm", "dec 3", "every mon"
const wordsOf = (text) =>
  text
    .trim()
    .replace(/(\d)\s+([ap]m)\b/gi, "$1$2")
    .replace(/(\d(?:[ap]m?)?)\s*(?:[-–—]|\bto\b)\s*(?=\d)/gi, "$1-")
    .replace(MONTH_DAY, "$1$2$3")
    .replace(DAY_MONTH, "$1$2$3")
    .replace(/\bevery\s+(?=[a-z])/gi, "every-")
    .split(/[\s,]+/)
    .filter(Boolean);

// in: the command's options, { time, zones, day, repeat, name }. A server set up
//     before zones had its own option sends everything in time: "fri 10am nyc".
// out: { path } still to be read by parsePath, or { error }
export function commandPath({ time = "", zones = "", day = "", repeat: often = "", name = "" }) {
  const typed = wordsOf(time);
  const places = zones.split(/[\s,]+/).filter(Boolean);
  if (places.length && !typed.some((word) => TIME.test(word) && !readDate(word)))
    return { error: `"${time.trim()}" isn't a time. Try 10am, 14:30, 2-3pm or now` };
  const days = wordsOf(day);
  if (days.length > 1 || (days.length && !readDate(days[0]) && !readRecurrence(days[0])))
    return { error: `"${day.trim()}" isn't a day. Try fri, tomorrow, dec 3 or 2027-01-05` };
  if (/^now/i.test(typed[0] ?? "") && (days.length || often))
    return { error: "now shows the current time, so it can't have a day or a repeat" };
  const words = [often, ...days, ...typed, ...places].filter(Boolean);
  if (!words.length) return { error: "Type a time and its zones: 10am nyc lon tok" };

  const at = words.findIndex((word) => TIME.test(word) && !readDate(word));
  const before = at < 0 ? [] : words.slice(0, at);
  let date;
  let repeat;
  for (const word of before) {
    if (!date && readDate(word)) date = word;
    else if (!repeat && readRecurrence(word)) repeat = word;
    else
      return {
        error: `"${word}" isn't a day or a repeat. Put the zones after the time: 10am nyc lon`,
      };
  }
  // No time: a live clock in these zones
  const tail = at < 0 ? ["now", ...words] : words.slice(at);
  if (tail.length < 2) return { error: `Add a time zone after the time: ${words.join(" ")} nyc` };

  const label = labelSegment(name);
  // A name that reads as a date or a repeat ("Friday") would become one
  if (label && !date && !repeat && (readDate(label) || readRecurrence(label)))
    return {
      error: `"${name.trim()}" reads as a day. Add a word to the name: ${name.trim()} call`,
    };
  const segments = [label, repeat, date, tail.join(",")].filter(Boolean);
  return { path: `/${segments.map(encodeURIComponent).join("/").replace(/%2C/g, ",")}` };
}
