/**
 * What a person's or an assistant's words for a place mean. One place is given
 * back only when the words fit it; otherwise the choices are, and nothing is
 * guessed. The place search always gives ten hits and is sure of nearly all of
 * them, also of wrong ones ("Tampajanrinne" for Tampere), so what counts here
 * is the name, and never how sure the search is.
 */
import type { Digitransit, Language } from "./digitransit/client.js";
import { addressAt, type Hit, searchPlaces, searchStops } from "./digitransit/geocoding.js";
import type { Point } from "./digitransit/planner.js";
import { STOP_BY_ID } from "./digitransit/queries.js";
import { type Hub, HUBS } from "./hubs.js";
import { ELSEWHERE, FAR, isAround, isInRegion, metres, REGION, TOWNS } from "./region.js";
import type { Store } from "./store.js";
import { NotFound, Outside, Tell } from "./tell.js";

export interface Place extends Point {
  /** What it is, in a word or two: "station", "stop H1234", "address" */
  what: string;
  kind: "saved" | "station" | "stop" | "address" | "street" | "venue" | "point";
  /** Asked for by its own code or id: this stop, and not another one with the same name */
  exact?: boolean;
}
export type Resolved = { place: Place; notes: string[] } | { asked: string; choices: Place[]; why: string };

/** Without capitals, accents and signs: "Itäkeskus (M)" and "itakeskus m" are the same */
export const fold = (text: string): string =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** What makes a saved name the same as another. It can be a sign only, such as 🏠 */
export const nameKey = (name: string): string => fold(name) || name.trim();
const wordsOf = (text: string): string[] => fold(text).split(" ").filter(Boolean);

/** Words that people have one place for. An assistant may say "home" for a place that's saved as "Koti" */
const OWN = [
  ["home", "koti", "kotiin", "kotoa", "kotona", "hem", "hemma"],
  ["work", "office", "tyo", "toihin", "toista", "tyopaikka", "toimisto", "jobb", "jobbet", "arbete", "kontor"],
  ["school", "koulu", "kouluun", "koulusta", "skola", "skolan"],
  ["daycare", "kindergarten", "paivakoti", "paivakotiin", "tarha", "dagis", "daghem"],
];

const withoutMy = (text: string): string => fold(text).replace(/^(?:my|the) /, "");

/** Two that are closer than this are one place, if they're called the same: a station, its platforms and the shopping centre above */
const SAME_PLACE = 500;
/** And closer than this whatever they're called: it makes no difference for a journey */
const BESIDE = 100;
const MOST_CHOICES = 5;
const TOWN_NAMES = new Map(TOWNS.flatMap((pair) => pair.map((name) => [fold(name), pair.map(fold)] as const)));
const SWEDISH_TOWNS = new Set(TOWNS.map(([, swedish]) => swedish));

/** "Itäkeskus metro station": words that say what it is, and not its name */
const STATION = /\s+(?:(?:metro|subway|train|railway|rail|commuter\s+rail|bus|tram|light\s+rail|ferry)\s+)?(?:station|stop|terminal|pier)$|\s+(?:metro|subway|(?:metro|juna-|rautatie)?asema|metrostation|tunnelbanestation|järnvägsstation|pysäkki|hållplats)$/i;
/** The same in a hit's own name: "Kampin metroasema", "Böle station" */
const IS_STATION = /\s(?:(?:metro|rautatie|juna)?asema|(?:metro|jarnvags|tunnelbane)?station)$/;

/** The place search calls a square a street too, but it has a middle */
const SQUARE = /(?:tori|aukio|puisto|torg|torget|platsen|parken)$/i;

const DAY = 86_400_000;

