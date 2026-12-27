/** Requests to Digitransit leave from the Worker's `fetch` handler, which is in Finland, and not from the object. */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { Digitransit } from "../../src/digitransit/client.js";
import { ANSWER_MS, type Answer, NoAnswer } from "../../src/digitransit/send.js";
import { type Relay, relayed, through, throughStream } from "../../src/worker/relay.js";
import { type Heard, KEY } from "../emulator/digitransit.js";
import { call } from "../support/computer.js";
import { server } from "../support/server.js";
import { until } from "../support/setup.js";

vi.mock("cloudflare:workers", () => ({ waitUntil: () => undefined }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const URL_ = new URL("https://api.digitransit.fi/geocoding/v1/search?text=Kamppi");
const ask = () => relayed("GET", URL_, {}, undefined, () => true);
const answered = (body: string): Answer => ({ status: 200, retryAfter: undefined, body });
/** Holds back what fits until `go` */
function held(at: Awaited<ReturnType<typeof server>>, fits: (h: Heard) => boolean) {
  let go = () => {};
  let holds = false;
  const wait = new Promise<undefined>((resolve) => (go = () => resolve(undefined)));
  at.fake.instead = (h) => (fits(h) ? ((holds = true), wait) : undefined);
  return { go: () => go(), holds: () => holds };
}
const ways = (at: Awaited<ReturnType<typeof server>>) => at.fake.heard.map((h) => h.headers["x-way"]);

describe("on the built server", () => {
  test.each(["auto", "legacy"] as const)("every request leaves from the handler, for the pages and while an answer is streamed (%s)", async (mode) => {
    const at = await server({ lasts: Infinity });
    await at.putInKey();
    expect(ways(at)).toEqual(["handler", "handler"]);
    expect(await (await at.send("/settings", { action: "look", name: "Home", address: "Mannerheimintie 10, Helsinki" })).text()).toContain("Mannerheimintie 10");
    const client = await at.assistant(undefined, { versionNegotiation: { mode } });
    const before = at.fake.heard.length;
    expect(await call(client, "hsl_plan_journey", { from: "Kamppi", to: "Aalto University", leave_at: "tomorrow 08:30" })).toContain("M2 ");
    expect(before).toBeGreaterThan(2);
    expect(at.fake.heard.length).toBeGreaterThan(before + 1);
    expect(new Set(ways(at))).toEqual(new Set(["handler"]));
  });

  test.each([
    ["the first place", "auto", (h: Heard) => h.name !== "HslMcpPlan"],
    ["the first place", "legacy", (h: Heard) => h.name !== "HslMcpPlan"],
    ["the journeys", "auto", (h: Heard) => h.name === "HslMcpPlan"],
    ["the journeys", "legacy", (h: Heard) => h.name === "HslMcpPlan"],
  ] as const)("an assistant that hangs up while %s is looked up doesn't make Digitransit asked for the same twice, or from the object (%s)", async (_, mode, fits) => {
    const at = await server({ lasts: Infinity });
    await at.putInKey();
    const { access_token } = await at.connect();
    const question = { name: "hsl_plan_journey", arguments: { from: "Kamppi", to: "Aalto University", leave_at: "tomorrow 08:30" } };
    const { go, holds } = held(at, fits);
    const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
    let gone: Promise<void> | undefined;
    const send: typeof fetch = async (url, init) => {
      if (!String(init?.body).includes('"tools/call"')) return fetch(url, init);
      gone = at.hangUp("/mcp", init!, holds);
      return new Promise(() => undefined);
    };
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", at.origin), { requestInit: { headers: { Authorization: `Bearer ${access_token}` } }, fetch: send }));
    void client.callTool(question).catch(() => undefined);
    await until("the question to be sent", () => gone !== undefined);
    await gone;
    // Behind the first in the queue
    const second = call(await at.assistant(access_token), question.name, question.arguments);
    go();
    expect(await second).toContain("M2 ");
    expect(at.fake.asked("HslMcpPlan")).toHaveLength(2);
    expect(new Set(ways(at))).toEqual(new Set(["handler"]));
  });

  test.each([
    ["a key", { action: "key", key: KEY }],
    ["a place", { action: "look", name: "Home", address: "Mannerheimintie 10, Helsinki" }],
  ])("nor does a browser that leaves while %s is looked up", async (_, form: Record<string, string>) => {
    const at = await server({ lasts: Infinity });
    await at.putInKey();
    const before = at.fake.heard.length;
    const { go, holds } = held(at, () => true);
    const headers = { Origin: at.origin, "Content-Type": "application/x-www-form-urlencoded", Cookie: [...at.cookies].map(([k, v]) => `${k}=${v}`).join("; ") };
    await at.hangUp("/settings", { headers, body: new URLSearchParams(form).toString() }, holds);
    expect(at.fake.heard).toHaveLength(before + 1);
    go();
    await at.send("/settings", { action: "look", name: "Work", address: "Aalto University" });
    expect(new Set(ways(at))).toEqual(new Set(["handler"]));
  });

  test("a streamed answer begins before Digitransit has answered, with its headers", async () => {
    const at = await server({ lasts: Infinity });
    await at.putInKey();
    const { access_token } = await at.connect();
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    at.fake.instead = async () => void (await held);
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "hsl_disruptions", arguments: {} } });
    const answer = await fetch(`${at.origin}/mcp`, { method: "POST", body, headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" } });
    expect([answer.status, answer.headers.get("Content-Type"), answer.headers.get("X-Accel-Buffering")]).toEqual([200, "text/event-stream", "no"]);
    go();
    expect(await answer.text()).toContain("tells of no disruptions");
  });

  test("once the handler is gone, the rest is asked from the object, each once", async () => {
    const at = await server({ lasts: 1 });
    expect(await (await at.putInKey()).text()).not.toContain('role="alert"');
    expect(ways(at)).toEqual(["handler", undefined]);
    expect(at.fake.heard.map((h) => h.headers["digitransit-subscription-key"])).toEqual([KEY, KEY]);
  });

  test("a request that was with a lost handler is sent once more", async () => {
    const at = await server({ lasts: Infinity, waits: 1500 });
    await at.putInKey();
    at.fake.instead = (h) => (h.name === "HslMcpAlerts" && h.headers["x-way"] ? "never" : undefined);
    expect(await call(await at.assistant(), "hsl_disruptions", {})).toContain("tells of no disruptions");
    expect(at.fake.asked("HslMcpAlerts").map((h) => h.headers["x-way"])).toEqual(["handler", undefined]);
  });

  test.each([401, 403, 429])("but not after a %i whose page was lost with it", async (status) => {
    const at = await server({ lasts: Infinity, waits: 1500 });
    await at.putInKey();
    const client = await at.assistant();
    at.fake.instead = () => ({ status, stops: true });
    for (let i = 0; i < 2; i++) expect(await call(client, "hsl_disruptions", {})).toContain("Nothing more is asked before");
    expect(at.fake.asked("HslMcpAlerts")).toHaveLength(1);
  });

  test("the version before can still ask while an update is under way", async () => {
    const at = await server();
    await at.putInKey();
    const objects = await at.mf.getDurableObjectNamespace("HSL");
    const object = objects.get(objects.idFromName("owner"));
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "hsl_disruptions", arguments: {} } });
    const answer = await object.fetch(`${at.origin}/mcp`, { method: "POST", body, headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" } });
    expect(await answer.text()).toContain("tells of no disruptions");
    expect(await (object as unknown as { tryKey(typed: string): Promise<string> }).tryKey(KEY)).toBe("works");
  });
});

