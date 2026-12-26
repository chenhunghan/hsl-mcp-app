/** What assistants meet: OAuth, the tools, and the same answers as from a person's own computer. */
import { describe, expect, test } from "vitest";
import { MOST_BYTES } from "../../src/digitransit/send.js";
import { KEY } from "../emulator/digitransit.js";
import { call, computer } from "../support/computer.js";
import { field, heading, PIN, server } from "../support/server.js";
import { onDisk } from "../support/setup.js";

const mcp = (origin: string, headers: Record<string, string> = {}) =>
  fetch(`${origin}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });

describe("connecting", () => {
  test("nobody gets in without a token, and everyone hears where to get one", async () => {
    const at = await server();
    const res = await mcp(at.origin, { "X-Connected": "made-up" });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain("resource_metadata");
    const metadata = (await (await fetch(`${at.origin}/.well-known/oauth-authorization-server`)).json()) as { registration_endpoint: string };
    expect(metadata.registration_endpoint).toBe(`${at.origin}/register`);
    expect((await at.get("/nothing")).status).toBe(404);
    expect(await (await at.get("/muse.md")).text()).toContain(`${at.origin}/mcp`);
  });

  test("another browser can't allow what this one was asked, and a second press connects nothing more", async () => {
    const at = await server();
    const app = await at.asking();
    const id = field(await (await at.get(app.page)).text(), "id");
    const cookies = new Map(at.cookies);
    at.cookies.clear();
    expect((await at.send("/authorize", { id, pin: PIN })).status).toBe(400);
    for (const [name, value] of cookies) at.cookies.set(name, value);
    const both = await Promise.all([at.send("/authorize", { id, pin: PIN }), at.send("/authorize", { id, pin: PIN })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  test("a disconnected assistant is out at once, and can't renew", async () => {
    const at = await server();
    const app = await at.connect();
    expect((await mcp(at.origin, { Authorization: `Bearer ${app.access_token}` })).status).toBe(200);
    await at.open();
    const id = /app=([^"]+)"/.exec(await (await at.get("/settings?show=assistants")).text())![1]!;
    await at.send("/settings", { action: "disconnect", app: id });
    expect((await mcp(at.origin, { Authorization: `Bearer ${app.access_token}` })).status).toBe(401);
    expect((await app.renew(app.refresh_token)).ok).toBe(false);
  });

  test("a renewal that brings a disconnected assistant back in the OAuth library's storage doesn't let it in", async () => {
    const at = await server();
    const [gone, other] = [await at.connect(), await at.connect()];
    // Only what the object remembers, as if the library's own deletion had been overwritten
    const namespace = await at.mf.getDurableObjectNamespace("HSL");
    const object = namespace.get(namespace.idFromName("owner")) as unknown as { disconnect(grant: string): Promise<void> };
    await object.disconnect(gone.access_token.split(":")[1]!);
    const status = async (app: typeof gone) => [(await mcp(at.origin, { Authorization: `Bearer ${app.access_token}`, "X-Connected": "another" })).status, (await app.renew(app.refresh_token)).status];
    expect([await status(gone), await status(other)]).toEqual([[401, 400], [200, 200]]);
  });

  test("behind the sign-in, the object gets every Mcp- header, but no token and no cookie", async () => {
    const at = await server({ tells: true });
    const { access_token } = await at.connect();
    const res = await mcp(at.origin, { Authorization: `Bearer ${access_token}`, Cookie: "a=b", "X-Connected": "made-up", "X-Other": "1", "Last-Event-ID": "1", "MCP-Protocol-Version": "2025-11-25", "Mcp-Method": "tools/list", "Mcp-Not-Yet-Known": "1" });
    expect(res.status).toBe(200);
    const got = JSON.parse(res.headers.get("X-Got")!) as Record<string, string>;
    for (const name of ["authorization", "cookie"]) expect(got).not.toHaveProperty(name);
    expect(got).toEqual({ accept: "application/json, text/event-stream", "content-type": "application/json", "last-event-id": "1", "mcp-protocol-version": "2025-11-25", "mcp-method": "tools/list", "mcp-not-yet-known": "1", "x-connected": access_token.split(":")[1] });
  });

  test("few apps can register, and errors lead only to addresses that are known", async () => {
    const at = await server();
    for (let i = 0; i < 5; i++) await at.register();
    await expect(at.register()).rejects.toThrow("429");
    const odd = await at.get("/authorize?client_id=none&redirect_uri=https://evil.example/&response_type=code");
    expect([odd.status, odd.headers.get("Location")]).toEqual([400, null]);
  });

  test("plain HTTP is moved to HTTPS, except on the developer's own computer", async () => {
    const at = await server();
    const res = await at.mf.dispatchFetch("http://hsl.example.workers.dev/settings?a=1", { redirect: "manual" });
    expect([res.status, res.headers.get("Location")]).toEqual([308, "https://hsl.example.workers.dev/settings?a=1"]);
    // The address goes into what Muse follows
    expect((await at.mf.dispatchFetch("https://a_b.example/muse.md")).status).toBe(404);
  });
});

/** Every tool with what matters about its arguments */
const QUESTIONS: [name: string, args?: Record<string, unknown>][] = [
  ["hsl_plan_journey", { from: "Kamppi", to: "Aalto University", leave_at: "tomorrow 08:30" }],
  ["hsl_plan_journey", { from: "Home", to: "Helsinki Airport", arrive_by: "tomorrow 09:00", options: 2, language: "sv" }],
  ["hsl_plan_journey", { from: "Kamppi", to: "Aalto University", leave_at: "tomorrow 12:00", prefer: "less_walking", step_free: true }],
  ["hsl_plan_journey", { from: "Kamppi", to: "Tampere" }],
  ["hsl_plan_journey", { from: "Kamppi", to: "Nowhere at all 99" }],
  ["hsl_plan_journey", { from: "Kamppi", to: "Aalto University", leave_at: "soon" }],
  ["hsl_plan_journey", { from: "", to: "Aalto University" }],
  ["hsl_departures", { stop: "Kamppi", at: "tomorrow 08:00", count: 3 }],
  ["hsl_departures", { stop: "Kamppi", line: "M1", at: "tomorrow 08:00" }],
  ["hsl_disruptions"],
  ["hsl_disruptions", { line: "571" }],
  ["hsl_places"],
  ["hsl_places", { search: "Kamppi" }],
];

describe("the same as on a person's own computer", () => {
  test("all tools, with the same answers", async () => {
    const [here, there] = [await computer(), await server()];
    await there.putInKey();
    // The same place, saved on both servers' own pages
    const place = { action: "save", name: "Home", address: "Mannerheimintie 10, Helsinki", lat: "60.1705", lon: "24.9414", stop: "" };
    const [mine, theirs] = [await here.assistant(), await there.assistant()];
    await call(mine, "hsl_settings");
    await (await here.page()).send(place);
    await there.send("/settings", place);

    for (const fake of [here.fake, there.fake]) {
      fake.alerts = [{ header: { fi: "Linja 571 poikkeusreitillä" }, text: { fi: "Tietyö." }, from: Date.now() - 3_600_000, to: Date.now() + 90 * 86_400_000, lines: ["571"] }];
      fake.heard = [];
    }
    expect(theirs.getInstructions()).toBe(mine.getInstructions());
    const tools = async (client: typeof mine) => (await client.listTools()).tools.map((t) => ({ ...t, description: t.description?.replace(/^(Opens a page|Gives the address) .+ saves places\./, "PAGE") }));
    expect(await tools(theirs)).toEqual(await tools(mine));
    expect(new Set([...QUESTIONS.map(([name]) => name), "hsl_settings"])).toEqual(new Set((await mine.listTools()).tools.map((t) => t.name)));

    const answers: string[] = [];
    const minute = () => Math.floor(Date.now() / 60_000);
    for (const [name, args] of QUESTIONS) {
      // Both in the same minute: answers say what time it is
      if (Date.now() % 60_000 > 55_000) await new Promise((done) => setTimeout(done, 60_500 - (Date.now() % 60_000)));
      const began = minute();
      const [a, b] = await Promise.all([mine.callTool({ name, arguments: args ?? {} }), theirs.callTool({ name, arguments: args ?? {} })]);
      expect(minute()).toBe(began);
      expect({ name, args, ...b }).toEqual({ name, args, ...a });
      answers.push(JSON.stringify(a.content));
    }
    expect(answers[0]).toContain("M2 ");
    expect(answers[1]).toContain("Home");
    expect(answers[10]).toContain("Tietyö");
    // And they asked Digitransit for the same, with the same words
    const asked = (fake: typeof there.fake) => fake.heard.map((h) => `${h.method} ${h.path}?${h.query} ${JSON.stringify(h.variables)} ${["user-agent", "accept", "accept-language", "content-type", "digitransit-subscription-key"].map((n) => h.headers[n] ?? "-").join(" ")}`);
    expect(asked(there.fake)).toEqual(asked(here.fake));
  }, 120_000);

  test("assistants are told to be proactive, and nothing keeps them from routines", async () => {
    const [here, there] = [await computer(), await server()];
    const guide = await (await there.get("/muse.md")).text();
    for (const text of [(await here.assistant()).getInstructions()!, guide]) {
      expect(text).toMatch(/be proactive/i);
      expect(text).toMatch(/without asking first/);
      expect(text).toMatch(/offer a routine/i);
      expect(text).toMatch(/shortly before/);
      expect(text).not.toMatch(/(no|never|not in|don't .*) (a )?(routine|schedule|summar)|just asked|only when (they|the person|the user) asks?/i);
    }
    const { tools } = await (await here.assistant()).listTools();
    // The server gives the list of tools: one in the guide misses what an update adds, and so does an allow-list
    expect(tools.filter(({ name }) => guide.includes(name))).toEqual([]);
    expect(guide).not.toMatch(/allow-?list|\ballow\s+(?:these|it|them|all|the)\b|allowed for good/i);
    expect(guide).toMatch(/the tools that only read on your own initiative/);
    expect(guide).toMatch(/ask the settings tool for the key's page/);
    expect(guide).toMatch(/pause the routine/);
    expect(guide.split("## Check")[1]).toMatch(/offer .*routine/);
  });

  test("with the newest protocol, and with the one that most assistants still speak", async () => {
    const [here, there] = [await computer(), await server()];
    await there.putInKey();
    for (const [mode, version] of [["auto", "2026-07-28"], ["legacy", "2025-11-25"]] as const) {
      for (const client of [await here.assistant({ versionNegotiation: { mode } }), await there.assistant(undefined, { versionNegotiation: { mode } })]) {
        expect(client.getNegotiatedProtocolVersion()).toBe(version);
        expect(await call(client, "hsl_disruptions")).toContain("tells of no disruptions");
      }
    }
  });

  test("without a key: an address for any device, and no way around the PIN", async () => {
    const at = await server();
    const client = await at.assistant();
    expect(await call(client, "hsl_plan_journey", { from: "Kamppi", to: "Aalto University" })).toContain("Use hsl_settings");
    const said = await call(client, "hsl_settings", { page: "key" });
    expect(said).toContain(`on any device: ${at.origin}/settings?show=key\n`);
    expect(said).toContain("Never ask for the PIN or the key in the chat.");
    at.cookies.clear();
    expect(heading(await (await at.get("/settings?show=key")).text())).toBe("Enter your PIN");
    expect(at.fake.heard).toEqual([]);
  });
});

test("writes nothing to a log, and no key, place, token or PIN to the storage as it is", async () => {
  const at = await server();
  await at.putInKey();
  await at.send("/settings", { action: "save", name: "Mummola", address: "Mannerheimintie 10, Helsinki", lat: "60.1705", lon: "24.9414", stop: "" });
  const { access_token } = await at.connect();
  const client = await at.assistant(access_token);
  expect(await call(client, "hsl_places")).toContain("Mummola");
  await call(client, "hsl_plan_journey", { from: "Mummola", to: "Aalto University" });
  // What usually makes programs write to a log: a wrong token, a wrong PIN, wrong questions, and answers that nobody understands
  await mcp(at.origin, { Authorization: "Bearer wrong" });
  await fetch(`${at.origin}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "a:b:c" }) });
  await fetch(`${at.origin}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{" });
  await at.send("/settings", { pin: "0000", to: "/settings" });
  await call(client, "hsl_departures", { stop: "Kamppi", count: 99 });
  at.fake.instead = () => ({ status: 200, body: "<html>" });
  expect(await call(client, "hsl_disruptions")).toContain("not JSON");
  expect(at.logs).toEqual([]);

  await at.mf.dispose();
  const saved = onDisk(at.folder);
  expect(saved).toContain("CREATE TABLE places");
  for (const secret of [KEY, "Mummola", "Mannerheimintie", "60.17", access_token, `"${PIN}"`]) expect(saved).not.toContain(secret);
});

test("an answer that leads elsewhere isn't followed, and one that's too long or breaks off is no answer", async () => {
  const at = await server();
  await at.putInKey();
  const client = await at.assistant();
  const all = `{"data":{"alerts":[],"x":"`;
  at.fake.instead = () => ({ status: 302, headers: { Location: "https://elsewhere.example/alerts" } });
  expect(await call(client, "hsl_disruptions")).toContain("status 302");
  // Whole as far as the limit, so that a part of it could pass for an answer
  at.fake.instead = () => ({ status: 200, body: `{"data":{"alerts":[]}}${" ".repeat(MOST_BYTES)}` });
  expect(await call(client, "hsl_disruptions")).toContain("didn't answer");
  at.fake.instead = () => "hang up";
  expect(await call(client, "hsl_disruptions")).toContain("didn't answer");
  at.fake.instead = () => ({ status: 200, body: all });
  expect(await call(client, "hsl_disruptions")).toContain("not JSON");
  at.fake.instead = () => undefined;
  expect(await call(client, "hsl_disruptions")).toContain("tells of no disruptions");
  expect(at.fake.heard.map((h) => h.path)).not.toContain("/alerts");
});

test("the key and the places are still there after Cloudflare has ended the server, and so is a refusal", async () => {
  const at = await server();
  await at.putInKey();
  await at.send("/settings", { action: "save", name: "School", address: "Mannerheimintie 10, Helsinki", lat: "60.1705", lon: "24.9414", stop: "" });
  const { access_token } = await at.connect();
  at.fake.instead = () => ({ status: 429 });
  expect(await call(await at.assistant(access_token), "hsl_disruptions")).toContain("status 429");
  const heard = at.fake.heard.length;
  await at.evict();
  expect(await call(await at.assistant(access_token), "hsl_places")).toContain("School");
  expect(await call(await at.assistant(access_token), "hsl_disruptions")).toContain("status 429");
  await at.restart();
  expect(await call(await at.assistant(access_token), "hsl_disruptions")).toContain("status 429");
  expect(at.fake.heard).toHaveLength(heard);
});
