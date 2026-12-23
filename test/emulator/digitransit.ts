/**
 * An imitation of Digitransit. Questions run against the route planner's
 * published schema, so one that the real one would refuse is refused here too,
 * and answers have its form. The planner knows rides with at most one change.
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { buildSchema, experimentalExecuteIncrementally, parse, validate } from "graphql";
import { isoOf } from "../../src/time.js";
import { type Known, type Line, LINES, PLACES, STATIONS, type Stop, STOPS } from "./world.js";

export const KEY = "0123456789abcdef0123456789abcdef";
export const SCHEMA = buildSchema(readFileSync("test/emulator/opentripplanner/schema.graphqls", "utf8"));

const MINUTE = 60_000;
const WALKS = 1.05; // metres a second, all told

export interface Heard {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | undefined>;
  /** The question's name and variables */
  name?: string;
  variables?: Record<string, any>;
}
export interface Alert {
  header: Partial<Record<"fi" | "sv" | "en", string>>;
  text: Partial<Record<"fi" | "sv" | "en", string>>;
  severity?: "INFO" | "WARNING" | "SEVERE";
  effect?: string;
  from: number;
  to: number;
  /** Names of lines, or codes of stops */
  lines?: string[];
  stops?: string[];
}
type Instead = { status: number; body?: string; headers?: Record<string, string> };