/** Only the street is known, and not the house. A square is as good as an address */
export const isMiddle = ({ kind, label }: Place): boolean => kind === "street" && !SQUARE.test(label.replace(/\s*[,(].*$/, ""));

/** The words for a place, taken apart */
interface Asked {
  /** As it's sent to the place search */
  search: string;
  /** The name or address itself; without "station" as well, when that was said */
  heads: string[];
  /** Town, district: what comes after it */
  area: string[];
  postcode: string | undefined;
}

function takeApart(text: string): Asked {
  const postcode = /(?:^|[\s,])(\d{5})(?=[\s,]|$)/.exec(text)?.[1];
  // An answer's own words given back: "Kampin metroasema, Helsinki (station)"
  let rest = text.replace(/(,[^(]+)(?:\s*\([^()]*\))+$/, "$1").replace(/[\s,]+(finland|suomi|uusimaa|nyland)\.?$/i, "");
  if (postcode && fold(rest) !== postcode) rest = rest.replace(new RegExp(`(^|[\\s,])${postcode}(?=[\\s,]|$)`), "$1");
  // "Mannerheimintie 10 B 24": the staircase and the flat don't matter for a journey, and nobody else needs them
  const parts = rest.split(",").flatMap((p) => p.replace(/\s+/g, " ").trim() || []);
  let [head = "", ...area] = parts;
  head = head.replace(/^(.*\p{L}\s\d+(?:-\d+)?)\s*[a-z](?:\s*\d+)?$/iu, "$1");
  const last = /^(.+)\s(\S+)$/.exec(head);
  if (!area.length && last && TOWN_NAMES.has(fold(last[2]!)) && !STATION.test(head)) [head, area] = [last[1]!, [last[2]!]];
  const bare = head.replace(/\s*\([^()]*\)$/, "");
  return { search: [bare, ...area].join(", "), heads: [...new Set([head, bare, bare.replace(STATION, "")].map(fold))], area, postcode };
}

/** Everything a hit is called. "Aalto-yliopisto (M)", or in its label "Kampin metroasema (Kamppi)" and "Kauppatori (Market Square)": in brackets is another name, or what it is */
function namesOf({ name, label }: Hit): string[] {
  const after = label.startsWith(name) ? /^ \(([^)]+)\)/.exec(label.slice(name.length))?.[1] : undefined;
  return [...new Set([name, name.replace(/\s*\([^)]*\)$/, ""), after ?? ""].map(fold).filter(Boolean))];
}

/** "Sörnäisten metroasema" is the station of Sörnäinen, but "Espoonlahden metroasema" isn't Espoo's: the name only bends at its end */
function isStationOf(names: string[], wanted: string): boolean {
  return names.some((name) => {
    if (!IS_STATION.test(name)) return false;
    const stem = name.replace(IS_STATION, "");
    let same = 0;
    while (same < wanted.length && stem[same] === wanted[same]) same++;
    return same >= Math.max(4, wanted.length - 3) && Math.abs(stem.length - wanted.length) <= 3;
  });
}

/** How well a hit fits: 3 it's called that, 2 all the words are in its name or address, 1 only something like it */
function fit(hit: Hit, { heads, area }: Asked): 1 | 2 | 3 {
  const names = namesOf(hit);
  const around = new Set([hit.label, hit.town ?? "", hit.district ?? "", hit.postcode ?? ""].flatMap(wordsOf));
  for (const t of TOWN_NAMES.get(fold(hit.town ?? "")) ?? []) around.add(t);
  // "Pasila" is in "Pasilan asema" too
  const has = (word: string) => around.has(word) || around.has(`${word}n`);
  const whole = fold([heads[0], ...area].join(" "));
  if (names.includes(whole) || (hit.code && fold(hit.code) === whole)) return 3;
  if (!area.flatMap(wordsOf).every(has)) return 1;
  if (heads.some((h) => names.includes(h) || (hit.layer === "station" && isStationOf(names, h)))) return 3;
  return heads.some((h) => h.split(" ").every(has)) ? 2 : 1;
}

/** Whether two names look alike, 0 to 1: enough to offer one for a misspelt other */
function likeness(a: string, b: string): number {
  const pairs = (t: string) => new Set(Array.from({ length: Math.max(1, t.length - 1) }, (_, i) => t.slice(i, i + 2)));
  const [x, y] = [pairs(a), pairs(b)];
  return (2 * [...x].filter((p) => y.has(p)).length) / (x.size + y.size);
}

