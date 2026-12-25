/** Requests to Digitransit leave from the Worker's `fetch` handler, which is in Finland, and not from the object. */
import { afterEach, describe, expect, test, vi } from "vitest";
import { ANSWER_MS, type Answer, NoAnswer } from "../../src/digitransit/send.js";
import { type Relay, relayed, through, throughStream } from "../../src/worker/relay.js";
import { KEY } from "../emulator/digitransit.js";
import { call } from "../support/computer.js";
import { server } from "../support/server.js";

vi.mock("cloudflare:workers", () => ({ waitUntil: () => undefined }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const URL_ = new URL("https://api.digitransit.fi/geocoding/v1/search?text=Kamppi");
const answered = (body: string): Answer => ({ status: 200, retryAfter: undefined, body });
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
  return { letGo, relay: Object.assign(send, { dup: () => Object.assign((...r: Parameters<Relay>) => send(...r), { [Symbol.dispose]: letGo }) }) as Relay };
}

describe("the relay", () => {
  test("is each caller's own, also when one waits for its turn", async () => {
    let last: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(run: () => Promise<T>) => (last = last.then(run)) as Promise<T>;
    const by = (name: string) => through(async () => answered(name), () => inTurn(async () => (await relayed("GET", URL_, {})).body));
    expect(await Promise.all([by("one"), by("two")])).toEqual(["one", "two"]);
  });

  test("is kept until a streamed answer has ended, and then given back", async () => {
    const { relay, letGo } = given(async () => answered("late"));
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    const answer = await throughStream(relay, async () => {
      const { readable, writable } = new TransformStream();
      void (async () => {
        await held;
        const { body } = await relayed("GET", URL_, {});
        const writer = writable.getWriter();
        await writer.write(new TextEncoder().encode(body));
        await writer.close();
      })();
      return new Response(readable, { status: 201, headers: { "X-A": "b" } });
    });
    expect([answer.status, answer.headers.get("X-A")]).toEqual([201, "b"]);
    expect(letGo).not.toHaveBeenCalled();
    go();
    expect(await answer.text()).toBe("late");
    expect(letGo).toHaveBeenCalledOnce();

    const other = given(async () => undefined);
    await throughStream(other.relay, async () => new Response(null, { status: 202 }));
    await expect(throughStream(other.relay, () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(other.letGo).toHaveBeenCalledTimes(2);
  });

  test("no answer from Digitransit is that, and no reason to ask again", async () => {
    const direct = vi.fn();
    vi.stubGlobal("fetch", direct);
    await expect(through(async () => undefined, () => relayed("GET", URL_, {}))).rejects.toBeInstanceOf(NoAnswer);
    expect(direct).not.toHaveBeenCalled();
  });

  test("a handler that's lost without a word keeps nobody waiting, and isn't asked again", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () => new Response("from the object"));
    const lost = vi.fn(() => new Promise<never>(() => undefined));
    const said = through(lost, async () => {
      const first = await relayed("GET", URL_, {}).catch((err: unknown) => err);
      expect(first).toBeInstanceOf(NoAnswer);
      return (await relayed("GET", URL_, {})).body;
    });
    await vi.advanceTimersByTimeAsync(2 * ANSWER_MS);
    expect(await said).toBe("from the object");
    expect(lost).toHaveBeenCalledOnce();
  });
});
