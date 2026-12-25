/** How Digitransit is asked: gently, and never a word about the key or the way in an error. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Digitransit } from "../src/digitransit/client.js";
import { send } from "../src/digitransit/http.js";
import { HELLO } from "../src/digitransit/queries.js";
import { MOST_BYTES, type Send } from "../src/digitransit/send.js";
import { FILE, openStore } from "../src/files.js";
import { Keeping } from "../src/keeping.js";
import { Places } from "../src/places.js";
import { MOST_PLACES, Store } from "../src/store.js";
import { KEY } from "./emulator/digitransit.js";
import { assistant, later, onDisk, parts, temporaryFolder, THEN, until } from "./support/setup.js";

const plan = { from: "Kamppi", to: "Aalto University" };

test("without a key nothing is asked, and the person is led to the page", async () => {
  const { call, store, fake } = await assistant();
  store.setKey(undefined);
  for (const [tool, args] of [["hsl_plan_journey", plan], ["hsl_departures", { stop: "Kamppi" }], ["hsl_disruptions", {}]] as const) {
    const { text, isError } = await call(tool, args);
    expect(isError).toBe(true);
    expect(text).toContain("no key for Digitransit yet");
    expect(text).toContain("Use hsl_settings");
    expect(text).toContain("don't answer from memory");
  }
  expect(fake.heard).toHaveLength(0);
});

test("a refusal stops everything for a while, longer each time, and says until when", async () => {
  const { call, fake, time, client } = await assistant();
  fake.instead = () => ({ status: 429 });
  const first = await call("hsl_disruptions");
  expect(first).toMatchObject({ isError: true, text: expect.stringContaining("(status 429), most likely because of too many requests with this key. Nothing more is asked before 16:53.") });
  const asked = fake.heard.length;
  expect(asked).toBe(1);
  await call("hsl_plan_journey", plan);
  expect(fake.heard).toHaveLength(asked);
  time.now += 61_000;
  await call("hsl_disruptions");
  expect(fake.heard).toHaveLength(asked + 1);
  time.now += 61_000;
  // Two minutes now
  await call("hsl_disruptions");
  expect(fake.heard).toHaveLength(asked + 1);
  time.now += 61_000;
  fake.instead = () => undefined;
  expect((await call("hsl_disruptions")).isError).toBe(false);
  // As long as they ask for
  fake.instead = () => ({ status: 429, headers: { "Retry-After": "600" } });
  await expect(client.graph(HELLO, {})).rejects.toThrow("before 17:05");
});

test("a key that doesn't work any more is said, and a new one starts afresh", async () => {
  const { call, fake, store } = await assistant();
  fake.key = "f".repeat(32);
  expect((await call("hsl_disruptions")).text).toContain("Digitransit doesn't accept this server's key.");
  store.setKey(fake.key);
  expect((await call("hsl_disruptions")).isError).toBe(false);
});

/** Each question waits until the test answers it */
function byHand() {
  const waiting: ((status: number, retryAfter?: string) => void)[] = [];
  const send: Send = () => new Promise((done) => waiting.push((status, retryAfter) => done({ status, retryAfter, body: '{"data":{"serviceTimeRange":null}}' })));
  return { waiting, send };
}

test("an answer for the key before says nothing about the new one", async () => {
  const { store } = await parts();
  const { waiting, send } = byHand();
  const client = new Digitransit(store, send, { gapMs: 0 });
  const asked = client.graph(HELLO, {});
  await until("the question", () => waiting.length === 1);
  store.setKey("n".repeat(32));
  waiting[0]!(401);
  await expect(asked).rejects.toThrow("The key for Digitransit was changed meanwhile. Ask again.");
  expect(store.refusal()).toBeUndefined();
});

test("a pause that one assistant met isn't ended by an answer that another one was waiting for", async () => {
  // Two assistants on one computer are two processes with one file
  const folder = temporaryFolder();
  const stores = [openStore(folder), openStore(folder)];
  const time = { now: THEN };
  const { waiting, send } = byHand();
  stores[0]!.setKey(KEY);
  const [one, other] = stores.map((store) => new Digitransit(store, send, { now: () => time.now, gapMs: 0 })) as [Digitransit, Digitransit];
  const [first, second] = [one.graph(HELLO, {}), other.graph(HELLO, {})];
  await until("both questions", () => waiting.length === 2);
  waiting[0]!(429, "600");
  await expect(first).rejects.toThrow("before 17:02");
  waiting[1]!(200);
  await second;
  for (const client of [one, other]) await expect(client.graph(HELLO, {})).rejects.toThrow("before 17:02");
  // After it, the next answer ends it
  time.now += 601_000;
  const next = one.graph(HELLO, {});
  await until("the next question", () => waiting.length === 3);
  waiting[2]!(200);
  await next;
  expect(stores[1]!.refusal()).toBeUndefined();
  for (const store of stores) store.close();
});

