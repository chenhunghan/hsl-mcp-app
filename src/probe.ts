/**
 * Finds out how Digitransit really answers, for whoever develops this. A person
 * runs it once with their own key. It asks about well-known public places only,
 * and prints what came back beside what this program assumes. It keeps nothing.
 */
import { type Heard, Digitransit, type Language, type Memory, type Refusal, Refused } from "./digitransit/client.js";
import { addressAt, type Hit, searchPlaces, searchStops } from "./digitransit/geocoding.js";
import { cancelled, plan, type Point, type Trip } from "./digitransit/planner.js";
import { ALERTS, DEPARTURES, DEPARTURES_BY_LINE, type DepartureInfo, HELLO, type ItineraryInfo, type LegInfo, STOP_BY_ID, STOPS_NEAR } from "./digitransit/queries.js";
import type { Send } from "./digitransit/send.js";
import { HUBS } from "./hubs.js";
import { journeyPlannerLink } from "./link.js";
import { inWords as placeInWords, Places } from "./places.js";
import { Tell, Unexpected } from "./tell.js";
import { clock, dateOf, dayAndClock, readWhen } from "./time.js";

const KAMPPI: Point = { label: "Kamppi, Helsinki", lat: 60.169, lon: 24.9317 };
const OTANIEMI: Point = { label: "Aalto-yliopisto, Espoo", lat: 60.1846, lon: 24.8245 };
const TOOLO: Point = { label: "Töölöntori, Helsinki", lat: 60.1797, lon: 24.9225 };
const AIRPORT: Point = { label: "Lentoasema, Vantaa", lat: 60.3163, lon: 24.9683 };
const TAMPERE: Point = { label: "Tampere", lat: 61.4981, lon: 23.7731 };

/** What people and assistants call places, and what each one shows */
const NAMES: [text: string, language: Language, shows: string][] = [
  ["Kamppi", "en", "a station, stops and a shopping centre with one name"],
  ["Aalto-yliopisto", "en", "a metro station"],
  ["Järnvägstorget", "sv", "a Swedish name"],
  ["Helsinki Central Station", "en", "an English name"],
  ["Itäkeskus metro station", "en", "a Finnish name with English words after it"],
  ["Itakeskus", "en", "a name without its dots"],
  ["Helsinki Airport", "en", "an English name"],
  ["Asematie 1", "en", "one address in several towns"],
  ["Mannerheimintie 10, 00100 Helsinki", "en", "an address with its postcode"],
  ["Tampere", "en", "a place outside the region"],
];

const START_LATEST_MS = 48_000;

export interface ProbeOptions {
  now?: () => number;
  gapMs?: number;
}