/** Stations before all else that has the same name, single stops last, as they're one side of a street */
const RANK: Record<string, number> = { station: 0, address: 1, venue: 2, street: 3, stop: 4 };
const rank = (h: Hit): number => RANK[h.layer] ?? 2;

function placeOf(hit: Hit): Place {
  const kind = hit.layer === "station" || hit.layer === "stop" || hit.layer === "address" || hit.layer === "street" ? hit.layer : "venue";
  const town = hit.town && !hit.label.includes(hit.town) ? `, ${hit.town}` : "";
  return {
    label: hit.stop ? `${hit.name}${hit.town ? `, ${hit.town}` : ""}` : `${hit.label}${town}`,
    lat: hit.lat,
    lon: hit.lon,
    ...(hit.stop && { stop: hit.stop }),
    kind,
    what: kind === "stop" ? `stop${hit.code ? ` ${hit.code}` : ""}` : kind === "venue" ? "place" : kind,
  };
}

const isNear = (a: Hit, b: Hit): boolean => metres(a, b) <= SAME_PLACE;

/** One of each group of hits that are one place, the best of it */
function apart(hits: Hit[], isOne = isNear): Hit[] {
  const found: Hit[] = [];
  for (const h of hits.toSorted((a, b) => rank(a) - rank(b))) if (!found.some((f) => isOne(f, h))) found.push(h);
  return found;
}

/** A shop's street and number: "Lidl (Lidl Kamppi), Kampinkuja 2, Helsinki". Others have a district there, or nothing */
const streetOf = ({ layer, name, label }: Hit): string | undefined => (layer === "venue" ? /^(?: \([^)]*\))?, ([^,]*\d[^,]*)/.exec(label.slice(name.length))?.[1] : undefined);
/** Two staircases of a house have one name here */
const isNamesake = (a: Hit, b: Hit): boolean => {
  const names = (h: Hit) => namesOf(h).map((n) => (h.layer === "address" ? n.replace(/(\d) ?[a-z]$/, "$1") : n));
  return names(a).some((n) => names(b).includes(n));
};
/** Two shops of one chain can be near each other too, but have addresses of their own. `called`: both are called what was asked for */
const isOnePlace = (called: boolean) => (a: Hit, b: Hit): boolean => {
  const [x, y] = [streetOf(a), streetOf(b)];
  return metres(a, b) <= BESIDE || (isNear(a, b) && (called || isNamesake(a, b)) && !(x && y && x !== y));
};

const isHere = (h: Hit): boolean => h.stop !== undefined || (h.town === undefined ? isAround(h.lat, h.lon) : isInRegion(h.town));

/** The text an assistant gives back for exactly this place */
export const refOf = ({ stop, label, lat, lon }: Place): string => stop ?? `${label.replace(/::/g, " ")}::${lat.toFixed(5)},${lon.toFixed(5)}`;
export const inWords = ({ label, what, kind }: Place): string => (kind === "address" ? label : `${label} (${what})`);

export class Places {
  /** Where things are changes seldom, and one conversation asks for the same again. In memory only: what people look for is nobody's business */
  private seen = new Map<string, { until: number; hits: Hit[] }>();

  constructor(
    private client: Digitransit,
    private store: Pick<Store, "places">,
    private now: () => number = Date.now,
  ) {}

  private async remembered(what: string, text: string, language: Language, ask: () => Promise<Hit[]>): Promise<Hit[]> {
    const key = `${what} ${language} ${text.toLowerCase()}`;
    const known = this.seen.get(key);
    if (known && known.until > this.now()) return known.hits;
    const hits = await ask();
    if (this.seen.size >= 200) this.seen.delete(this.seen.keys().next().value!);
    this.seen.set(key, { until: this.now() + DAY, hits });
    return hits;
  }
  private inRegion = (text: string, l: Language) => this.remembered("places", text, l, () => searchPlaces(this.client, text, l));
  private everywhere = (text: string, l: Language) => this.remembered("everywhere", text, l, () => searchPlaces(this.client, text, l, true));
  private stops = (text: string, l: Language) => this.remembered("stops", text, l, () => searchStops(this.client, text, l));