test("a refusal whose page breaks off is one all the same", async () => {
  const { fake, call } = await assistant();
  fake.instead = () => ({ status: 429, headers: { "Content-Length": "100", Connection: "close" }, body: "{" });
  for (let i = 0; i < 2; i++) expect((await call("hsl_disruptions")).text).toContain("(status 429)");
  expect(fake.heard).toHaveLength(1);
});

test("a second refusal never makes the pause shorter", async () => {
  const { store } = await parts();
  const { waiting, send } = byHand();
  // Two assistants had asked before the first refusal came
  const [first, second] = [0, 1].map(() => new Digitransit(store, send, { now: () => THEN, gapMs: 0 }).graph(HELLO, {})) as [Promise<unknown>, Promise<unknown>];
  await until("both questions", () => waiting.length === 2);
  waiting[0]!(429, "600");
  await expect(first).rejects.toThrow("before 17:02");
  waiting[1]!(429);
  await expect(second).rejects.toThrow("before 17:02");
  expect(store.refusal()).toEqual({ status: 429, times: 2, until: THEN + 600_000 });
});

test("nothing changes between what's looked at and what's done because of it, also not by another program", async () => {
  const folder = temporaryFolder();
  const store = openStore(folder);
  const other = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(join(folder, FILE));
  later(() => [other, store].forEach((db) => db.close()));
  /** The other program does it right after this one has looked, or else as soon as it's let in */
  const interrupt = (look: "key" | "refusal" | "places", change: string) => {
    let isDone = false;
    const attempt = () => {
      if (isDone) return;
      try {
        other.exec(`BEGIN IMMEDIATE; ${change}; COMMIT`);
        isDone = true;
      } catch (err) {
        expect(String(err)).toContain("locked");
      }
    };
    const real: () => unknown = Store.prototype[look];
    store[look] = (() => {
      const seen = real.call(store);
      attempt();
      return seen;
    }) as never;
    return () => {
      delete (store as Partial<Store>)[look];
      attempt();
      expect(isDone).toBe(true);
    };
  };
  const { waiting, send } = byHand();
  const time = { now: THEN };
  const client = new Digitransit(store, send, { now: () => time.now, gapMs: 0 });

  // A new key, just when the old one is refused
  store.setKey(KEY);
  const old = client.graph(HELLO, {});
  await until("the question", () => waiting.length === 1);
  let end = interrupt("key", `UPDATE kept SET value = '${"n".repeat(32)}' WHERE what = 'key'; DELETE FROM kept WHERE what = 'refusal'`);
  waiting[0]!(401);
  await expect(old).rejects.toThrow();
  end();
  expect([store.key(), store.refusal()]).toEqual(["n".repeat(32), undefined]);

  // A pause, just when one that's over is cleared
  store.setRefusal({ status: 429, times: 1, until: THEN - 1 });
  const next = client.graph(HELLO, {});
  await until("the next question", () => waiting.length === 2);
  const pause = { status: 429, times: 2, until: THEN + 120_000 };
  end = interrupt("refusal", `INSERT OR REPLACE INTO kept VALUES ('refusal', '${JSON.stringify(pause)}')`);
  waiting[1]!(200);
  await next;
  end();
  expect(store.refusal()).toEqual(pause);

  // Another place with the same number, just when the one before is deleted
  const place = { address: "Mannerheimintie 10, Helsinki", lat: 60.17, lon: 24.94 };
  store.addPlace({ ...place, name: "Home" });
  const { n } = store.places()[0]!;
  end = interrupt("places", `DELETE FROM places; INSERT INTO places VALUES (${n}, '${JSON.stringify({ ...place, name: "Mum" })}')`);
  await new Keeping(store, new Places(client, store), send).remove(n, "Home");
  end();
  expect(store.places().map((p) => p.name)).toEqual(["Mum"]);
});

test("no more than 600 questions in an hour", async () => {
  const { client, fake } = await parts();
  for (let i = 0; i < 600; i++) await client.graph(HELLO, {});
  await expect(client.graph(HELLO, {})).rejects.toThrow("asked Digitransit very often in the last hour");
  expect(fake.heard).toHaveLength(600);
});

test("one after another, with a pause between them", async () => {
  const { fake, store } = await parts();
  let [open, most] = [0, 0];
  const starts: number[] = [];
  const slow: typeof send = async (...args) => {
    starts.push(Date.now());
    most = Math.max(most, ++open);
    return send(...args).finally(() => open--);
  };
  const client = new Digitransit(store, slow, { gapMs: 60 });
  await Promise.all([1, 2, 3, 4].map(() => client.graph(HELLO, {})));
  expect(most).toBe(1);
  expect(fake.heard).toHaveLength(4);
  for (const [i, start] of starts.entries()) if (i) expect(start - starts[i - 1]!).toBeGreaterThanOrEqual(59);
});