/** True when everything was as assumed. */
export async function probe(key: string, send: Send, out: (line: string) => void, { now = Date.now, gapMs = 250 }: ProbeOptions = {}): Promise<boolean> {
  // Whatever an answer holds, the key never gets out
  const print = (line: string) => out(line.replaceAll(key, "[key]").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, " "));
  const began = Date.now();
  let [requests, differs, left] = [0, 0, 0];
  let refusal = undefined as Refusal | undefined;
  const memory = (key: string): Memory => ({ key: () => key, refusal: () => refusal, setRefusal: (to) => (refusal = to), whole: (work) => work() });
  const heard = ({ what, status, ms, body }: Heard) => {
    requests++;
    const odd = status !== 200 || (what.startsWith("Hsl") && /"errors"\s*:\s*\[\s*\{/.test(body.slice(0, 2000) + body.slice(-2000)));
    print(`  [${what}] status ${status}, ${(Buffer.byteLength(body) / 1000).toFixed(1)} kB, ${ms} ms${odd ? `\n  it said: ${body.replace(/\s+/g, " ").slice(0, 400)}` : ""}`);
  };
  const client = new Digitransit(memory(key), send, { now, gapMs, heard });

  const isTrue = (as: boolean, assumed: string) => {
    if (!as) differs++;
    print(`  ${as ? "as assumed:" : "DIFFERENT, not as assumed:"} ${assumed}`);
  };
  const step = async <T>(title: string, run: () => Promise<T>): Promise<T | undefined> => {
    if (refusal || Date.now() - began > START_LATEST_MS) return void left++;
    print(`\n# ${title}`);
    try {
      return await run();
    } catch (err) {
      differs++;
      print(`  FAILED: ${err instanceof Unexpected ? `not understood, ${err.got}` : err instanceof Refused ? `refused, status ${err.refusal.status}` : err instanceof Error ? err.message : "?"}`);
      return undefined;
    }
  };

  print(`Asks Digitransit about public places, one thing at a time. ${dayAndClock(now())} in Helsinki.`);
  if ((await step("The key", () => client.graph(HELLO, {}))) === undefined) {
    print(refusal?.status === 401 ? "\nDigitransit doesn't know this key, so nothing else was asked. Was the whole key copied?" : "\nNothing else was asked. Try again a little later.");
    return false;
  }

  // Places
  const found = new Map<string, { places: Hit[]; stops: Hit[] }>();
  const hits = (what: string, all: Hit[]) => {
    print(`  ${what}: ${all.length || "none"}`);
    for (const h of all.slice(0, 5)) print(`    ${h.name} | ${h.label} | ${h.layer} | ${h.town ?? "-"} | ${h.postcode ?? "-"} | ${h.confidence.toFixed(3)} | ${h.lat.toFixed(4)},${h.lon.toFixed(4)}${h.stop ? ` | ${h.stop} ${h.code ?? "no code"}` : ""}`);
  };
  for (const [text, language, shows] of NAMES) {
    await step(`Place "${text}" (${language}): ${shows}`, async () => {
      const [places, stops] = [await searchPlaces(client, text, language), await searchStops(client, text, language)];
      found.set(text, { places, stops });
      hits("places", places);
      hits("stops", stops);
    });
  }
  await step('"Tampere" in all of Finland', async () => {
    const all = await searchPlaces(client, "Tampere", "en", true);
    hits("places", all);
    isTrue(all.some((h) => h.name === "Tampere"), "the town itself is found, so the server can say that it's outside the region");
  });
  const coded = [...found.values()].flatMap((f) => f.stops).find((h) => h.layer === "stop" && h.code);
  await step(`A stop by its code, ${coded?.code ?? "none found"}`, async () => {
    if (!coded?.code) return isTrue(false, "stops come with their code");
    const stops = await searchStops(client, coded.code, "en", "stop");
    hits("stops", stops);
    isTrue(stops.some((h) => h.stop === coded.stop), "the place search finds a stop by its code");
  });
  await step("The address at a point in Kamppi", async () => {
    const at = await addressAt(client, KAMPPI.lat, KAMPPI.lon, "en");
    hits("address", at ? [at] : []);
    isTrue(at !== undefined, "a point has an address");
  });
  const station = (name: string, otherwise: Point): Point => {
    const hit = found.get(name)?.stops.find((h) => h.layer === "station") ?? found.get(name)?.stops[0];
    return hit?.stop ? { label: hit.label, lat: hit.lat, lon: hit.lon, stop: hit.stop } : otherwise;
  };
  const [from, to] = [station("Kamppi", KAMPPI), station("Aalto-yliopisto", OTANIEMI)];
  if (from.stop) {
    await step(`What ${from.stop} is`, async () => {
      const { stop, station } = await client.graph(STOP_BY_ID, { id: from.stop });
      print(`  as a stop: ${stop ? `${stop.name} ${stop.code ?? ""}`.trim() : "none"}; as a station: ${station ? `${station.name} ${station.code ?? ""}`.trim() : "none"}`);
      isTrue(Boolean(stop ?? station), "the place search and the route planner know it by the same id");
    });
  }

  await step("English names, as this program understands them", async () => {
    const places = new Places(client, { places: () => [] }, now);
    for (const { said } of HUBS) {
      const [name] = said as [string];
      const is = await places.find(name, "en").catch((err: unknown) => {
        if (err instanceof Refused || !(err instanceof Tell)) throw err;
        return undefined;
      });
      print(`    ${name} -> ${is === undefined ? "nothing" : "place" in is ? `${placeInWords(is.place)}, ${is.place.lat.toFixed(4)},${is.place.lon.toFixed(4)}` : `${is.choices.length} choices`}`);
      if (!is || !("place" in is)) isTrue(false, `"${name}" is one place`);
    }
  });

  // Journeys
  const inWords = (l: LegInfo): string => {
    const [start, end] = [l.start, l.end].map(({ scheduledTime, estimated }) => `${clock(Date.parse(scheduledTime))}${estimated ? ` (live ${clock(Date.parse(estimated.time))})` : ""}`);
    const at = ({ name, stop }: LegInfo["from"]) => (stop ? `${stop.name} [${stop.gtfsId}, code ${stop.code ?? "-"}, platform ${stop.platformCode ?? "-"}, zone ${stop.zoneId ?? "-"}, station ${stop.parentStation?.name ?? "-"}]` : (name ?? "-"));
    const line = l.transitLeg ? `${l.mode} ${l.route?.shortName ?? "-"} (${l.route?.gtfsId}) towards ${l.headsign ?? "-"} / ${l.trip?.tripHeadsign ?? "-"}, ${l.realtimeState ?? "-"}${l.trip?.isReplacement ? ", replacement" : ""}${l.interlineWithPreviousLeg ? ", same vehicle" : ""}, ${l.stopCalls.length} stop calls` : `${l.mode} ${Math.round(l.distance ?? 0)} m`;
    const fares = l.fareProducts.map((f) => `${f.product?.id ?? "-"} "${f.product?.name ?? "-"}" ${f.product?.price ? `${f.product.price.amount} ${f.product.price.currency.code}` : "no price"} (use ${f.id.slice(0, 8)})`);
    return `    ${start} ${line}: ${at(l.from)} -> ${at(l.to)} ${end}${fares.length ? `; fares: ${fares.join(", ")}` : ""}${l.alerts.length ? `; ${l.alerts.length} alerts: ${l.alerts.map((a) => `${a.alertSeverityLevel} "${(a.enTitle ?? "").slice(0, 80)}"`).slice(0, 2).join(", ")}` : ""}`;
  };
  // They're printed in the order that this program gives them, which is HSL's page's
  const summary = (i: ItineraryInfo): string =>
    `  ${dateOf(Date.parse(i.start))} ${clock(Date.parse(i.start))}-${clock(Date.parse(i.end))}, ${i.numberOfTransfers} changes, ${Math.round(i.walkDistance ?? 0)} m on foot: ${i.legs.map((l) => (l.transitLeg ? `${l.mode} ${l.route?.shortName}` : "walk")).join(", ")}`;
  const journey = async (trip: Trip, language: Language, inFull: number): Promise<ItineraryInfo[]> => {
    const { rides, walk, errors } = await plan(client, trip, 3, language);
    if (walk) print(`  all the way on foot: ${Math.round(walk.walkDistance ?? 0)} m`);
    if (errors.length) print(`  routing errors: ${errors.map((e) => `${e.code} ${e.inputField ?? ""}`).join(", ")}`);
    for (const [n, i] of rides.entries()) {
      print(summary(i));
      if (n < inFull) for (const leg of i.legs) print(inWords(leg));
    }
    return rides;
  };

  const now1: Trip = { from, to, at: now(), arrive: false };
  await step(`Journey now, ${from.label} to ${to.label}`, async () => {
    const all = await journey(now1, "en", 2);
    const legs = all.flatMap((i) => i.legs.filter((l) => l.transitLeg));
    isTrue(legs.some((l) => l.start.estimated), "journeys that leave now have live times");
    isTrue(legs.length > 0 && legs.every((l) => l.fareProducts.length > 0), "every ride says which ticket is good for it");
    isTrue(legs.some((l) => l.fareProducts.some((f) => (f.product?.price?.amount ?? 0) > 0)), "tickets have a price");
    print(`  Please open this and compare its first journey with the one above:\n  ${journeyPlannerLink(now1, "en")}`);
  });
  await step("The same, with what's cancelled", async () => {
    const gone = await cancelled(client, now1, "en");
    print(`  cancelled now: ${gone.length ? gone.map((l) => `${l.mode} ${l.route?.shortName} ${clock(Date.parse(l.start.scheduledTime))}`).join(", ") : "none"}`);
  });
  const tomorrow: Trip = { from: TOOLO, to: AIRPORT, at: readWhen("tomorrow 08:30", now(), "arrive").at, arrive: true };
  const usual = await step("Journey that arrives by 08:30 tomorrow, Töölöntori to the airport", async () => {
    const all = await journey(tomorrow, "en", 1);
    const ends = all.map((i) => Date.parse(i.end));
    isTrue(ends.length > 0 && ends.every((end) => end <= tomorrow.at), "none arrives later than asked");
    isTrue(ends.length > 1, "there are several to choose from");
    const rides = all.map((i) => i.legs.filter((l) => l.transitLeg)).find((l) => l.length > 1) ?? [];
    isTrue(rides.length > 1 && rides[0]!.fareProducts.some((f) => rides.every((l) => l.fareProducts.some((g) => g.id === f.id))), "one ticket for several rides has the same id on each of them");
    print(`  ${journeyPlannerLink(tomorrow, "en")}`);
    return all;
  });
  await step("The same with fewer changes, in Swedish", async () => {
    const all = await journey({ ...tomorrow, prefer: "fewer_changes" }, "sv", 0);
    const names = all.flatMap((i) => i.legs.flatMap((l) => (l.from.stop ? [l.from.stop.name] : [])));
    print(`  stops: ${[...new Set(names)].join(", ")}`);
    const least = (them: ItineraryInfo[] = []) => Math.min(...them.map((i) => i.numberOfTransfers));
    isTrue(least(all) <= least(usual), "it has no more changes than before");
  });
  await step("The same with less walking", () => journey({ ...tomorrow, prefer: "less_walking" }, "en", 0));
  await step("The same without steps", () => journey({ ...tomorrow, stepFree: true }, "en", 0));
  await step("From Kamppi to Tampere", async () => {
    const { rides, errors } = await plan(client, { ...now1, to: TAMPERE }, 3, "en");
    print(`  ${rides.length} journeys, errors: ${errors.map((e) => `${e.code} ${e.inputField ?? ""}`).join(", ") || "none"}`);
    isTrue(errors.some((e) => e.code === "OUTSIDE_BOUNDS"), "it says that Tampere is outside its area");
  });

  // Departures
  const near = await step("Stops within 400 m of Kamppi", async () => {
    const { stopsByRadius } = await client.graph(STOPS_NEAR, { lat: from.lat, lon: from.lon, radius: 400, first: 40 });
    const all = (stopsByRadius?.edges ?? []).flatMap((e) => (e.node?.stop ? [{ ...e.node.stop, distance: e.node.distance ?? 0 }] : []));
    print(`  ${all.length}: ${all.slice(0, 12).map((s) => `${s.name} ${s.code ?? "-"}/${s.platformCode ?? "-"} ${Math.round(s.distance)} m${s.parentStation ? ` (${s.parentStation.gtfsId})` : ""}`).join("; ")}`);
    isTrue(!from.stop || all.some((s) => s.parentStation?.gtfsId === from.stop || s.gtfsId === from.stop), "the station's own platforms are among them");
    return all;
  });
  const departure = (d: DepartureInfo): string =>
    `${clock((d.serviceDay + d.scheduledDeparture) * 1000)}${d.realtime ? ` live ${clock((d.serviceDay + (d.realtimeDeparture ?? d.scheduledDeparture)) * 1000)}` : ""} ${d.trip?.route.mode} ${d.trip?.route.shortName} ${d.headsign ?? d.trip?.tripHeadsign} ${d.realtimeState}`;
  if (near?.length) {
    const seconds = Math.floor(now() / 1000);
    await step("Departures from the four nearest of them", async () => {
      const { stops } = await client.graph(DEPARTURES, { ids: near.slice(0, 4).map((s) => s.gtfsId), from: seconds, count: 3 });
      for (const s of stops) print(`  ${s.name} ${s.code ?? "-"}/${s.platformCode ?? "-"}: ${s.stoptimesWithoutPatterns.map(departure).join("; ") || "none"}`);
      const times = stops.flatMap((s) => s.stoptimesWithoutPatterns.map((d) => (d.serviceDay + (d.realtimeDeparture ?? d.scheduledDeparture)) * 1000));
      isTrue(times.length > 0 && times.every((at) => at > now() - 5 * 60_000 && at < now() + 25 * 3_600_000), "departures are counted from the day they belong to, and start now");
    });
    await step("The next one of each line at the nearest", async () => {
      const { stops } = await client.graph(DEPARTURES_BY_LINE, { ids: near.slice(0, 1).map((s) => s.gtfsId), from: seconds, count: 1 });
      for (const s of stops) print(`  ${s.name} ${s.code ?? "-"}: ${s.stoptimesForPatterns.flatMap((p) => p.stoptimes.map(departure)).slice(0, 12).join("; ") || "none"}`);
    });
  }

  // Disruptions
  await step("Disruptions in the whole region", async () => {
    const { alerts } = await client.graph(ALERTS, {});
    const seconds = now() / 1000;
    const current = alerts.filter((a) => (a.effectiveStartDate ?? 0) <= seconds && (a.effectiveEndDate ?? Infinity) >= seconds);
    const count = (all: string[]) => Object.entries(all.reduce<Record<string, number>>((sum, one) => ({ ...sum, [one]: (sum[one] ?? 0) + 1 }), {})).map(([what, n]) => `${what} ${n}`).join(", ");
    print(`  ${alerts.length}, ${new Set(alerts.map((a) => `${a.fiTitle} ${a.fiText}`)).size} different texts, ${current.length} in effect now; ${count(alerts.map((a) => a.alertSeverityLevel ?? "-"))}; ${count(alerts.map((a) => a.alertEffect ?? "-"))}`);
    print(`  about: ${count(alerts.flatMap((a) => a.entities.map((e) => e.__typename))) || "nothing named"}; longest text ${Math.max(0, ...alerts.map((a) => (a.enText ?? "").length))}`);
    for (const a of alerts.slice(0, 4)) print(`    ${a.alertSeverityLevel} "${a.enTitle ?? "-"}": ${(a.enText ?? "").replace(/\s+/g, " ").slice(0, 160)}`);
    // Which language stands in for a missing one can only be seen here
    const partly = alerts.filter((a) => new Set([a.fiText, a.svText, a.enText]).size < 3);
    print(`  not in all three languages: ${partly.length}`);
    for (const a of partly.slice(0, 4)) print(`    fi "${(a.fiTitle ?? "-").slice(0, 60)}", sv "${(a.svTitle ?? "-").slice(0, 60)}", en "${(a.enTitle ?? "-").slice(0, 60)}"; about ${count(a.entities.map((e) => e.__typename)) || "nothing named"}`);
    isTrue(partly.length < alerts.length, "most disruptions are told in English too");
  });

  // Last, so that a refusal spoils nothing
  await step("A wrong key", async () => {
    const wrong = "0".repeat(32);
    for (const ask of [(c: Digitransit) => c.graph(HELLO, {}), (c: Digitransit) => searchStops(c, "Kamppi", "en")]) {
      const other: { refusal: Refusal | undefined } = { refusal: undefined };
      const wrongKey = new Digitransit({ key: () => wrong, refusal: () => other.refusal, setRefusal: (to) => (other.refusal = to), whole: (work) => work() }, send, { now, gapMs, heard });
      await ask(wrongKey).catch(() => undefined);
      isTrue(other.refusal?.status === 401, "a wrong key is answered with 401");
    }
  });

  if (refusal) print(`\nDigitransit refused (status ${refusal.status}), so this stopped.`);
  if (left) print(`\nNot asked: ${left} of the questions${refusal ? "" : ", because it took too long"}.`);
  print(`\n${differs || left ? "Something differs from what was assumed. That's what this is for." : "Everything was as assumed."} ${requests} requests in ${Math.round((Date.now() - began) / 1000)} s. The key was not saved, and it isn't in this text.`);
  return !differs && !left;
}
