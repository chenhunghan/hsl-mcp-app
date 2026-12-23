/** The pages of someone's own server, as fetched: what they say, and whom they keep out. */
import { describe, expect, test } from "vitest";
import { WORDS as SHARED } from "../../src/page-words.js";
import { Keys } from "../../src/worker/keys.js";
import { WORDS } from "../../src/worker/words.js";
import { KEY } from "../emulator/digitransit.js";
import { everyPage, headers as headersOf } from "../support/our-pages.js";
import { seer } from "../support/pages.js";
import { CLAUDE, field, heading, PIN, server } from "../support/server.js";

describe.each(["en", "fi"] as const)("every page, in %s", (language) => {
  const [w, s] = [WORDS[language], SHARED[language]];
  const headers = headersOf(language);
  const see = seer("Server", language);

  test("from the first page to an assistant", async () => {
    const at = await server();
    const get = (path: string) => at.get(path, { headers });
    // Nobody can ask for anything before there's a key
    const first = await get("/");
    expect([first.status, first.headers.get("Location")]).toEqual([303, "/settings?show=key"]);
    await at.putInKey();
    await see(get("/"), w.which);
    for (const [key, name] of [["claude", "Claude"], ["chatgpt", "ChatGPT"]] as const) {
      expect(await see(get(`/?for=${key}`), w.copyAddress)).toContain(`data-copy="${at.origin}/mcp"`);
      await see(get(`/?for=${key}&then=add`), w.addIn(name));
    }
    await see(get("/?for=muse"), w.copyMessage);
    await see(get("/?for=muse&then=add"), w.pasteIn("Muse"));
    await see(get("/?for=other"), w.copyAddress);
    await see(get("/?for=other&then=add"), w.pasteIn(undefined));
    await see(get("/?for=constructor"), w.which);

    await see(get((await at.asking()).page), w.letUse("Claude"));
    await see(get((await at.asking("https://unknown.example/back", "HSL <b>Official</b>")).page), w.letUse("unknown.example"), { words: 50 });
    const own = await see(get((await at.asking("http://127.0.0.1:4000/back", "My app")).page), w.letUse(w.appHere));
    await see(at.send("/authorize", { id: field(own, "id"), pin: "wrong" }, headers), w.letUse(w.appHere), { words: 50 }, 400);
    const done = await see(at.send("/authorize", { id: field(own, "id"), pin: PIN }, headers), w.connected);
    expect(done).toContain(`http-equiv="refresh" content="0;url=http://127.0.0.1:4000/back?code=`);
    await see(at.send("/authorize", { id: field(own, "id"), pin: PIN }, headers), w.tooOld, {}, 400);
    await see(get("/no"), w.notConnected);
    await see(get("/authorize?client_id=none"), w.incomplete, {}, 400);
  });

  test("the settings", async () => {
    const at = await server({ bindings: { UPDATES_OFF: "someone/their-copy#main" } });
    const get = (path: string) => at.get(path, { headers });
    const send = (path: string, form: Record<string, string>) => at.send(path, form, headers);
    await see(get("/settings"), w.enterPin);
    await see(get("/settings?show=key"), w.enterPin);
    await see(send("/settings", { pin: "0000", to: "/settings" }), w.enterPin, {}, 400);
    await at.open();
    await see(get("/settings"), w.settings);
    await see(get("/settings?show=assistants"), w.nobodyCan);
    await at.connect(CLAUDE);
    await at.connect("https://unknown.example/back", "Something");
    const all = await see(get("/settings?show=assistants"), w.whoCan);
    const idOf = (name: string) => new RegExp(`show=assistants&#38;app=([^"]+)"><span>${name}<`).exec(all)?.[1] ?? "";
    const [claude, unknown] = [idOf("Claude"), idOf("Something")];
    await see(get(`/settings?show=assistants&app=${claude}`), w.disconnectWho("Claude"));
    expect(await see(get(`/settings?show=assistants&app=${unknown}`), w.disconnectWho("Something"))).toContain("unknown.example");
    await see(send("/settings", { action: "disconnect", app: claude }), w.disconnected("Claude"));
    const updates = await see(get("/settings?show=updates"), w.updatesTitle);
    const github = new URL(/href="(https:\/\/github\.com\/[^"]+)"/.exec(updates)![1]!.replaceAll("&#38;", "&"));
    expect(github.pathname).toBe("/someone/their-copy/new/main");
    expect(github.searchParams.get("filename")).toBe(".github/workflows/update-hsl-mcp-app.yml");
    await see(send("/settings", { action: "close" }), w.settingsClosed);
    await see(get("/settings"), w.enterPin);
  });

  test("the key and the places", async () => {
    const at = await server();
    await at.open();
    await everyPage(language, { fake: at.fake, get: (query) => at.get(`/settings?${query}`, { headers }), send: (form) => at.send("/settings", form, headers), see });
    // What Cloudflare still has is said
    expect(await see(at.send("/settings", { action: "forget" }, headers), s.deleted)).toContain("30");
  });

  test("a server that isn't ready says what to do", async () => {
    const no = await server({ bindings: { OWNER_PIN: "" } });
    await see(no.get("/", { headers }), w.pinFirst, { technical: true }, 503);
    await see(no.send("/settings", { pin: "", to: "/settings" }, headers), w.enterPin, {}, 400);
    const short = await server({ bindings: { OWNER_PIN: "123", TOKEN_ENCRYPTION_KEY: "short" } });
    await see(short.get("/", { headers }), w.pinTooShort, { technical: true }, 503);
    const key = await server({ bindings: { TOKEN_ENCRYPTION_KEY: "short" } });
    await see(key.get("/", { headers }), w.keyTooShort, { technical: true }, 503);
  });
});