test("whatever goes wrong, the answer holds neither the key nor where somebody goes", async () => {
  const secret = "Runeberginkatu 50";
  const odd = [
    { status: 200, body: `{"data":{"planConnection":{"routingErrors":"${secret}"}}}` },
    { status: 200, body: `{"data":null,"errors":[{"message":"${secret} ${KEY}"}]}` },
    { status: 200, body: `<html>${secret}` },
    { status: 418, body: `${secret} ${KEY}` },
    { status: 503, body: `${secret} ${KEY}` },
    "hang up" as const,
  ];
  for (const answer of odd) {
    const { call, fake, store } = await assistant();
    store.addPlace({ name: "Koti", address: secret, lat: 60.1804, lon: 24.9218 });
    fake.instead = (h) => (h.name === "HslMcpPlan" ? answer : undefined);
    const { text, isError } = await call("hsl_plan_journey", { from: "home", to: "Kamppi" });
    expect(isError).toBe(true);
    expect(text).toMatch(/Nothing was guessed|Don't answer from memory/);
    expect(text).not.toContain(secret);
    expect(text).not.toContain(KEY);
  }
});

test("an answer that's too long is no answer, and never a part of one", async () => {
  const { client, fake } = await parts();
  // Good without its end, so a cut-off one would pass for the whole
  const start = '{"data":{"serviceTimeRange":null}}';
  const answerOf = (size: number) => (fake.instead = () => ({ status: 200, body: start.padEnd(size, " ") }));
  answerOf(MOST_BYTES);
  expect(await client.graph(HELLO, {})).toEqual({ serviceTimeRange: null });
  answerOf(MOST_BYTES + 1);
  await expect(client.graph(HELLO, {})).rejects.toThrow("didn't answer");
});

test("a saved place's address isn't told to the assistant, only its name", async () => {
  const { call, store } = await assistant();
  store.addPlace({ name: "Koti", address: "Runeberginkatu 50, Helsinki", lat: 60.1804, lon: 24.9218 });
  const texts = [await call("hsl_plan_journey", { from: "home", to: "Kamppi" }), await call("hsl_places"), await call("hsl_departures", { stop: "home" })].map((a) => a.text);
  expect(texts[0]).toContain("From: Koti (saved place)");
  expect(texts[1]).toContain('Saved places: "Koti"');
  for (const text of texts) expect(text).not.toContain("Runeberg");
});

test("what's kept: the key and the places, and nothing after deleting", () => {
  const folder = temporaryFolder();
  const store = openStore(folder);
  store.setKey(KEY);
  store.addPlace({ name: "Koti", address: "Runeberginkatu 50, Helsinki", lat: 60.1804, lon: 24.9218 });
  store.setRefusal({ status: 429, times: 1, until: THEN });
  expect(store.places()).toMatchObject([{ n: 1, name: "Koti" }]);
  expect(onDisk(folder)).toContain("Runeberginkatu");
  store.forgetAll();
  expect([store.key(), store.places(), store.refusal()]).toEqual([undefined, [], undefined]);
  store.close();
  expect(onDisk(folder)).not.toMatch(new RegExp(`Runeberginkatu|${KEY}`));
  expect(readFileSync(join(folder, "data.sqlite")).subarray(0, 15).toString()).toBe("SQLite format 3");
});

test("there's room for 30 places", () => {
  const store: Store = openStore(temporaryFolder());
  const one = (name: string, address = "x") => ({ name, address, lat: 60, lon: 25 });
  for (let i = 0; i < MOST_PLACES; i++) expect(store.addPlace(one(`n${i}`))).toBe(true);
  expect(store.addPlace(one("another"))).toBe(false);
  // The same name again takes the older one's room
  expect(store.addPlace(one("N3", "after moving"))).toBe(true);
  expect(store.places().filter((p) => p.name.toLowerCase() === "n3")).toMatchObject([{ address: "after moving" }]);
  store.removePlace(5);
  expect(store.addPlace(one("another"))).toBe(true);
  store.close();
});

test("the tools: they say when to use them, that they only read, and never to ask for the key", async () => {
  const { mcp } = await assistant();
  const { tools } = await mcp.listTools();
  expect(tools.map((t) => t.name)).toEqual(["hsl_plan_journey", "hsl_departures", "hsl_disruptions", "hsl_places", "hsl_settings"]);
  for (const t of tools) expect(t.annotations?.readOnlyHint, t.name).toBe(true);
  expect(tools[0]!.description).toContain("also when you think you know");
  expect(mcp.getInstructions()).toMatch(/Never answer from memory[\s\S]*Never ask for the Digitransit key in the chat/);
  // All of it is in every conversation
  expect(JSON.stringify(tools).length + mcp.getInstructions()!.length).toBeLessThan(9500);
});