  /** `stopsFirst`: for departures, where a square with the same name as its stops is no help */
  async find(text: string, language: Language, stopsFirst = false): Promise<Resolved> {
    const said = text.replace(/[\s"“”]+/g, " ").trim();
    if (!said) throw new Tell("Say which place. If the person didn't, ask them.");
    return (await this.byForm(said, language)) ?? this.byName(said, language, stopsFirst);
  }

  /** All that fit, the best first */
  async search(text: string, language: Language): Promise<Place[]> {
    const found = await this.find(text, language);
    if (!("place" in found)) return found.choices;
    const { place } = found;
    if (place.kind === "saved" || place.kind === "point" || place.exact) return [place];
    const asked = takeApart(text);
    const others = (await this.hits(asked, language)).filter((h) => h.layer !== "stop" && fit(h, asked) === 3).toSorted((a, b) => rank(a) - rank(b));
    return [place, ...others.map(placeOf).filter((p) => refOf(p) !== refOf(place))].slice(0, MOST_CHOICES);
  }

  /** A saved place, coordinates, a stop's id or code, or a choice from an earlier answer */
  private async byForm(said: string, language: Language): Promise<Resolved | undefined> {
    const one = (place: Place, ...notes: string[]): Resolved => ({ place, notes });
    const saved = this.saved(said);
    if (saved) return one({ label: saved.name, lat: saved.lat, lon: saved.lon, ...(saved.stop && { stop: saved.stop }), kind: "saved", what: "saved place" });

    const [, label, a, b] = /^(?:(.*?)(?:\*\*\S+)?::)?\s*(-?\d{1,3}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)$/.exec(said) ?? [];
    if (a && b) {
      const [lat, lon] = [Number(a), Number(b)];
      if (!isAround(lat, lon)) {
        if (isAround(lon, lat)) throw new Tell(`"${said}" has longitude first. Give latitude first: ${b},${a}`);
        throw new Outside(`"${said}" is outside ${REGION}. Nothing was looked up. ${ELSEWHERE}`);
      }
      if (label) return one({ label, lat, lon, kind: "point", what: "point" });
      const near = await addressAt(this.client, lat, lon, language);
      return one({ label: near ? `${lat},${lon}, near ${near.label}` : `${lat},${lon}`, lat, lon, kind: "point", what: "point" });
    }

    if (/^(HSL|HSLlautta|Sipoo):\S+$/i.test(said)) {
      const place = await this.byId(said, language);
      if (!place) throw new NotFound(`There's no stop or station with the id ${said}. Look for it by its name.`);
      return one({ ...place, exact: true });
    }

    // What's on the sign at the stop, such as H1234
    const code = /^(\p{L}{1,2})\s?(\d{4})$/u.exec(said);
    if (code) {
      const wanted = `${code[1]}${code[2]}`.toUpperCase();
      const hit = (await this.stops(wanted, language)).find((h) => h.code?.toUpperCase() === wanted);
      if (!hit) throw new NotFound(`There's no stop with the code ${wanted}. Check it with the person, or look for the stop by its name.`);
      return one({ ...(await this.signed(placeOf(hit), hit, language)), exact: true });
    }

    const own = OWN.find((words) => words.includes(withoutMy(said)));
    if (own) {
      const names = this.store.places().map((p) => p.name);
      throw new NotFound(`No place is saved for "${said}"${names.length ? `. Saved: ${names.join(", ")}` : ""}. Ask the person for the address, or tell them that they can save the place on this server's own page: use hsl_settings.`);
    }
    return undefined;
  }

  /** The route planner's name for it, which is what's on the signs: Finnish, or Swedish when that's asked for */
  private async byId(id: string, language: Language): Promise<Place | undefined> {
    const { stop, station } = await this.client.graph(STOP_BY_ID, { id }, language);
    const found = stop ?? station;
    if (!found) return undefined;
    return { label: found.name, lat: found.lat, lon: found.lon, stop: found.gtfsId, ...(stop ? { kind: "stop", what: `stop${stop.code ? ` ${stop.code}` : ""}` } : { kind: "station", what: "station" }) };
  }
  /** A name found only as one of a station's platforms means the station */
  private async whole(place: Place, language: Language): Promise<Place> {
    if (place.kind !== "stop") return place;
    const { stop } = await this.client.graph(STOP_BY_ID, { id: place.stop! }, language);
    return stop?.parentStation ? { ...place, label: `${stop.parentStation.name}${place.label.replace(/^[^,]*/, "")}`, stop: stop.parentStation.gtfsId, kind: "station", what: "station" } : place;
  }
  /** The place search answers with the name that's most like what was asked, also in Swedish to somebody who doesn't speak it */
  private async signed(place: Place, hit: Hit, language: Language): Promise<Place> {
    const town = TOWNS.find(([finnish, swedish]) => swedish === hit.town && finnish !== swedish)?.[0];
    if (language === "sv" || !place.stop || !town || !SWEDISH_TOWNS.has(hit.town!)) return place;
    const signs = await this.byId(place.stop, language);
    return signs ? { ...place, label: `${signs.label}, ${town}` } : place;
  }

  private saved(said: string) {
    const [places, wanted] = [this.store.places(), withoutMy(said)];
    const words = OWN.find((w) => w.includes(wanted)) ?? [];
    // By its whole name first: "My gym" and "Gym" can be two places
    const fits = [(name: string) => nameKey(name) === nameKey(said), (name: string) => fold(name) === wanted, (name: string) => withoutMy(name) === wanted, (name: string) => words.includes(withoutMy(name))];
    // Of a name that's a sign only, nothing is left to compare in another way
    const same = (wanted ? fits : fits.slice(0, 1)).map((is) => places.filter((p) => is(p.name))).find((all) => all.length);
    return same?.length === 1 ? same[0] : undefined;
  }

  private async hits(asked: Asked, language: Language): Promise<Hit[]> {
    const hits = [...(await this.stops(asked.search, language)), ...(await this.inRegion(asked.search, language))].filter(isHere);
    // The postcode says which one of several
    const there = hits.filter((h) => asked.postcode && h.postcode === asked.postcode && fit(h, asked) === 3);
    return there.length ? there : hits;
  }

  /** By an English name that everybody uses, but not HSL's place search */
  private async byHub(hub: Hub, language: Language, stopsFirst: boolean): Promise<Resolved | undefined> {
    const named = (place: Place): Resolved => ({ place: { ...place, label: `${place.label} (${hub.beside})` }, notes: [] });
    const known = hub.stop && (await this.byId(hub.stop, language));
    if (known) return named({ ...known, label: `${known.label}, Helsinki` });
    for (const asked of hub.find.map(takeApart)) {
      const [best] = apart((await this.hits(asked, language)).filter((h) => fit(h, asked) === 3 && (!stopsFirst || h.stop)));
      if (best) return named(await this.signed(placeOf(best), best, language));
    }
    return undefined;
  }

  private async byName(said: string, language: Language, stopsFirst: boolean): Promise<Resolved> {
    const asked = takeApart(said);
    const [head] = asked.heads as [string];
    const outside = (what: string) => new Outside(`"${said}" is ${what}outside ${REGION}. This server knows only that region, so nothing was looked up for it. ${ELSEWHERE}`);
    if (asked.area.some((a) => FAR.has(fold(a))) || (!asked.area.length && asked.heads.some((h) => FAR.has(h)))) throw outside("");
    const hub = HUBS.find((h) => h.said.includes(fold([head, ...asked.area].join(" "))) || (h.said.includes(head) && asked.area.every((a) => h.around.includes(fold(a)))));
    const known = hub && (await this.byHub(hub, language, stopsFirst));
    if (known) return known;

    const all = await this.hits(asked, language);
    const isStop = (h: Hit) => h.stop !== undefined;
    // A house number is an address's, never a stop's
    const hits = stopsFirst && all.some((h) => isStop(h) && fit(h, asked) > 1) ? all.filter(isStop) : all;
    const level = Math.max(0, ...hits.map((h) => fit(h, asked)));
    const best = hits.filter((h) => fit(h, asked) === level);
    // "Kamppi (lähiliikenneterminaali)" is one of the three that are called Kamppi
    const precise = /\(/.test(said) ? best.filter((h) => namesOf(h).includes(head)) : [];
    const fits = precise.length ? precise : best;
    const fitting = apart(fits, isOnePlace(level === 3));
    const choices = async (of: Hit[], why: string): Promise<Resolved> => ({ asked: said, choices: of.slice(0, MOST_CHOICES).map(placeOf), why });

    if (!asked.area.length && TOWN_NAMES.has(head)) {
      const centre = TOWN_NAMES.get(head)![0] === "helsinki" ? await this.byHub(HUBS[0]!, language, stopsFirst) : undefined;
      const named = [...(centre && "place" in centre ? [centre.place] : []), ...(level === 3 ? fitting.filter((h) => h.layer === "station").map(placeOf) : [])];
      if (!named.length) throw new NotFound(`"${said}" is a whole town. Ask the person where in it.`);
      return { asked: said, choices: named, why: "That's a whole town. If the person didn't say where in it, ask. Its station" };
    }
    if (level < 3) {
      // Something in the region may only look like a place that's far away
      const far = (await this.everywhere(asked.search, language)).filter((h) => !isHere(h) && fit(h, asked) > Math.max(1, level));
      if (far.length) throw outside(`${far[0]!.label}${far[0]!.town && !far[0]!.label.includes(far[0]!.town) ? ` in ${far[0]!.town}` : ""}, `);
    }
    if (level < 2) {
      const alike = apart(hits.filter((h) => Math.max(...namesOf(h).flatMap((n) => asked.heads.map((a) => likeness(n, a)))) >= 0.6));
      if (!alike.length) throw new NotFound(`Nothing called "${said}" was found in ${REGION}. Check the spelling with the person, or ask for a street address with the town. ${ELSEWHERE}`);
      return choices(alike, "Nothing has this name. These only look like it");
    }

    // A station's name mostly means the station, whatever else has the name elsewhere. The answer says what was taken
    const stations = fitting.filter((h) => h.layer === "station");
    // A house number that nobody said would be made up
    const isMadeUp = fitting[0]?.layer === "address" && !/\d/.test(head);
    const first = fitting.length === 1 && !isMadeUp ? fitting[0]! : stations.length === 1 && level === 3 ? stations[0]! : undefined;
    if (isMadeUp && TOWN_NAMES.has(head) && asked.area.some((a) => /\d/.test(a))) return choices(fitting, "The town was said first, so check that it's the right address");
    if (isMadeUp) return choices(fitting, "It's a street, and the house number is missing. Ask for it. Known on it");
    if (!first) return choices(fitting, level === 3 ? "Several places have this name" : "Several places have it in their name");
    const place = await this.whole(await this.signed(placeOf(first), first, language), language);
    const others = fitting.filter((h) => h !== first);
    const notes: string[] = [];
    if (others.length) notes.push(`"${said}" was taken as the station. Also called that: ${others.slice(0, 3).map((h) => inWords(placeOf(h))).join("; ")}.`);
    const twin = first.layer === "venue" ? fits.find((h) => h.layer === "venue" && isNamesake(first, h) && metres(first, h) > BESIDE) : undefined;
    if (level === 2) {
      const beside = [...new Set(fits.filter((h) => !isNamesake(first, h)).map((h) => h.name))].slice(0, 3);
      const why = beside.length ? `. Right beside it: ${beside.join("; ")}` : twin ? "" : ", because it's the only one with that in its name";
      notes.push(`Nothing is called exactly "${said}". ${inWords(place)} was taken${why}.`);
    }
    if (twin) notes.push(`Another one called that is ${Math.round(metres(first, twin))} m from it: ${placeOf(twin).label}.`);
    if (isMiddle(place)) notes.push(`No house number was given for ${place.label}, so the middle of the street was used. Ask for the number.`);
    if (asked.postcode && !first.stop && first.postcode && first.postcode !== asked.postcode) notes.push(`What was taken is in ${first.postcode}${first.town ? ` ${first.town}` : ""}, not in ${asked.postcode}.${asked.area.length ? "" : " Check with the person."}`);
    return { place, notes };
  }
}
