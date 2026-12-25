/** The pages on a person's own computer: the same as on Cloudflare, without a PIN, for whoever has the address. */
import { connect } from "node:net";
import { describe, expect, test } from "vitest";
import { send as request } from "../src/digitransit/http.js";
import { Keeping } from "../src/keeping.js";
import { LocalPages } from "../src/local.js";
import { KEY } from "./emulator/digitransit.js";
import { everyPage, headers } from "./support/our-pages.js";
import { seer } from "./support/pages.js";
import { later, parts, until } from "./support/setup.js";

async function pages() {
  const { fake, store, places } = await parts();
  store.setKey(undefined);
  const opened: string[] = [];
  const local = new LocalPages(new Keeping(store, places, request), (url) => opened.push(url));
  const url = await local.start();
  later(() => local.close());
  return { fake, store, local, opened, url, origin: new URL(url).origin };
}

test.each(["en", "fi"] as const)("every page, in %s", async (language) => {
  const { fake, url, origin } = await pages();
  const see = seer("Computer", language);
  const get = (query: string) => fetch(`${url}&${query}`, { headers: headers(language) });
  const send = (form: Record<string, string>) => fetch(url, { method: "POST", body: new URLSearchParams(form), headers: { ...headers(language), Origin: origin } });
  await see(get(""), language === "fi" ? "Asetukset" : "Settings");
  await everyPage(language, { fake, get, send, see });
  await see(send({ action: "close" }), language === "fi" ? "Kaikki on valmista" : "All set");
  // Closed for good, whoever finds the address later
  await see(get(""), language === "fi" ? "Tämä sivu on suljettu" : "This page has closed", {}, 403);
});

describe("nobody else gets in", () => {
  test("not without the secret in the address, and not from another site", async () => {
    const { url, origin, store } = await pages();
    store.addPlace({ name: "School", address: "Mannerheimintie 10, Helsinki", lat: 60.17, lon: 24.94 });
    for (const other of [`${origin}/settings`, `${origin}/settings?t=`, `${url}x`, `${origin}/`, url.replace("/settings", "/other")]) {
      const res = await fetch(`${other}`);
      expect(res.status, other).toBe(403);
      expect(await res.text()).not.toContain("School");
    }
    for (const from of ["https://evil.example", "null", undefined]) {
      expect((await fetch(url, { method: "POST", body: new URLSearchParams({ action: "forget" }), headers: from ? { Origin: from } : {} })).status).toBe(403);
    }
    expect(store.places()).toHaveLength(1);
  });

  test("not a website that points its own name at this computer", async () => {
    const { url } = await pages();
    const { port, pathname, search } = new URL(url);
    const answer = await new Promise<string>((done) => {
      let text = "";
      const socket = connect(Number(port), "127.0.0.1", () => socket.write(`GET ${pathname}${search} HTTP/1.1\r\nHost: evil.example:${port}\r\nConnection: close\r\n\r\n`));
      socket.on("data", (d) => (text += d)).once("close", () => done(text));
    });
    expect(answer).toMatch(/^HTTP\/1\.1 403/);
  });
});

test("a key that's good for only one of the two interfaces isn't kept", async () => {
  const { fake, store, url, origin } = await pages();
  const send = async () => (await fetch(url, { method: "POST", body: new URLSearchParams({ action: "key", key: KEY }), headers: { Origin: origin } })).text();
  for (const part of ["/geocoding/", "/routing/"]) {
    fake.instead = (h) => (h.path.startsWith(part) ? { status: 401 } : undefined);
    expect(await send()).toContain("Digitransit doesn&#39;t know this key");
    expect(store.key()).toBeUndefined();
  }
  fake.instead = () => undefined;
  expect(await send()).toContain("Your key works");
  expect(store.key()).toBe(KEY);
});

test("a page that was left open deletes no other place than the one it names", async () => {
  const { store, url, origin } = await pages();
  const get = async (query: string) => (await fetch(`${url}&${query}`)).text();
  const send = (form: Record<string, string>) => fetch(url, { method: "POST", body: new URLSearchParams(form), headers: { Origin: origin } });
  const names = () => store.places().map((p) => p.name);
  const save = (name: string) => send({ action: "save", name, address: "Mannerheimintie 10, Helsinki", lat: "60.1676", lon: "24.9414" });
  /** What the button on a place's page sends */
  const button = async (n: number) => {
    const form = (await get(`show=places&n=${n}`)).match(/<form[^]*?<\/form>/g)!.find((f) => f.includes('value="remove"'))!;
    return Object.fromEntries([...form.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name!, value!]));
  };
  await save("Home");
  const { n } = store.places()[0]!;
  const old = await button(n);
  await send(old);
  expect(names()).toEqual([]);
  // It gets the number that Home had
  await save("Mum");
  expect(store.places()).toMatchObject([{ n, name: "Mum" }]);
  await send(old);
  // From a page of the version before, which sent only the number
  await send({ action: "remove", n: String(n) });
  expect(names()).toEqual(["Mum"]);
  await send(await button(n));
  expect(names()).toEqual([]);
});

test("what's deleted stays deleted, also when a key was still being checked", async () => {
  const { fake, store, url, origin } = await pages();
  const send = async (form: Record<string, string>) => (await fetch(url, { method: "POST", body: new URLSearchParams(form), headers: { Origin: origin } })).text();
  let answer = () => {};
  const slow = new Promise<void>((done) => (answer = done));
  fake.instead = async (h) => void (h.path.endsWith("/search") && (await slow));
  const checking = send({ action: "key", key: KEY });
  await until("the check's second question", () => fake.asked("search").length > 0);
  expect(await send({ action: "forget" })).toContain("Everything is deleted");
  answer();
  expect(await checking).not.toContain("Your key works");
  expect(store.key()).toBeUndefined();
  // A check that starts after that is as good as any
  expect(await send({ action: "key", key: KEY })).toContain("Your key works");
});

test("tells the assistant that a page has opened, and keeps one address for the same page", async () => {
  const { local, opened, url } = await pages();
  const said = await local.tell("key");
  expect(opened).toEqual([url, `${url}&show=key`]);
  expect(said).toContain(`${url}&show=key`);
  expect(said).toContain("explains how to get the free key and takes it");
  expect(await local.tell("places")).toContain("save and delete places");
});

test("one street in two towns: each choice says that it's only the middle of it", async () => {
  const { fake, store, url, origin } = await pages();
  store.setKey(KEY);
  const street = (town: string, at: [number, number]) => ({ geometry: { coordinates: at }, properties: { id: `x:${town}`, layer: "street", name: "Koivukuja", label: `Koivukuja, ${town}`, localadmin: town } });
  fake.instead = (h) => (h.path.endsWith("/search") ? { status: 200, body: JSON.stringify({ features: h.query.get("layers")!.includes("stop") ? [] : [street("Vantaa", [25.04, 60.29]), street("Espoo", [24.65, 60.2])] }) } : undefined);
  const html = await (await fetch(url, { method: "POST", body: new URLSearchParams({ action: "look", name: "Home", address: "Koivukuja" }), headers: { ...headers("en"), Origin: origin } })).text();
  expect(html.split("<small>The middle of the street, because the house number is missing.</small>")).toHaveLength(3);
});