describe("the key and the places are only the owner's", () => {
  test("without the PIN there's nothing to see or change", async () => {
    const at = await server();
    await at.putInKey();
    const place = { action: "save", name: "School", address: "Mannerheimintie 10, Helsinki", lat: "60.1705", lon: "24.9414", stop: "" };
    await at.send("/settings", place);
    const heard = at.fake.heard.length;
    at.cookies.clear();
    const tries: Record<string, string>[] = [{ ...place, name: "Other" }, { action: "forget" }, { action: "remove", n: "1" }, { action: "key", key: "a".repeat(32) }, { action: "look", name: "x", address: "Kamppi" }];
    for (const form of tries) expect(heading(await (await at.send("/settings", form)).text())).toBe("Enter your PIN");
    for (const show of ["key", "places", "add", "delete"]) {
      const html = await (await at.get(`/settings?show=${show}`)).text();
      expect(heading(html)).toBe("Enter your PIN");
      expect(html).not.toContain("School");
    }
    expect(at.fake.heard).toHaveLength(heard);
    await at.open();
    expect(await (await at.get("/settings?show=places")).text()).toMatch(/School[^]*Mannerheimintie/);
    expect(await (await at.get("/settings")).text()).toContain("In place");
  });

  test("no page shows the key again", async () => {
    const at = await server();
    const shown = [await (await at.putInKey()).text()];
    for (const path of ["/", "/settings", "/settings?show=key", "/settings?show=key&step=5"]) shown.push(await (await at.get(path)).text());
    for (const html of shown) expect(html).not.toContain(KEY);
  });

  test("other sites can't press the buttons", async () => {
    const at = await server();
    await at.putInKey();
    const theirs: Record<string, string>[] = [{ Origin: "https://evil.example" }, { Origin: "null" }, { Origin: "https://evil.example", "Sec-Fetch-Site": "same-origin" }];
    const forms: Record<string, string>[] = [{ action: "forget" }, { action: "close" }, { action: "key", key: "a".repeat(32) }, { pin: PIN, to: "/settings" }];
    for (const headers of theirs) {
      for (const form of forms) expect((await at.send("/settings", form, headers)).status).toBe(403);
    }
    expect(await (await at.get("/settings")).text()).toContain("In place");
    // And the cookie isn't theirs to use: never sent along, never read by a script
    const cookie = (await at.open()).headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/^__Host-settings=.+; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=900$/);
  });
});

describe("the PIN", () => {
  test("five wrong ones close the door for 15 minutes, for that address and not for others", async () => {
    const at = await server();
    const error = async (pin: string) => /role="alert">([^<]+)/.exec(await (await at.send("/settings", { pin, to: "/settings" })).text())?.[1];
    for (let i = 0; i < 4; i++) expect(await error("0000")).toContain("isn&#39;t right");
    expect(await error("0000")).toContain("in 15 minutes");
    expect(await error(PIN)).toContain("in 15 minutes");
    expect((await at.send("/settings", { pin: PIN, to: "/settings" }, { "CF-Connecting-IP": "192.0.2.1" })).status).toBe(303);
    // The same for connecting an assistant
    const html = await (await at.get((await at.asking()).page)).text();
    expect((await at.send("/authorize", { id: field(html, "id"), pin: PIN })).status).toBe(400);
  });

  test("the settings close by themselves after 15 minutes, also for a browser that keeps the cookie", async () => {
    const key = "k".repeat(40);
    const at = await server({ bindings: { TOKEN_ENCRYPTION_KEY: key } });
    const keys = new Keys(key);
    const title = async (until: number) => {
      at.cookies.set("__Host-settings", keys.sign("settings", { round: 0, pin: keys.fingerprint(PIN), until }));
      return heading(await (await at.get("/settings")).text());
    };
    expect([await title(Date.now() + 60_000), await title(Date.now() - 1)]).toEqual([WORDS.en.settings, WORDS.en.enterPin]);
  });

  test("a new PIN closes settings that were open with the old one", async () => {
    const at = await server();
    await at.open();
    expect(heading(await (await at.get("/settings")).text())).toBe("Settings");
    const same = await server({ bindings: { OWNER_PIN: "1357" }, folder: at.folder });
    for (const [name, value] of at.cookies) same.cookies.set(name, value);
    expect(heading(await (await same.get("/settings")).text())).toBe("Enter your PIN");
  });

  test("closing the settings closes them in every browser", async () => {
    const at = await server();
    await at.open();
    const elsewhere = new Map(at.cookies);
    await at.send("/settings", { action: "close" });
    for (const [name, value] of elsewhere) at.cookies.set(name, value);
    expect(heading(await (await at.get("/settings")).text())).toBe("Enter your PIN");
  });

  test("leads only to a page of this server", async () => {
    const at = await server();
    for (const to of ["https://evil.example/", "//evil.example/settings", "/settings/../x", "/settings\\@evil.example", "/settings\r\nX: 1", "/mcp"]) {
      expect((await at.send("/settings", { pin: PIN, to })).headers.get("Location")).toBe("/settings");
    }
    expect((await at.send("/settings", { pin: PIN, to: "/settings?show=key&step=2" })).headers.get("Location")).toBe("/settings?show=key&step=2");
  });
});
