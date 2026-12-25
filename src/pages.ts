/**
 * The pages for the key and the saved places, one decision at a time. A
 * person's own computer (local.ts) and Cloudflare (worker/settings.ts) show the
 * same ones. What people write is sent in forms, so that no address of theirs
 * stands in the browser's history.
 */
import packageJson from "../package.json" with { type: "json" };
import { ask, choose, escapeHtml, field, type Language, type PageOptions, page, pick, takesLong, TICK } from "./html.js";
import type { Keeper } from "./keeping.js";
import { WORDS, type Words } from "./page-words.js";
import { MOST_PLACES, type NewPlace } from "./store.js";

export const PORTAL = "https://portal-api.digitransit.fi/";
const KEY_STEPS = 5;

export interface Setting {
  language: Language;
  keeper: Keeper;
  /** The address of a page. It gives nothing private */
  to(query?: Record<string, string>): string;
  /** What comes after everything here is done */
  onwards: { href: string; label: string } | { form: string; label: string };
  /** Whether what was deleted can still be brought back for a while */
  restorable?: boolean;
}

export const goLink = (href: string, text: string): string => `<a class="go" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
export const outLink = (href: string, text: string, look: "go" | "quiet" = "go"): string => `<a class="${look}" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`;
export const quietLink = (href: string, text: string): string => `<a class="quiet" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
export const list = (items: string[]): string => `<ol>${items.map((i) => `<li>${i}</li>`).join("")}</ol>`;
export const whoMade = (language: Language): string => ask(WORDS[language].whoMade, WORDS[language].unofficial(packageJson.version));
const hidden = (values: Record<string, string>): string => Object.entries(values).map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`).join("");
const end = (...parts: string[]): string => `<div class="end">${parts.join("")}</div>`;

type Show = (options: Omit<PageOptions, "language">) => Response;
interface Here extends Setting {
  w: Words;
  show: Show;
  form(action: string, inside: string, values?: Record<string, string>): string;
}

/** Undefined when it's none of these pages. */
export async function ourPage(setting: Setting, query: URLSearchParams, sent: URLSearchParams | undefined): Promise<Response | undefined> {
  const here: Here = {
    ...setting,
    w: WORDS[setting.language],
    show: (options) => page({ language: setting.language, ...options }),
    form: (action, inside, values = {}) => `<form method="post" action="${escapeHtml(setting.to())}">${hidden({ action, ...values })}${inside}</form>`,
  };
  const value = (name: string) => (sent?.get(name) ?? "").trim().slice(0, 200);
  switch (sent?.get("action")) {
    case "key":
      return tryKey(here, value("key"));
    case "forget":
      await here.keeper.forgetAll();
      return here.show({ title: here.w.deleted, body: end(goLink(here.to(), here.w.back), ask(here.w.deletedQuestion, `${here.restorable ? `${here.w.restorable} ` : ""}${here.w.deletedAnswer}`)) });
    case "name":
      return value("name") ? where(here, value("name"), undefined, value("address")) : addPlace(here);
    case "look":
      return look(here, value("name"), value("address"));
    case "save":
      return save(here, sent!);
    case "remove":
      await here.keeper.remove(Number(value("n")), value("name"));
      return places(here);
  }
  if (sent) return undefined;
  switch (query.get("show")) {
    case "key":
      return key(here, Number(query.get("step") ?? 0));
    case "places":
      return query.has("n") ? onePlace(here, Number(query.get("n"))) : places(here);
    case "add":
      return addPlace(here);
    case "delete":
      return here.show({ title: here.w.deleteTitle, body: `<p>${here.w.deleteWhy}</p>${here.form("forget", end(`<button class="go">${here.w.deleteAll}</button>`, quietLink(here.to(), here.w.keep)))}` });
  }
  return undefined;
}

/** The two lines of the first page */
export async function lines({ keeper, language, to }: Setting): Promise<string> {
  const w = WORDS[language];
  const [{ works }, all] = [await keeper.key(), await keeper.list()];
  return `${pick(w.key, works === undefined ? w.noKey : works ? w.keyWorks : w.keyRefused, to({ show: "key" }))}${pick(w.places, all.map((p) => p.name).join(", ") || w.noPlaces, to({ show: "places" }))}`;
}

// The key

async function key(here: Here, step: number): Promise<Response> {
  const { w, show, to, keeper } = here;
  const at = (n: number) => to({ show: "key", step: String(n) });
  const { works } = await keeper.key();
  if (!step) {
    if (works) return show({ title: w.keyIsThere, body: `<p>${w.keyIsThereMore}</p>${end(goLink(to(), w.back), quietLink(at(KEY_STEPS), w.newKey), quietLink(to({ show: "delete" }), w.deleteAll))}` });
    const have = quietLink(at(KEY_STEPS), w.haveKey);
    // Whoever had one has an account already
    if (works === false) return show({ title: w.keyRefusedTitle, body: `<p>${w.keyRefusedWhy}</p>${end(goLink(at(KEY_STEPS - 1), w.showWhere), have, quietLink(to({ show: "delete" }), w.deleteAll))}` });
    return show({ title: w.getKey, body: `<p>${w.getKeyWhy}</p>${end(goLink(at(1), w.start), have, ask(w.whyKey, w.whyKeyMore))}` });
  }
  if (step >= KEY_STEPS) return pasteKey(here);
  const { title, steps } = w.steps[step - 1] ?? w.steps[0]!;
  // After the first step it's open in another tab already
  return show({ title, body: `<p>${w.stepOf(step, KEY_STEPS)}</p>${list(steps)}${end(...(step === 1 ? [outLink(PORTAL, w.openPortal), quietLink(at(2), w.didIt)] : [goLink(at(step + 1), w.didIt), outLink(PORTAL, w.openPortal, "quiet")]))}` });
}

function pasteKey({ w, show, form, to }: Here, error?: string): Response {
  return show({ title: w.pasteKey, ...(error !== undefined && { error, status: 400 }), body: form("key", `${field("key", w.yourKey, error !== undefined)}${end(`<button class="go"${takesLong(w.checkingKey, w.stillChecking)}>${w.checkKey}</button>`, quietLink(to({ show: "key", step: "4" }), w.whereKey))}`) });
}

async function tryKey(here: Here, typed: string): Promise<Response> {
  const { w, show, to, keeper } = here;
  const answer = await keeper.tryKey(typed);
  if (answer !== "works") return pasteKey(here, answer === "wrong" ? w.keyWrong : w.keyLater);
  const some = (await keeper.list()).length > 0;
  return show({ title: w.keyDone, above: TICK, body: `<p>${some ? w.keyDoneMore : w.homeNext}</p>${end(...(some ? [] : [goLink(to({ show: "add" }), w.saveHome)]), next(here, some))}` });
}

/** Out of these pages: a link, or a form that closes them */
const next = ({ onwards, form }: Here, isMain: boolean): string => {
  const look = isMain ? "go" : "quiet";
  return "href" in onwards ? `<a class="${look}" href="${escapeHtml(onwards.href)}">${escapeHtml(onwards.label)}</a>` : form(onwards.form, `<button class="${look}">${escapeHtml(onwards.label)}</button>`);
};

// Places

async function places({ w, show, to, keeper }: Here): Promise<Response> {
  const all = await keeper.list();
  const more = all.length < MOST_PLACES ? goLink(to({ show: "add" }), all.length ? w.addAnother : w.addPlace) : "";
  return show({
    title: all.length ? w.yourPlaces : w.noneSaved,
    body: `${all.length ? `<div class="fields">${all.map((p) => pick(p.name, p.address, to({ show: "places", n: String(p.n) }))).join("")}</div>` : `<p>${w.whyPlaces}</p>`}${end(more, quietLink(to(), w.back), ask(w.whoSees, w.whoSeesMore))}`,
  });
}

async function onePlace(here: Here, n: number): Promise<Response> {
  const { w, show, to, keeper, form } = here;
  const found = (await keeper.list()).find((p) => p.n === n);
  if (!found) return places(here);
  return show({ title: found.name, body: `<p>${escapeHtml(found.address)}</p>${end(form("name", `<button class="go">${w.changePlace}</button>`, { name: found.name }), form("remove", `<button class="quiet">${w.deletePlace}</button>`, { n: String(n), name: found.name }), quietLink(to({ show: "places" }), w.back))}` });
}

function addPlace({ w, show, form, to }: Here): Response {
  const usual = form("name", `<div class="fields">${w.usual.map((name) => choose("name", name, name)).join("")}</div>`);
  return show({ title: w.whatPlace, body: `${usual}${form("name", `${field("name", w.otherName, false)}${end(`<button class="go">${w.next}</button>`, quietLink(to({ show: "places" }), w.back))}`)}` });
}

function where({ w, show, form, to }: Here, name: string, problem?: string, typed = ""): Response {
  return show({ title: w.whereIs(name), ...(problem !== undefined && { error: problem, status: 400 }), body: form("look", `${field("address", w.address, problem !== undefined, typed)}<p>${w.addressExample}</p>${end(`<button class="go"${takesLong(w.searching, w.stillSearching)}>${w.next}</button>`, quietLink(to({ show: "places" }), w.back))}`, { name }) });
}

async function look(here: Here, name: string, address: string): Promise<Response> {
  const { w, show, form, keeper, language } = here;
  if (!name) return addPlace(here);
  if (!address) return where(here, name, w.nothing);
  const found = await keeper.look(name, address, language);
  if ("problem" in found) return found.problem === "key" ? key(here, 0) : where(here, name, w[found.problem], address);
  const values = (p: NewPlace) => ({ name, address: p.address, lat: String(p.lat), lon: String(p.lon), stop: p.stop ?? "" });
  const again = form("name", `<button class="quiet">${w.notThis}</button>`, { name });
  const [only, ...others] = found.places;
  if (only && !others.length) {
    const say = `<p class="say">${escapeHtml(only.address)}</p>`;
    // Every journey from there would start at the wrong end of a long street. Some addresses have no number
    if (only.middle) return show({ title: w.isItThis, body: `${say}<p>${w.middle}</p>${end(form("name", `<button class="go">${w.addNumber}</button>`, { name, address }), form("save", `<button class="quiet">${w.useAnyway}</button>`, values(only)))}` });
    return show({ title: w.isItThis, body: `${say}${end(form("save", `<button class="go">${w.yes}</button>`, values(only)), again)}` });
  }
  return show({ title: w.whichOne, body: `<div class="fields">${found.places.map((p) => form("save", choose("chosen", "1", p.address, p.middle ? w.middle : undefined), values(p))).join("")}</div>${end(again)}` });
}

async function save(here: Here, sent: URLSearchParams): Promise<Response> {
  const { w, show, to, keeper } = here;
  const [name, address, stop] = ["name", "address", "stop"].map((n) => (sent.get(n) ?? "").trim().slice(0, 200)) as [string, string, string];
  const [lat, lon] = [Number(sent.get("lat")), Number(sent.get("lon"))];
  if (!name || !address || !(lat > 59 && lat < 61) || !(lon > 23 && lon < 26)) return addPlace(here);
  if (!(await keeper.save({ name, address, lat, lon, ...(stop && { stop }) }))) return places(here);
  return show({ title: w.saved(name), above: TICK, body: `<p>${w.savedMore(escapeHtml(name))}</p>${end(next(here, true), quietLink(to({ show: "add" }), w.addAnother))}` });
}
