/**
 * An imitation of Digitransit. Questions run against the route planner's
 * published schema, so one that the real one would refuse is refused here too,
 * and answers have its form. What was asked of the real one is answered as it
 * did (observed-2026-12-23.txt). The planner knows rides with at most one change.
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { buildSchema, experimentalExecuteIncrementally, parse, validate } from "graphql";
import { isoOf } from "../../src/time.js";
import { type Line, LINES, PLACES, SEARCHED, SEEN, type Seen, type SeenHit, type SeenRide, STATIONS, type Stop, STOPS, STOPS_BY_CODE } from "./world.js";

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
  /** Names of lines, and codes of stops or ids of stations */
  lines?: string[];
  stops?: string[];
  /** A line at one stop only: the stop's code and the line's name */
  lineAtStop?: [string, string][];
  /** About all of HSL's traffic: it comes with every ride */
  everything?: boolean;
  /** How many things it names that the planner doesn't know */
  unknown?: number;
}
type Lang = "fi" | "sv" | "en";
/** `stops`: its page begins and never ends */
type Instead = { status: number; body?: string; headers?: Record<string, string>; stops?: boolean };
type Other = Instead | "hang up" | "never" | undefined;

const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 55_400);
const stopOf = (id: string): Stop => STOPS.find((s) => s.id === id)!;
/** Midnight as timetables count it: 12 hours before noon */
const serviceDay = (at: number): number => {
  const date = isoOf(at - 4 * 60 * MINUTE).slice(0, 10);
  const noon = [2, 3].map((h) => Date.parse(`${date}T${String(12 - h).padStart(2, "0")}:00:00Z`)).find((t) => isoOf(t).slice(11, 16) === "12:00")!;
  return noon - 12 * 60 * MINUTE;
};
/** When a line next leaves its first stop */
const nextStart = ({ every, offset = 0, once }: Line, at: number): number => {
  if (once) {
    const [h, m] = once.split(":").map(Number) as [number, number];
    const today = serviceDay(at) + (h * 60 + m) * MINUTE;
    return today >= at ? today : serviceDay(at + 1440 * MINUTE) + (h * 60 + m) * MINUTE;
  }
  return Math.ceil((at - offset * MINUTE) / (every * MINUTE)) * every * MINUTE + offset * MINUTE;
};
const folded = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export class FakeDigitransit {
  heard: Heard[] = [];
  key = KEY;
  now: () => number = Date.now;
  /** Seconds late, by line, for what leaves within an hour; or one departure, by when it leaves its first stop. Others are known from the timetable only */
  late: Record<string, number | undefined> = { M1: 0, M2: 0, P: 0, "M1 16:36": 60 };
  /** Cancelled: the line and when it leaves its first stop, as "571 15:00" */
  cancelled = new Set<string>();
  alerts: Alert[] = [];
  /** Each ride with a ticket of its own, as when no single one is good for all */
  ticketPerRide = false;
  /** An answer in place of its own */
  instead: (h: Heard) => Other | Promise<Other> = () => undefined;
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
      if (req.headers["digitransit-subscription-key"] !== this.key) return send(401, '{ "statusCode": 401, "message": "Access denied due to invalid subscription key. Make sure to provide a valid key for an active subscription." }');
      const other = await this.instead(h);
      if (other === "hang up") return void req.socket.destroy();
      if (other === "never") return;
      if (other?.stops) return void res.writeHead(other.status, other.headers).write("{");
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

  /** As the real one: always ten, sure of nearly all of them, and under the name that's most like what was asked, whatever its language */
  private search(q: URLSearchParams) {
    const [text, lang, size] = [q.get("text") ?? "", q.get("lang") ?? "fi", Number(q.get("size") ?? 10)];
    const layers = new Set((q.get("layers") ?? "").split(","));
    const [stops, everywhere] = [layers.has("stop"), !q.get("boundary.polygon")];
    const seen = SEARCHED.get(`${stops ? "stops" : everywhere ? "everywhere" : "places"}|${lang}|${text}`) ?? [];
    const like = (name: string) => {
      const pairs = (t: string) => new Set(Array.from({ length: Math.max(1, t.length - 1) }, (_, i) => t.slice(i, i + 2)));
      const [a, b] = [pairs(folded(text)), pairs(folded(name))];
      return (2 * [...a].filter((x) => b.has(x)).length) / (a.size + b.size);
    };
    const found = this.known(stops)
      .filter((k) => layers.has(k.layer) && (stops || everywhere || k.lat < 60.45) && (everywhere || stops || k.lon < 25.5))
      .map((k) => {
        const [first, ...others] = k.names.map((name, n) => ({ name, n, share: like(name) })).toSorted((x, y) => y.share - x.share || Number(y.n === ["fi", "sv", "en"].indexOf(lang)) - Number(x.n === ["fi", "sv", "en"].indexOf(lang)));
        const share = Math.max(first!.share, like(`${first!.name}, ${k.town}`), k.code && folded(k.code) === folded(text) ? 1 : 0);
        const town = first!.n === 1 ? (k.townSv ?? k.town) : k.town;
        // Another name that fits as well stands in brackets
        const also = others.find((o) => o.share > 0.75)?.name;
        const hit: SeenHit = { name: first!.name, label: `${first!.name}${also ? ` (${also})` : ""}, ${[k.district, town].filter(Boolean).join(", ")}`, layer: k.layer, town, postcode: k.postcode, confidence: Math.round((share === 1 ? 1 : 0.8 + share * 0.19) * 1000) / 1000, lat: k.lat, lon: k.lon, ...(k.id && { id: k.id }), ...(k.code && { code: k.code }) };
        return hit;
      })
      .toSorted((a, b) => b.confidence - a.confidence)
      .filter((h) => !seen.some((s) => (h.id ? s.id === h.id : s.label === h.label)));
    // Of the recorded answers only the first five are known
    const least = seen.at(-1)?.confidence ?? 1;
    const all = [...seen, ...found.map((h) => ({ ...h, confidence: Math.min(h.confidence, least) }))].slice(0, seen.length === 1 ? 1 : size);
    return { type: "FeatureCollection", features: all.map((h) => this.feature(h)) };
  }

  private feature({ name, label, layer, town, postcode, confidence, lat, lon, id, code }: SeenHit) {
    const exact = STATIONS.find((s) => s.id === id) ?? { lat, lon };
    const properties = { id: id ? `GTFS:${id}${code ? `#${code}` : ""}` : `${layer}:${name}`, gid: `x:${layer}:${name}`, layer, source: id ? "gtfsHSL" : "openstreetmap", name, confidence, localadmin: town, locality: town, label, ...(postcode && { postalcode: postcode }) };
    return { type: "Feature", geometry: { type: "Point", coordinates: [exact.lon, exact.lat] }, properties };
  }

  private known(stops: boolean) {
    type One = { names: string[]; layer: string; town: string; townSv?: string | undefined; district?: string | undefined; postcode?: string | undefined; lat: number; lon: number; id?: string; code?: string | undefined };
    const sv: Record<string, string> = { Helsinki: "Helsingfors", Espoo: "Esbo", Vantaa: "Vanda", Kauniainen: "Grankulla" };
    const all: One[] = stops
      ? [
          ...STATIONS.map((s) => ({ ...s, names: [s.name, s.sv, ...(s.also ? [s.also] : [])], layer: "station", townSv: sv[s.town] })),
          ...STOPS.map((s) => {
            const town = s.code!.startsWith("V") ? "Vantaa" : s.code!.startsWith("E") ? "Espoo" : "Helsinki";
            return { names: [s.name, s.sv], layer: "stop", town, townSv: sv[town], lat: s.lat, lon: s.lon, id: s.id, code: s.code ?? undefined };
          }),
        ]
      : PLACES.map((p) => ({ ...p, names: p.names.map((n) => n ?? p.names[0]) }));
    for (const [key, hits] of SEARCHED) {
      if (key.startsWith("stops") !== stops) continue;
      for (const h of hits) {
        const isKnown = all.some((k) => (h.id ? k.id === h.id : k.names.includes(h.name) && Math.abs(k.lat - h.lat) < 1e-6));
        if (!isKnown) all.push({ names: [h.name], layer: h.layer, town: h.town, district: h.label.split(", ").slice(1, -1).at(-1), postcode: h.postcode, lat: h.lat, lon: h.lon, ...(h.id && { id: h.id }), code: h.code });
      }
    }
    return all;
  }

  private reverse(q: URLSearchParams) {
    const at = { lat: Number(q.get("point.lat")), lon: Number(q.get("point.lon")) };
    const known = [{ names: ["Kampinkuja 1"], layer: "address", town: "Helsinki", postcode: "00100", lat: 60.169, lon: 24.9317 }, ...this.known(false)];
    const near = known.filter((p) => p.layer === "address").toSorted((a, b) => metres(a, at) - metres(b, at))[0]!;
    if (metres(near, at) > 1500) return { type: "FeatureCollection", features: [] };
    return { type: "FeatureCollection", features: [this.feature({ ...near, postcode: near.postcode, name: near.names[0]!, label: `${near.names[0]}, ${near.town}`, confidence: 0.9 } as SeenHit)] };
  }

  // The route planner

  private async graph(query: string, h: Heard): Promise<unknown> {
    const document = parse(query);
    const wrong = validate(SCHEMA, document);
    if (wrong.length) return { errors: wrong.map((e) => ({ message: e.message })) };
    const lang = (h.headers["accept-language"] ?? "fi") as Lang;
    return JSON.parse(JSON.stringify(await experimentalExecuteIncrementally({ schema: SCHEMA, document, variableValues: h.variables ?? {}, rootValue: this.root(lang) })));
  }

  private alertsOf(lang: Lang, which: (a: Alert) => boolean) {
    // Without the language that's asked for, it's some other one, and nothing says so
    const said = (of: Alert["header"]) => ({ language }: { language?: Lang }) => of[language ?? lang] ?? of.sv ?? of.fi ?? of.en;
    return this.alerts.filter(which).map((a) => ({
      __typename: "Alert",
      id: `alert-${this.alerts.indexOf(a)}`,
      alertHeaderText: said(a.header),
      alertDescriptionText: said(a.text),
      alertSeverityLevel: a.severity ?? "WARNING",
      alertEffect: a.effect ?? "OTHER_EFFECT",
      effectiveStartDate: Math.floor(a.from / 1000),
      effectiveEndDate: Math.floor(a.to / 1000),
      entities: () => [
        ...(a.lines ?? []).map((name) => ({ __typename: "Route", shortName: name, mode: LINES.find((l) => l.name === name)?.mode ?? "BUS" })),
        ...(a.stops ?? []).map((code) => ({ __typename: "Stop", ...(STOPS_BY_CODE.has(code) ? this.stopFor(STOPS_BY_CODE.get(code)!, lang) : this.stationFor(code, lang)) })),
        ...(a.lineAtStop ?? []).map(([code, name]) => ({ __typename: "StopOnRoute", stop: this.stopFor(STOPS_BY_CODE.get(code)!, lang), route: { __typename: "Route", shortName: name, mode: LINES.find((l) => l.name === name)!.mode } })),
        ...(a.everything ? [{ __typename: "Agency", name: "Helsingin seudun liikenne" }] : []),
        ...(a.unknown ? Array.from({ length: a.unknown }, () => ({ __typename: "Unknown", description: null })) : []),
      ],
    }));
  }

  private stationFor(id: string, lang: string) {
    const s = STATIONS.find((x) => x.id === id);
    return s && { __typename: "Stop", gtfsId: s.id, name: lang === "sv" ? s.sv : s.name, code: null, platformCode: null, zoneId: null, lat: s.lat, lon: s.lon, parentStation: null, routes: null, stops: () => STOPS.filter((x) => x.station === s.id).map((x) => this.stopFor(x, lang as Lang)) };
  }
  private stopFor(s: Stop, lang: Lang): Record<string, unknown> {
    type Which = { startTime: number; timeRange: number; numberOfDepartures: number; omitCanceled: boolean };
    const next = (line: Line, { startTime, timeRange, numberOfDepartures, omitCanceled }: Which) => this.departures(line, s.id, startTime * 1000, (startTime + timeRange) * 1000, numberOfDepartures, omitCanceled, lang);
    const lines = LINES.filter((l) => l.stops.slice(0, -1).some(([id]) => id === s.id));
    return {
      gtfsId: s.id,
      name: lang === "sv" ? s.sv : s.name,
      code: s.code,
      platformCode: s.platform,
      zoneId: s.zone,
      lat: s.lat,
      lon: s.lon,
      routes: () => [...new Map(LINES.filter((l) => l.stops.some(([id]) => id === s.id)).map((l) => [l.name, { __typename: "Route", shortName: l.name, mode: l.mode }])).values()],
      parentStation: s.station ? this.stationFor(s.station, lang) : null,
      alerts: () => this.alertsOf(lang, (a) => a.stops?.includes(s.code ?? "") ?? false),
      stoptimesWithoutPatterns: (which: Which) => lines.flatMap((l) => next(l, which)).sort((a, b) => a.serviceDay + a.scheduledDeparture - b.serviceDay - b.scheduledDeparture).slice(0, which.numberOfDepartures),
      stoptimesForPatterns: (which: Which) => lines.map((l) => ({ stoptimes: next(l, which) })),
    };
  }

  /** What's known of a trip that leaves its first stop then */
  private live(line: Line, first: number): { cancelled: boolean; late: number | undefined } {
    const soon = first > this.now() - 60 * MINUTE && first < this.now() + 60 * MINUTE && !line.once;
    const one = `${line.name} ${isoOf(first).slice(11, 16)}`;
    return { cancelled: this.cancelled.has(one), late: soon ? (this.late[one] ?? this.late[line.name]) : undefined };
  }
  private departures(line: Line, stop: string, from: number, until: number, count: number, omitCanceled: boolean, lang: string) {
    const minutes = line.stops.find(([id]) => id === stop)![1];
    const found = [];
    // A late one that hasn't come yet still counts
    for (let first = nextStart(line, from - (minutes + 10) * MINUTE); found.length < count; first = nextStart(line, first + 1)) {
      const { cancelled, late } = this.live(line, first);
      if ((cancelled && omitCanceled) || first + minutes * MINUTE + Math.max(0, late ?? 0) * 1000 < from) continue;
      const at = first + minutes * MINUTE;
      if (at > until) break;
      const day = serviceDay(at);
      const seconds = (at - day) / 1000;
      found.push({
        serviceDay: day / 1000,
        scheduledDeparture: seconds,
        realtimeDeparture: seconds + (late ?? 0),
        realtime: late !== undefined && !cancelled,
        realtimeState: cancelled ? "CANCELED" : late === undefined ? "SCHEDULED" : "UPDATED",
        headsign: lang === "sv" ? line.sv : line.headsign,
        trip: { tripHeadsign: line.headsign.split(" via ")[0], isReplacement: false, route: { shortName: line.name, longName: null, mode: line.mode } },
      });
    }
    return found;
  }

  private root(lang: Lang) {
    return {
      serviceTimeRange: { start: Math.floor(this.now() / 1000) - 86_400, end: Math.floor(this.now() / 1000) + 60 * 86_400 },
      stop: ({ id }: { id: string }) => STOPS.filter((s) => s.id === id).map((s) => this.stopFor(s, lang))[0] ?? null,
      station: ({ id }: { id: string }) => this.stationFor(id, lang) ?? null,
      stops: ({ ids }: { ids?: string[] }) => (ids ? ids.map((id) => STOPS.find((s) => s.id === id)) : STOPS).map((s) => (s ? this.stopFor(s, lang) : null)),
      stopsByRadius: ({ lat, lon, radius, first }: { lat: number; lon: number; radius: number; first: number }) => ({
        // Not quite the nearest first: the real one had a stop at 113 m after one at 180 m
        edges: STOPS.map((s) => ({ s, distance: Math.round(metres(s, { lat, lon }) * 1.2 + (s.inside ?? 0)) }))
          .filter((x) => x.distance <= radius)
          .sort((a, b) => (a.s.code === "H1215" ? 181 : a.distance) - (b.s.code === "H1215" ? 181 : b.distance))
          .slice(0, first)
          .map(({ s, distance }) => ({ node: { distance, stop: this.stopFor(s, lang) } })),
      }),
      alerts: () => this.alertsOf(lang, () => true),
      planConnection: (args: Record<string, any>) => this.plan(args, lang),
    };
  }

  private plan(args: Record<string, any>, lang: Lang) {
    const none = (code: string, inputField: string | null = null) => ({ routingErrors: [{ code, description: code, inputField }], pageInfo: { startCursor: null, endCursor: null, hasNextPage: false, hasPreviousPage: false }, edges: [] });
    const placeOf = ({ label, location }: any) => {
      const id = location.stopLocation?.stopLocationId;
      const at = id ? [...STATIONS, ...STOPS].find((s) => s.id === id) : { lat: location.coordinate.latitude, lon: location.coordinate.longitude };
      return at && { label: label ?? "Origin", lat: at.lat, lon: at.lon, id };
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
    const isSeen = arrive && isoOf(asked).slice(11, 16) === "08:30" && metres(from, STOPS_BY_CODE.get("H1309")!) < 50 && metres(to, STOPS_BY_CODE.get("V5310")!) < 500 && !args["before"];
    if (isSeen) {
      const seen = SEEN[stepFree ? "step_free" : transit.transfer.cost > 1000 ? "fewer_changes" : street.walk.reluctance > 2 ? "less_walking" : "usual"];
      return { searchDateTime: isoOf(asked), routingErrors: [], pageInfo: { startCursor: "1", endCursor: "2", hasNextPage: true, hasPreviousPage: true }, edges: seen.map((j, i) => ({ cursor: String(i), node: this.seen(j, isoOf(asked), from, to, lang) })) };
    }
    const withCancelled = transit.timetable?.includeRealTimeCancellations === true;
    // From a station one is already at its platforms
    const walked = (a: { lat: number; lon: number; id?: string; station?: string }, b: { lat: number; lon: number; id?: string; station?: string }) => ([a.id, b.id].some((id) => id && (id === a.station || id === b.station)) ? 0 : Math.round(metres(a, b) * 1.2));
    const walkMs = (m: number) => Math.ceil(m / WALKS / 60) * MINUTE;
    const slack = 90_000;
    type Ride = { line: Line; on: Stop; off: Stop; first: number };
    type Way = { rides: Ride[]; start: number; end: number; walks: number[] };
    /** The pairs of stops of a line, in its direction */
    const parts = LINES.flatMap((line) => line.stops.flatMap(([a], i) => line.stops.slice(i + 1).map(([b]) => ({ line, on: stopOf(a), off: stopOf(b) })))).filter((p) => !stepFree || (p.on.stepFree && p.off.stepFree));
    const minutes = (line: Line, stop: Stop) => line.stops.find(([id]) => id === stop.id)![1] * MINUTE;
    const near = 1000;
    const daily = parts.filter((p) => !p.line.once);
    const chains: (typeof parts)[] = [];
    for (const one of daily.filter((p) => walked(from, p.on) <= near)) {
      if (walked(one.off, to) <= near) chains.push([one]);
      else for (const two of daily) if (two.line.name !== one.line.name && walked(one.off, two.on) <= 500 && walked(two.off, to) <= near) chains.push([one, two]);
    }
    const cursor: number | undefined = args["after"] ? Number(args["after"]) : args["before"] ? Number(args["before"]) : undefined;
    const ways: Way[] = [];
    for (const chain of chains) {
      const walks = [walked(from, chain[0]!.on), ...(chain[1] ? [walked(chain[0]!.off, chain[1].on)] : []), walked(chain.at(-1)!.off, to)];
      /** When it leaves the first stop of its line, to be at `on` at this time or later (or at the latest) */
      const nextAt = (line: Line, on: Stop, at: number) => {
        for (let first = nextStart(line, at - minutes(line, on) - 10 * MINUTE); ; first = nextStart(line, first + 1)) {
          const { cancelled, late = 0 } = this.live(line, first);
          if (first + minutes(line, on) + late * 1000 >= at && (withCancelled || !cancelled)) return first;
        }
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
        at = Math.max(at, board + (this.live(one.line, one.first).late ?? 0) * 1000 - walkMs(walks[0]!)) + MINUTE;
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
  private at = (s: Stop, lang: Lang) => ({ name: lang === "sv" ? s.sv : s.name, stop: this.stopFor(s, lang) });
  private tickets = 0;
  private ticket(stops: Stop[]) {
    const zones = [...new Set(stops.map((s) => s.zone))].sort();
    const letters = zones.length === 1 && zones[0] === "A" ? "AB" : "ABCD".slice("ABCD".indexOf(zones[0]!), "ABCD".indexOf(zones.at(-1)!) + 1);
    // The name says nothing about the zones. One ticket has the same id on every ride it's good for
    return { id: `2cb1f2c1-${letters}${this.ticketPerRide ? `-${this.tickets++}` : ""}`, product: { __typename: "DefaultFareProduct", id: `HSL:${letters}`, name: "regular", price: { amount: letters.length > 2 ? 4.5 : 3.3, currency: { code: "EUR", digits: 2 } } } };
  }
  private alertsOn = (line: string, on: Stop, off: Stop, lang: Lang) => this.alertsOf(lang, (a) => (a.everything ?? false) || (a.lines?.includes(line) ?? false) || (a.stops?.some((c) => c === on.code || c === off.code) ?? false));

  /** One of the journeys that the real planner gave */
  private seen({ start, end, legs }: Seen, day: string, from: { label: string }, to: { label: string }, lang: Lang) {
    const time = (clock: string) => Date.parse(`${day.slice(0, 11)}${clock}:00${day.slice(19)}`);
    const rides = legs.filter((l) => typeof l !== "number");
    const stop = (code: string) => STOPS_BY_CODE.get(code)!;
    const ticket = this.ticket(rides.flatMap(([, , a, b]) => [stop(a), stop(b)]));
    let [now, place] = [time(start), { name: from.label } as object];
    const made = legs.map((leg, i) => {
      const next = legs[i + 1];
      if (typeof leg === "number") {
        const until = next === undefined ? time(end) : i === 0 ? time((next as SeenRide)[4]) : now + Math.ceil(leg / 1.28 / 60) * MINUTE;
        const there = next === undefined ? { name: to.label } : this.at(stop((next as SeenRide)[2]), lang);
        const walk = this.walkLeg(now, until, leg, place, there);
        [now, place] = [until, there];
        return walk;
      }
      const [mode, line, a, b, leaves, arrives, headsign] = leg;
      [now, place] = [time(arrives), this.at(stop(b), lang)];
      const when = (t: string) => ({ scheduledTime: isoOf(time(t)), estimated: null });
      return { mode, duration: (time(arrives) - time(leaves)) / 1000, distance: 9000, transitLeg: true, interlineWithPreviousLeg: false, headsign, realtimeState: "SCHEDULED", start: when(leaves), end: when(arrives), route: { gtfsId: line === "400" ? "HSL:4400" : `HSL:${mode === "RAIL" ? "3002" : "1"}${line}`, shortName: line, longName: null }, trip: { tripHeadsign: line === "P" ? "Helsinki" : headsign.split(" via ")[0], isReplacement: false }, from: this.at(stop(a), lang), to: this.at(stop(b), lang), stopCalls: Array.from({ length: line === "400" ? 23 : line === "P" ? 6 : 8 }, () => ({ __typename: "StopCall" })), fareProducts: [this.ticketPerRide ? this.ticket([stop(a), stop(b)]) : ticket], alerts: this.alertsOn(line, stop(a), stop(b), lang) };
    });
    return { start: isoOf(time(start)), end: isoOf(time(end)), duration: (time(end) - time(start)) / 1000, walkDistance: legs.reduce<number>((all, l) => all + (typeof l === "number" ? l : 0), 0), numberOfTransfers: rides.length - 1, legs: made };
  }

  private itinerary(way: { rides: { line: Line; on: Stop; off: Stop; first: number }[]; start: number; end: number; walks: number[] }, from: { label: string }, to: { label: string }, lang: Lang, walkMs: (m: number) => number) {
    const ticket = this.ticket(way.rides.flatMap(({ on, off }) => [on, off]));
    const legs: object[] = [];
    // A walk goes with the ride before or after it: its times move with a late one, and nothing in it says so
    const lateness = (i: number) => (this.live(way.rides[i]!.line, way.rides[i]!.first).late ?? 0) * 1000;
    let time = way.start;
    let place: object = { name: from.label };
    way.rides.forEach(({ line, on, off, first }, i) => {
      const [board, alight] = [on, off].map((s) => first + line.stops.find(([id]) => id === s.id)![1] * MINUTE) as [number, number];
      const { cancelled, late } = this.live(line, first);
      const starts = i ? time : board + lateness(0) - walkMs(way.walks[0]!);
      if (way.walks[i]) legs.push(this.walkLeg(starts, starts + walkMs(way.walks[i]!), way.walks[i]!, place, this.at(on, lang)));
      const when = (t: number) => ({ scheduledTime: isoOf(t), estimated: late === undefined ? null : { time: isoOf(t + late * 1000), delay: `PT${late}S` } });
      const calls = line.name.startsWith("M") && on.code?.startsWith("H001") ? 6 : line.stops.findIndex(([id]) => id === off.id) - line.stops.findIndex(([id]) => id === on.id) + 1;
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
        trip: { tripHeadsign: line.headsign.split(" via ")[0], isReplacement: false },
        from: this.at(on, lang),
        to: this.at(off, lang),
        stopCalls: Array.from({ length: calls }, () => ({ __typename: "StopCall" })),
        fareProducts: [this.ticketPerRide ? this.ticket([on, off]) : ticket],
        alerts: this.alertsOn(line.name, on, off, lang),
      });
      [time, place] = [alight + lateness(i), this.at(off, lang)];
    });
    const last = way.walks.at(-1)!;
    if (last) legs.push(this.walkLeg(time, time + walkMs(last), last, place, { name: to.label }));
    // The whole journey's own times are the live ones
    const [start, end] = [way.start + lateness(0), way.end + lateness(way.rides.length - 1)];
    return { start: isoOf(start), end: isoOf(end), duration: (end - start) / 1000, walkDistance: way.walks.reduce((a, b) => a + b, 0), numberOfTransfers: way.rides.length - 1, legs };
  }
}

const H = 3_600_000;
/** The disruptions of 23 December 2026, as far as they were printed: thirty, of which one comes with every ride and has no English text */
export function asSeen(now: number): Alert[] {
  const text = (fi: string, en: string) => ({ fi, en, sv: `På svenska: ${fi}` });
  const known: Alert[] = [
    { header: text("Kantakaupungin ratikat kulkevat 28.12.-5.1. tavallista harvemmin, noin 12 min välein. Katso aikataulut Reittioppaasta.", "Reduced tram service in the city center 28 Dec–5 Jan: trams every 12 minutes. Check timetables in the Journey Planner."), text: text("Kantakaupungin ratikat kulkevat 28.12.-5.1. tavallista harvemmin, noin 12 minuutin välein. 1T ja 5T ajavat T-tunnuksin Länsisatamaan.", "City center trams will operate a reduced service from 28 Dec to 5 Jan, running every 12 minutes. Trams 1T and 5T will run to West Harbour daily."), effect: "REDUCED_SERVICE", from: now + 100 * H, to: now + 300 * H, lines: ["1T", "2", "4", "7", "8", "10"] },
    { header: text("Koulujen loma vaikuttaa bussiliikenteeseen 23.12.–6.1. Katso aikataulut Reittioppaasta.", "School holidays will affect bus services from 23 Dec to 6 Jan. See the Journey Planner for timetables."), text: text("Koulujen loma vaikuttaa bussiliikenteeseen 23.12.–6.1. Osa linjoista ei liikennöi.", "School holidays will affect bus services from 23 Dec to 6 Jan. Some bus routes will not operate or will operate to school holiday timetables during the school Christmas holidays."), effect: "MODIFIED_SERVICE", from: now - 10 * H, to: now + 330 * H, lines: Array.from({ length: 279 }, (_, i) => String(100 + i)) },
    { header: text("Pysäkki Hopealaakso Kruunuvuorenrannassa siirtyy 28.12.", "Hopealaakso stop in Kruunuvuorenranta to be relocated on 28 Dec. The stop is served by 87, 87N and 88 to Herttoniemi."), text: text("Pysäkki H4697 siirtyy 130 m.", "The Hopealaakso H4697 stop will be relocated 130 m backwards, to Haakoninlahdenkatu, on Mon 28 Dec. The stop is served by bus routes 87, 87N and 88 towards Herttoniemi."), effect: "OTHER_EFFECT", from: now + 100 * H, to: now + 900 * H, lines: ["87", "87N", "88"] },
    { header: text("Linjalla 561 voi olla viivästyksiä", "Possible delays on bus route 561"), text: text("Linjan 561 bussit voivat myöhästyä ruuhkan takia noin klo 17 asti.", "Buses on route 561 may be delayed due to traffic congestion until approximately 5pm. Check up-to-date departure times in the Journey Planner."), effect: "SIGNIFICANT_DELAYS", from: now - H, to: now + H / 4, lines: ["561"] },
    CHRISTMAS(now),
  ];
  const effects = [...Array<string>(5).fill("MODIFIED_SERVICE"), ...Array<string>(8).fill("DETOUR"), ...Array<string>(6).fill("OTHER_EFFECT"), ...Array<string>(6).fill("NO_EFFECT")];
  const others = effects.map((effect, i): Alert => {
    // One text comes twice, for different stops
    const n = i === 24 ? 23 : i;
    const line = String(500 + n);
    return { header: text(`Linja ${line} poikkeusreitillä`, `Bus ${line} on diversion`), text: text(`Linja ${line} ajaa poikkeusreittiä katutöiden takia.`, `Bus ${line} runs along another route because of roadworks. Its stops on the way aren't in use.`), effect, severity: i < 3 ? "WARNING" : "INFO", from: i < 9 ? now - 48 * H : now + (30 + i) * H, to: now + 2000 * H, ...(i < 23 && { lines: i < 16 ? [line, `${line}N`] : [line, `${line}N`, `${line}K`].slice(0, i === 22 ? 1 : 2) }), ...(i >= 18 && { stops: ["V6201"] }), unknown: 80 / 5 - (i < 5 ? 0 : 16) };
  });
  return [...known.map((a) => ({ severity: "INFO" as const, ...a })), ...others];
}
/** It came with every ride, in Swedish although English was asked for */
export const CHRISTMAS = (now: number): Alert => ({
  header: { fi: "Joulunpyhinä liikennöidään poikkeusaikatauluin.", sv: "Under julhelgen kollektivtrafiken har undantagstidtabeller." },
  text: { fi: "Joulunpyhinä 24.–26.12. liikennöidään poikkeusaikatauluin. Katso aikataulut Reittioppaasta.", sv: "Under julhelgen 24–26.12 har kollektivtrafiken undantagstidtabeller. Se tidtabellerna i Reseplaneraren." },
  severity: "INFO",
  effect: "OTHER_EFFECT",
  from: now - 24 * H,
  to: now + 90 * H,
  everything: true,
});