/** As Cloudflare gives it to the object */
function given(send: Relay) {
  const letGo = vi.fn();
  const first = vi.fn();
  const one = (dispose: () => void) => Object.assign((...r: Parameters<Relay>) => send(...r), { [Symbol.dispose]: dispose });
  return { letGo, first, relay: Object.assign(one(first), { dup: () => one(letGo) }) as Relay };
}

describe("the relay", () => {
  test("is each caller's own, also when one waits for its turn", async () => {
    let last: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(run: () => Promise<T>) => (last = last.then(run)) as Promise<T>;
    const by = (name: string) => through(given(async () => answered(name)).relay, () => inTurn(async () => (await ask()).body));
    expect(await Promise.all([by("one"), by("two")])).toEqual(["one", "two"]);
  });

  test("is kept until a streamed answer has ended, and then given back", async () => {
    const { relay, letGo, first } = given(async () => answered("late"));
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    const answer = await throughStream(relay, async () => {
      const { readable, writable } = new TransformStream();
      void (async () => {
        await held;
        const { body } = await ask();
        const writer = writable.getWriter();
        await writer.write(new TextEncoder().encode(body));
        await writer.close();
      })();
      return new Response(readable, { status: 201, headers: { "X-A": "b" } });
    });
    expect([answer.status, answer.headers.get("X-A")]).toEqual([201, "b"]);
    expect(first).toHaveBeenCalledOnce();
    expect(letGo).not.toHaveBeenCalled();
    go();
    expect(await answer.text()).toBe("late");
    expect(letGo).toHaveBeenCalledOnce();

    expect(first).toHaveBeenCalledOnce();
  });

  test.each<[string, (relay: Relay) => Promise<unknown>]>([
    ["an answer without a body", (relay) => throughStream(relay, async () => new Response(null, { status: 202 }))],
    ["an error", (relay) => expect(throughStream(relay, () => Promise.reject(new Error("no")))).rejects.toThrow("no")],
    ["an answer that breaks off", async (relay) => expect((await throughStream(relay, async () => new Response(new ReadableStream({ pull: (c) => c.error(new Error("no")) })))).text()).rejects.toThrow("no")],
    ["a page's answer", (relay) => through(relay, async () => "works")],
    ["a page's error", (relay) => expect(through(relay, () => Promise.reject(new Error("no")))).rejects.toThrow("no")],
  ])("is given back once after %s", async (_, run) => {
    const { relay, letGo, first } = given(async () => undefined);
    await run(relay);
    expect(first).toHaveBeenCalledOnce();
    expect(letGo).toHaveBeenCalledOnce();
  });

  test.each([false, true])("is given back once when the assistant hangs up, before Cloudflare ends the handler (after its first bytes: %s)", async (begun) => {
    vi.useFakeTimers();
    const { relay, letGo, first } = given(async () => undefined);
    const answer = await throughStream(relay, async () => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(3)) })));
    const reader = answer.body!.getReader();
    if (begun) await reader.read();
    await reader.cancel();
    expect(first).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(letGo).toHaveBeenCalledOnce();
  });

  test("is kept after the assistant hung up for the rest of the work, and until what's on its way is there", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () => new Response("from the object"));
    let arrive = () => {};
    const { relay, letGo } = given(() => new Promise((resolve) => (arrive = () => resolve(answered("from the handler")))));
    let work: Promise<string[]> | undefined;
    const answer = await throughStream(relay, async () => {
      work = (async () => [(await ask()).body, (await ask()).body, (await ask()).body])();
      return new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(3)) }));
    });
    await answer.body!.cancel();
    await vi.advanceTimersByTimeAsync(15_000);
    arrive();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(letGo).not.toHaveBeenCalled();
    arrive();
    // The next one has no handler any more
    expect(await work).toEqual(["from the handler", "from the handler", "from the object"]);
    expect(letGo).toHaveBeenCalledOnce();
  });

  test("what's sent once more counts, and the limit holds for it too", async () => {
    const direct = vi.fn(async () => Response.json({ features: [] }));
    vi.stubGlobal("fetch", direct);
    const client = new Digitransit({ key: () => KEY, refusal: () => undefined, setRefusal: () => undefined, whole: (work) => work() }, relayed, { gapMs: 0 });
    const ask = (relay: Relay) => through(given(relay).relay, () => client.geocode("search", {}, z.object({ features: z.array(z.unknown()) })));
    const lost = () => ask(() => Promise.reject(new Error("The handler is gone")));
    await lost();
    // Of 600 in an hour, two are gone by now
    for (let i = 0; i < 597; i++) await ask(async () => answered('{"features":[]}'));
    await expect(lost()).rejects.toThrow("Digitransit, which knows HSL's timetables, didn't answer.");
    await expect(lost()).rejects.toThrow("very often in the last hour");
    expect(direct).toHaveBeenCalledOnce();
  });

  test("no answer from Digitransit is that, and no reason to ask again", async () => {
    const direct = vi.fn();
    vi.stubGlobal("fetch", direct);
    await expect(through(given(async () => undefined).relay, () => ask())).rejects.toBeInstanceOf(NoAnswer);
    expect(direct).not.toHaveBeenCalled();
  });

  test("a handler that's gone isn't asked again, or every request after it would count twice", async () => {
    vi.stubGlobal("fetch", async () => new Response("from the object"));
    const gone = vi.fn(() => Promise.reject(new Error("The handler is gone")));
    await through(given(gone).relay, async () => {
      await ask();
      await ask();
    });
    expect(gone).toHaveBeenCalledOnce();
  });

  test("a handler that's lost without a word keeps nobody waiting, and isn't asked again", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () => new Response("from the object"));
    const lost = vi.fn(() => new Promise<never>(() => undefined));
    const said = through(given(lost).relay, async () => {
      const first = await ask().catch((err: unknown) => err);
      expect(first).toBeInstanceOf(NoAnswer);
      return (await ask()).body;
    });
    await vi.advanceTimersByTimeAsync(2 * ANSWER_MS);
    expect(await said).toBe("from the object");
    expect(lost).toHaveBeenCalledOnce();
  });
});