const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 55_400);
const stopOf = (id: string): Stop => STOPS.find((s) => s.id === id)!;
/** Midnight as timetables count it: 12 hours before noon */
const serviceDay = (at: number): number => {
  const date = isoOf(at - 4 * 60 * MINUTE).slice(0, 10);
  const noon = [2, 3].map((h) => Date.parse(`${date}T${String(12 - h).padStart(2, "0")}:00:00Z`)).find((t) => isoOf(t).slice(11, 16) === "12:00")!;
  return noon - 12 * 60 * MINUTE;
};
const folded = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export class FakeDigitransit {
  heard: Heard[] = [];
  key = KEY;
  now: () => number = Date.now;
  /** Seconds late, by line, for what leaves in the next hour. Undefined: nobody knows where it is */
  late: Record<string, number | undefined> = { M1: 60, P: 0 };
  /** Cancelled: the line and when it leaves its first stop, as "571 15:00" */
  cancelled = new Set<string>();
  alerts: Alert[] = [];
  price = 3.2;
  /** An answer in place of its own */
  instead: (h: Heard) => Instead | "hang up" | undefined = () => undefined;
  private server: Server | undefined;

  get url(): string {
    return `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }
  async start(): Promise<this> {
    this.server = createServer(this.handle);
    await new Promise<void>((done) => this.server!.listen(0, "127.0.0.1", done));
    return this;
  }
  stop(): void {
    this.server?.closeAllConnections();
    this.server?.close();
  }
  asked = (name: string): Heard[] => this.heard.filter((h) => h.name === name || h.path.endsWith(name));

  handle = (req: IncomingMessage, res: ServerResponse): void => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
      const url = new URL(req.url ?? "/", `https://${req.headers.host}`);
      const h: Heard = { method: req.method ?? "", path: url.pathname, query: url.searchParams, headers: req.headers as Record<string, string> };
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "Content-Type": "application/json", ...headers });
        res.end(typeof body === "string" ? body : JSON.stringify(body));
      };
      let asked: { query?: string; variables?: Record<string, unknown> } = {};
      if (h.method === "POST") {
        asked = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        h.name = /query (\w+)/.exec(asked.query ?? "")?.[1] ?? "";
        h.variables = asked.variables ?? {};
      }
      this.heard.push(h);
      if (req.headers["digitransit-subscription-key"] !== this.key) return send(401, { statusCode: 401, message: "Access denied due to invalid subscription key. Make sure to provide a valid key for an active subscription." });
      const other = this.instead(h);
      if (other === "hang up") return void req.socket.destroy();
      if (other) return send(other.status, other.body ?? "", other.headers);
      if (h.method === "POST" && url.pathname === "/routing/v2/hsl/gtfs/v1") return send(200, await this.graph(asked.query ?? "", h));
      if (url.pathname === "/geocoding/v1/search") return send(200, this.search(url.searchParams));
      if (url.pathname === "/geocoding/v1/reverse") return send(200, this.reverse(url.searchParams));
      send(404, { statusCode: 404, message: "Resource not found" });
    })().catch((err) => {
      res.writeHead(500).end(String(err));
    });
  };

  // The place search

  private feature(name: string, layer: string, town: string, at: { lat: number; lon: number }, confidence: number, more: object = {}) {
    return { type: "Feature", geometry: { type: "Point", coordinates: [at.lon, at.lat] }, properties: { id: `${layer}:${name}`, gid: `x:${layer}:${name}`, layer, source: "openstreetmap", name, confidence, localadmin: town, locality: town, label: `${name}, ${town}`, ...more } };
  }

  /** As unhelpful as such a search is: a few matching letters give a result, only less sure */
  private search(q: URLSearchParams) {
    const [text, lang] = [q.get("text") ?? "", q.get("lang") ?? "fi"];
    const layers = new Set((q.get("layers") ?? "").split(","));
    const [asked = "", town] = folded(text).split(/\s*,\s*/);
    const sure = (names: (string | undefined)[], towns: (string | undefined)[]): { confidence: number; n: number } => {
      const each = names.map((name, n) => {
        if (!name) return { confidence: 0, n };
        const [a, b] = [asked.split(/[\s-]+/), folded(name).split(/[\s-]+/)];
        const equal = a.filter((w) => b.includes(w)).length;
        const alike = a.filter((w) => !b.includes(w) && w.length > 3 && b.some((x) => x.startsWith(w.slice(0, 5)))).length;
        const share = (equal + alike * 0.7) / Math.max(a.length, b.length);
        return { confidence: share, n };
      });
      const best = each.sort((x, y) => y.confidence - x.confidence || Number(y.n === ["fi", "sv", "en"].indexOf(lang)) - Number(x.n === ["fi", "sv", "en"].indexOf(lang)))[0]!;
      const inTown = !town || towns.some((t) => t && town.includes(folded(t)));
      return { ...best, confidence: best.confidence * (inTown ? 1 : 0.8) };
    };
    const polygon = q.get("boundary.polygon");
    const found = [
      ...PLACES.filter((p: Known) => layers.has(p.layer) && !(polygon && p.lat > 60.7)).map((p) => {
        const { confidence, n } = sure(p.names, [p.town, p.townSv]);
        const town = n === 1 ? (p.townSv ?? p.town) : p.town;
        return this.feature(p.names[n]!, p.layer, town, p, confidence, { ...(p.postcode && { postalcode: p.postcode }), ...(p.district && { neighbourhood: p.district }), label: [p.names[n], p.district, town].filter(Boolean).join(", ") });
      }),
      ...(layers.has("station") ? STATIONS : []).map((s) => {
        const { confidence, n } = sure([s.name, s.sv], [s.town]);
        return this.feature([s.name, s.sv][n]!, "station", s.town, s, confidence, { id: `GTFS:${s.id}`, source: "gtfshsl" });
      }),
      ...(layers.has("stop") ? STOPS.filter((s) => !s.station) : []).map((s) => {
        const { confidence, n } = sure([s.name, s.sv, s.code ?? undefined], ["Helsinki"]);
        return this.feature(n === 1 ? s.sv : s.name, "stop", s.zone === "C" ? "Vantaa" : "Helsinki", s, confidence, { id: `GTFS:${s.id}#${s.code}`, source: "gtfshsl", label: `${n === 1 ? s.sv : s.name} ${s.code}, ${s.zone === "C" ? "Vantaa" : "Helsinki"}` });
      }),
    ].filter((f) => f.properties.confidence > 0.3);
    found.sort((a, b) => b.properties.confidence - a.properties.confidence);
    const once = q.get("dedupestops") ? found.filter((f, i) => f.properties.layer !== "stop" || found.findIndex((g) => g.properties.name === f.properties.name && g.properties.layer === "stop") === i) : found;
    return { type: "FeatureCollection", features: once.slice(0, Number(q.get("size") ?? 10)) };
  }

  private reverse(q: URLSearchParams) {
    const at = { lat: Number(q.get("point.lat")), lon: Number(q.get("point.lon")) };
    const near = PLACES.filter((p) => p.layer === "address").sort((a, b) => metres(a, at) - metres(b, at))[0]!;
    return { type: "FeatureCollection", features: metres(near, at) > 1500 ? [] : [this.feature(near.names[0], "address", near.town, near, 0.8, { label: `${near.names[0]}, ${near.town}` })] };
  }

  // The route planner

  private async graph(query: string, h: Heard): Promise<unknown> {
    const document = parse(query);
    const wrong = validate(SCHEMA, document);
    if (wrong.length) return { errors: wrong.map((e) => ({ message: e.message })) };
    const lang = (h.headers["accept-language"] ?? "fi") as "fi" | "sv" | "en";
    return JSON.parse(JSON.stringify(await experimentalExecuteIncrementally({ schema: SCHEMA, document, variableValues: h.variables ?? {}, rootValue: this.root(lang) })));
  }

  private alertsOf(lang: "fi" | "sv" | "en", which: (a: Alert) => boolean) {
    return this.alerts.filter(which).map((a) => ({
      __typename: "Alert",
      id: `alert-${this.alerts.indexOf(a)}`,
      alertHeaderText: a.header[lang] ?? a.header.fi,
      alertDescriptionText: a.text[lang] ?? a.text.fi,
      alertSeverityLevel: a.severity ?? "WARNING",
      alertEffect: a.effect ?? "OTHER_EFFECT",
      effectiveStartDate: Math.floor(a.from / 1000),
      effectiveEndDate: Math.floor(a.to / 1000),
      entities: [...(a.lines ?? []).map((name) => ({ __typename: "Route", shortName: name, mode: LINES.find((l) => l.name === name)?.mode })), ...(a.stops ?? []).map((code) => ({ __typename: "Stop", ...this.stopFor(STOPS.find((s) => s.code === code)!, lang) }))],
    }));
  }

  private stationFor(id: string, lang: string) {
    const s = STATIONS.find((x) => x.id === id);
    return s && { __typename: "Stop", gtfsId: s.id, name: lang === "sv" ? s.sv : s.name, code: null, platformCode: null, zoneId: null, lat: s.lat, lon: s.lon, parentStation: null };
  }
  private stopFor(s: Stop, lang: "fi" | "sv" | "en"): Record<string, unknown> {
    type Which = { startTime: number; numberOfDepartures: number; omitCanceled: boolean };
    const next = (line: Line, { startTime, numberOfDepartures, omitCanceled }: Which) => this.departures(line, s.id, startTime * 1000, numberOfDepartures, omitCanceled, lang);
    const lines = LINES.filter((l) => l.stops.slice(0, -1).some(([id]) => id === s.id));
    return {
      __typename: "Stop",
      gtfsId: s.id,
      name: lang === "sv" ? s.sv : s.name,
      code: s.code,
      platformCode: s.platform,
      zoneId: s.zone,
      lat: s.lat,
      lon: s.lon,
      parentStation: s.station ? this.stationFor(s.station, lang) : null,
      alerts: this.alertsOf(lang, (a) => a.stops?.includes(s.code ?? "") ?? false),
      stoptimesWithoutPatterns: (which: Which) => lines.flatMap((l) => next(l, which)).sort((a, b) => a.serviceDay + a.scheduledDeparture - b.serviceDay - b.scheduledDeparture).slice(0, which.numberOfDepartures),
      stoptimesForPatterns: (which: Which) => lines.map((l) => ({ stoptimes: next(l, which) })),
    };
  }

  /** What's known of a trip that leaves its first stop then */
  private live(line: Line, first: number): { cancelled: boolean; late: number | undefined } {
    const soon = first > this.now() - 60 * MINUTE && first < this.now() + 60 * MINUTE;
    return { cancelled: this.cancelled.has(`${line.name} ${isoOf(first).slice(11, 16)}`), late: soon ? this.late[line.name] : undefined };
  }
  private departures(line: Line, stop: string, from: number, count: number, omitCanceled: boolean, lang: string) {
    const minutes = line.stops.find(([id]) => id === stop)![1];
    const every = line.every * MINUTE;
    const found = [];
    for (let first = Math.ceil((from - minutes * MINUTE) / every) * every; found.length < count; first += every) {
      const { cancelled, late } = this.live(line, first);
      if (cancelled && omitCanceled) continue;
      const at = first + minutes * MINUTE;
      const day = serviceDay(at);
      const seconds = (at - day) / 1000;
      found.push({
        serviceDay: day / 1000,
        scheduledDeparture: seconds,
        realtimeDeparture: seconds + (late ?? 0),
        realtime: late !== undefined && !cancelled,
        realtimeState: cancelled ? "CANCELED" : late === undefined ? "SCHEDULED" : "UPDATED",
        headsign: lang === "sv" ? line.sv : line.headsign,
        trip: { tripHeadsign: line.headsign, isReplacement: false, route: { shortName: line.name, longName: null, mode: line.mode } },
      });
    }
    return found;
  }

  private root(lang: "fi" | "sv" | "en") {
    return {
      serviceTimeRange: { start: Math.floor(this.now() / 1000) - 86_400, end: Math.floor(this.now() / 1000) + 60 * 86_400 },
      stop: ({ id }: { id: string }) => STOPS.filter((s) => s.id === id).map((s) => this.stopFor(s, lang))[0] ?? null,
      station: ({ id }: { id: string }) => this.stationFor(id, lang) ?? null,
      stops: ({ ids }: { ids?: string[] }) => (ids ? ids.map((id) => STOPS.find((s) => s.id === id)) : STOPS).map((s) => (s ? this.stopFor(s, lang) : null)),
      stopsByRadius: ({ lat, lon, radius, first }: { lat: number; lon: number; radius: number; first: number }) => ({
        edges: STOPS.map((s) => ({ s, distance: Math.round(metres(s, { lat, lon }) * 1.2) }))
          .filter((x) => x.distance <= radius)
          .sort((a, b) => a.distance - b.distance)
          .slice(0, first)
          .map(({ s, distance }) => ({ node: { distance, stop: this.stopFor(s, lang) } })),
      }),
      alerts: () => this.alertsOf(lang, () => true),
      planConnection: (args: Record<string, any>) => this.plan(args, lang),
    };
  }

  private plan(args: Record<string, any>, lang: "fi" | "sv" | "en") {
    const none = (code: string, inputField: string | null = null) => ({ routingErrors: [{ code, description: code, inputField }], pageInfo: { startCursor: null, endCursor: null, hasNextPage: false, hasPreviousPage: false }, edges: [] });
    const placeOf = ({ label, location }: any) => {
      const id = location.stopLocation?.stopLocationId;
      const at = id ? [...STATIONS, ...STOPS].find((s) => s.id === id) : { lat: location.coordinate.latitude, lon: location.coordinate.longitude };
      return at && { label: label ?? "Origin", lat: at.lat, lon: at.lon };
    };
    const [from, to] = [placeOf(args["origin"]), placeOf(args["destination"])];
    if (!from) return none("LOCATION_NOT_FOUND", "FROM");
    if (!to) return none("LOCATION_NOT_FOUND", "TO");
    if (to.lat > 60.7) return none("OUTSIDE_BOUNDS", "TO");
    if (from.lat > 60.7) return none("OUTSIDE_BOUNDS", "FROM");
    const { earliestDeparture, latestArrival } = args["dateTime"];
    const arrive = latestArrival !== undefined;
    const asked = Date.parse(arrive ? latestArrival : earliestDeparture);
    if (asked > this.now() + 60 * 1440 * MINUTE) return none("OUTSIDE_SERVICE_PERIOD", "DATE_TIME");

    const { street, transit, accessibility } = args["preferences"];
    const stepFree = accessibility.wheelchair.enabled as boolean;
    const withCancelled = transit.timetable?.includeRealTimeCancellations === true;
    const walked = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.round(metres(a, b) * 1.2);
    const walkMs = (m: number) => Math.ceil(m / WALKS / 60) * MINUTE;
    const slack = 90_000;
    type Ride = { line: Line; on: Stop; off: Stop; first: number };
    type Way = { rides: Ride[]; start: number; end: number; walks: number[] };
    /** The pairs of stops of a line, in its direction */
    const parts = LINES.flatMap((line) => line.stops.flatMap(([a], i) => line.stops.slice(i + 1).map(([b]) => ({ line, on: stopOf(a), off: stopOf(b) })))).filter((p) => !stepFree || (p.on.stepFree && p.off.stepFree));
    const minutes = (line: Line, stop: Stop) => line.stops.find(([id]) => id === stop.id)![1] * MINUTE;
    const near = 1000;
    const chains: (typeof parts)[] = [];
    for (const one of parts.filter((p) => walked(from, p.on) <= near)) {
      if (walked(one.off, to) <= near) chains.push([one]);
      else for (const two of parts) if (two.line.name !== one.line.name && walked(one.off, two.on) <= 500 && walked(two.off, to) <= near) chains.push([one, two]);
    }
    const cursor: number | undefined = args["after"] ? Number(args["after"]) : args["before"] ? Number(args["before"]) : undefined;
    const ways: Way[] = [];
    for (const chain of chains) {
      const walks = [walked(from, chain[0]!.on), ...(chain[1] ? [walked(chain[0]!.off, chain[1].on)] : []), walked(chain.at(-1)!.off, to)];
      /** When it leaves the first stop of its line, to be at `on` at this time or later (or at the latest) */
      const nextAt = (line: Line, on: Stop, at: number) => {
        const every = line.every * MINUTE;
        let first = Math.ceil((at - minutes(line, on)) / every) * every;
        while (!withCancelled && this.live(line, first).cancelled) first += every;
        return first;
      };
      const begin = arrive ? asked - 150 * MINUTE : asked;
      for (let at = begin; at < begin + 150 * MINUTE; ) {
        const rides: Ride[] = [];
        let ready = at + walkMs(walks[0]!);
        for (const [i, part] of chain.entries()) {
          const first = nextAt(part.line, part.on, ready);
          rides.push({ ...part, first });
          ready = first + minutes(part.line, part.off) + (i + 1 < chain.length ? walkMs(walks[1]!) + slack : 0);
        }
        const [one, last] = [rides[0]!, rides.at(-1)!];
        const board = one.first + minutes(one.line, one.on);
        const way = { rides, walks, start: board - walkMs(walks[0]!), end: last.first + minutes(last.line, last.off) + walkMs(walks.at(-1)!) };
        if (!arrive || way.end <= asked) ways.push(way);
        at = board - walkMs(walks[0]!) + MINUTE;
      }
    }
    const cost = (w: Way) => (w.end - w.start) / 1000 + (w.rides.length - 1) * transit.transfer.cost + (w.walks.reduce((a, b) => a + b, 0) / WALKS) * (street.walk.reluctance - 1);
    // One that's worse in every way than another isn't shown
    const good = ways.filter((w) => !ways.some((v) => v !== w && v.start >= w.start && v.end <= w.end && cost(v) < cost(w)));
    good.sort((a, b) => (arrive ? b.start - a.start : a.end - b.end) || cost(a) - cost(b));
    const page = good.filter((w) => cursor === undefined || (arrive ? w.start < cursor : w.start > cursor)).slice(0, args["first"] ?? args["last"]);
    const direct = walked(from, to);
    const onFoot = direct < 2000 && cursor === undefined ? [this.walkOnly(from, to, direct, asked, arrive)] : [];
    const starts = page.map((w) => w.start);
    return {
      searchDateTime: isoOf(asked),
      routingErrors: page.length ? [] : [{ code: onFoot.length ? "WALKING_BETTER_THAN_TRANSIT" : "NO_TRANSIT_CONNECTION", description: "", inputField: null }],
      pageInfo: { startCursor: starts.length ? String(Math.min(...starts)) : null, endCursor: starts.length ? String(Math.max(...starts)) : null, hasNextPage: true, hasPreviousPage: true },
      // As the real one: on foot first, whatever else there is
      edges: [...onFoot, ...page.map((w) => this.itinerary(w, from, to, lang, walkMs))].map((node, i) => ({ cursor: String(i), node })),
    };
  }

  private walkOnly(from: { label: string }, to: { label: string }, distance: number, asked: number, arrive: boolean) {
    const ms = Math.ceil(distance / WALKS / 60) * MINUTE;
    const [start, end] = arrive ? [asked - ms, asked] : [asked, asked + ms];
    return { start: isoOf(start), end: isoOf(end), duration: ms / 1000, walkDistance: distance, numberOfTransfers: 0, legs: [this.walkLeg(start, end, distance, { name: from.label }, { name: to.label })] };
  }
  private walkLeg(start: number, end: number, distance: number, from: object, to: object) {
    return { mode: "WALK", duration: (end - start) / 1000, distance, transitLeg: false, interlineWithPreviousLeg: false, headsign: null, realtimeState: null, start: { scheduledTime: isoOf(start), estimated: null }, end: { scheduledTime: isoOf(end), estimated: null }, route: null, trip: null, from, to, stopCalls: [], fareProducts: [], alerts: [] };
  }

  private itinerary(way: { rides: { line: Line; on: Stop; off: Stop; first: number }[]; start: number; end: number; walks: number[] }, from: { label: string }, to: { label: string }, lang: "fi" | "sv" | "en", walkMs: (m: number) => number) {
    const at = (s: Stop) => ({ name: lang === "sv" ? s.sv : s.name, stop: this.stopFor(s, lang) });
    const zones = [...new Set(way.rides.flatMap(({ on, off }) => [on.zone, off.zone]))].sort();
    const letters = zones.length === 1 && zones[0] === "A" ? "AB" : "ABCD".slice("ABCD".indexOf(zones[0]!), "ABCD".indexOf(zones.at(-1)!) + 1);
    const ticket = { id: `use-${letters}`, product: { __typename: "DefaultFareProduct", id: `HSL:${letters}`, name: letters, price: { amount: this.price + (letters.length - 2) * 1.3, currency: { code: "EUR", digits: 2 } } } };
    const legs: object[] = [];
    let time = way.start;
    let place: object = { name: from.label };
    way.rides.forEach(({ line, on, off, first }, i) => {
      const [board, alight] = [on, off].map((s) => first + line.stops.find(([id]) => id === s.id)![1] * MINUTE) as [number, number];
      const { cancelled, late } = this.live(line, first);
      if (way.walks[i]) legs.push(this.walkLeg(i ? time : board - walkMs(way.walks[i]!), i ? time + walkMs(way.walks[i]!) : board, way.walks[i]!, place, at(on)));
      const when = (t: number) => ({ scheduledTime: isoOf(t), estimated: late === undefined ? null : { time: isoOf(t + late * 1000), delay: `PT${late}S` } });
      const calls = line.stops.findIndex(([id]) => id === off.id) - line.stops.findIndex(([id]) => id === on.id) + 1;
      legs.push({
        mode: line.mode,
        duration: (alight - board) / 1000,
        distance: 5000,
        transitLeg: true,
        interlineWithPreviousLeg: false,
        headsign: lang === "sv" ? line.sv : line.headsign,
        realtimeState: cancelled ? "CANCELED" : late === undefined ? "SCHEDULED" : "UPDATED",
        start: when(board),
        end: when(alight),
        route: { gtfsId: line.id, shortName: line.name, longName: null },
        trip: { tripHeadsign: line.headsign, isReplacement: false },
        from: at(on),
        to: at(off),
        stopCalls: Array.from({ length: calls }, () => ({ __typename: "StopCall" })),
        fareProducts: [ticket],
        alerts: this.alertsOf(lang, (a) => (a.lines?.includes(line.name) ?? false) || (a.stops?.some((c) => c === on.code || c === off.code) ?? false)),
      });
      [time, place] = [alight, at(off)];
    });
    const last = way.walks.at(-1)!;
    if (last) legs.push(this.walkLeg(time, time + walkMs(last), last, place, { name: to.label }));
    return { start: isoOf(way.start), end: isoOf(way.end), duration: (way.end - way.start) / 1000, walkDistance: way.walks.reduce((a, b) => a + b, 0), numberOfTransfers: way.rides.length - 1, legs };
  }
}
