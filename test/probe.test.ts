/** The command that a person runs with their real key: what it asks, and that the key stays out of what it prints. */
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import type { ReadStream } from "node:tty";
import { expect, test } from "vitest";
import { send } from "../src/digitransit/http.js";
import { askHidden } from "../src/hidden.js";
import { probe } from "../src/probe.js";
import { asSeen, KEY } from "./emulator/digitransit.js";
import { fakeDigitransit } from "./support/setup.js";

/** When it was run with the real service: Wednesday 23 December 2026, 16:52:51 in Helsinki */
const THEN = 1_798_037_571_000;

async function run(key = KEY, prepare: (fake: Awaited<ReturnType<typeof fakeDigitransit>>) => void = () => undefined) {
  const fake = await fakeDigitransit();
  fake.now = () => THEN;
  fake.alerts = asSeen(THEN);
  prepare(fake);
  const lines: string[] = [];
  const fine = await probe(key, send, (line) => lines.push(line), { gapMs: 0, now: () => THEN });
  return { fake, fine, text: lines.join("\n") };
}

/** What it says under each title, without sizes and times, and without what depends on the order */
function sections(text: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let lines: string[] = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("# ")) found.set(line.slice(2), (lines = []));
    else if (line.trim() && !/^ {2}(as assumed|DIFFERENT)|^\S/.test(line)) lines.push(line.replace(/ {2}\[(.+)\] status (\d+), .*/, "[$1] $2").trimEnd());
  }
  return new Map([...found].map(([title, lines]) => [title, lines.toSorted()]));
}

test("asks about public places, says what was as assumed, and never prints the key", async () => {
  const { fake, fine, text } = await run();
  if (process.env["PROBE"]) console.log(text);
  expect(text).not.toContain("FAILED");
  expect(text).not.toContain("DIFFERENT");
  expect(fine).toBe(true);
  expect(text).toMatch(/Everything was as assumed\. \d+ requests in \d+ s\./);
  // With the pause between them that's still under a minute
  expect(fake.heard.length).toBeLessThan(75);
  expect(text).toContain("https://reittiopas.hsl.fi/en/reitti/Kamp");
  expect(text).not.toContain(KEY);
  // It says what it is, and takes nothing for somebody else's
  expect(new Set(fake.heard.map((h) => h.headers["user-agent"]))).toEqual(new Set([expect.stringMatching(/^hsl-mcp-app\/[\d.]+$/)]));
});

test("the imitation answers as the real service did", async () => {
  const [real, imitated] = [sections(readFileSync("test/emulator/observed-2026-12-23.txt", "utf8")), sections((await run()).text)];
  const compared = [...real.keys()].filter((title) => /^(The key|Place |"Tampere"|A stop by|The address|What HSL|Journey that|The same (with (fewer|less)|without)|From Kamppi|A wrong key)/.test(title));
  expect(compared).toHaveLength(21);
  for (const title of compared) expect(imitated.get(title), title).toEqual(real.get(title));
  // These depend on the minute: the imitated timetable has the same form, not every departure
  for (const title of real.keys()) if (/^(Journey now|Stops within|Departures|The next one)/.test(title)) expect(imitated.get(title)?.length, title).toBe(real.get(title)!.length);
});

test("stops at a key that doesn't work", async () => {
  const { fake, fine, text } = await run("f".repeat(32));
  expect(fine).toBe(false);
  expect(text).toContain("Digitransit doesn't know this key");
  expect(fake.heard).toHaveLength(1);
});

test("stops at a refusal, and keeps out a key that an answer repeats", async () => {
  const { fake, text } = await run(KEY, (fake) => {
    fake.instead = (h) => (h.path.endsWith("/search") ? { status: 429, body: `{"message":"Too many with ${KEY}"}` } : undefined);
  });
  expect(text).toContain("Too many with [key]");
  expect(text).toContain("Digitransit refused (status 429), so this stopped.");
  expect(text).not.toContain(KEY);
  expect(fake.heard).toHaveLength(2);
});

test("goes on when one answer isn't understood", async () => {
  const { text, fine } = await run(KEY, (fake) => {
    fake.instead = (h) => (h.name === "HslMcpAlerts" ? { status: 200, body: '{"data":null,"errors":[{"message":"Unknown field"}]}' } : undefined);
  });
  expect(text).toContain("it said: ");
  expect(text).toContain("FAILED: not understood, it refused the question");
  expect(text).toContain("# A wrong key");
  expect(fine).toBe(false);
});

test("the prompt shows nothing of what's typed or pasted", async () => {
  const input = Object.assign(new EventEmitter(), { isTTY: true, raw: false, setRawMode: (raw: boolean) => (input.raw = raw), pause: () => undefined, resume: () => undefined });
  let shown = "";
  const answer = askHidden("Key: ", input as unknown as ReadStream, { write: (text: string | Uint8Array) => Boolean((shown += String(text))) });
  expect(input.raw).toBe(true);
  input.emit("data", Buffer.from("abx\x7f"));
  input.emit("data", Buffer.from("\x1b[200~cd ef \x1b[201~\r"));
  expect(await answer).toBe("abcdef");
  expect([shown, input.raw, input.listenerCount("data")]).toEqual(["Key: \n", false, 0]);
  expect(() => askHidden("Key: ", { isTTY: false } as ReadStream)).toThrow("in a terminal of your own");
});
