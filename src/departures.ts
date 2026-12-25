/** What leaves from a stop, or from the stops near a place. */
import type { Digitransit, Language } from "./digitransit/client.js";
import { type AlertInfo, ALERTS, DEPARTURES, DEPARTURES_BY_LINE, type DepartureInfo, type NamedAlert, type StopInfo, STOPS_NEAR } from "./digitransit/queries.js";
import { fold, inWords, type Place, type Places } from "./places.js";
import { Tell } from "./tell.js";
import { clockOn, dayAndClock, dayOf, readWhen } from "./time.js";
import { alertText, alertTime, bySeverity, choicesText, credit, distance, FOR_ALL, header, isDuring, isForAll, isLine, lineNamed, lineOf, linesInWords, lineWanted, listed, liveness, once, stopName, textOf } from "./words.js";

export interface DepartureWish {
  stop: string;
  line?: string | undefined;
  at?: string | undefined;
  count: number;
  language: Language;
}

/** Walking distance from the place to the stops that count as near */
const NEAR = 500;
const MOST_STOPS = 40;

type Near = StopInfo & { distance: number };

export async function departures(client: Digitransit, places: Places, wish: DepartureWish, now: number): Promise<string> {
  const { language } = wish;
  const time = readWhen(wish.at ?? "now", now, "leave");
  const found = await places.find(wish.stop, language, true);
  if (!("place" in found)) return [header(now), choicesText(found, "stop")].join("\n");
  const { place } = found;

  const near = place.exact && place.kind === "stop" ? [] : await stopsNear(client, place, language);
  const own = sameName(near, place);
  const isStop = place.kind === "stop" || place.kind === "station" || own.length > 0;
  let ids = place.exact && place.kind === "stop" ? [place.stop!] : (own.length ? own : near).map((s) => s.gtfsId);
  if (!ids.length && place.stop && place.kind === "stop") ids = [place.stop];
  if (!ids.length) throw new Tell(`There's no stop within ${NEAR} m of ${inWords(place)}. hsl_plan_journey finds the way from there.`);

  const wanted = wish.line === undefined ? undefined : lineWanted(wish.line);
  const ask = async (ids: string[]) => {
    // For one line that's how many of each of its variants. With fewer, one that seldom leaves would stand right after a hole
    const which = { ids, from: Math.floor(time.at / 1000), count: wish.count };
    const boards =
      wanted === undefined
        ? (await client.graph(DEPARTURES, which, language)).stops.map((s) => ({ stop: s, alerts: s.alerts, all: s.stoptimesWithoutPatterns }))
        : (await client.graph(DEPARTURES_BY_LINE, which, language)).stops.map((s) => ({ stop: s, alerts: s.alerts, all: s.stoptimesForPatterns.flatMap((p) => p.stoptimes) }));
    return { boards, leaving: boards.flatMap(({ stop, all }) => all.map((d) => leavingOf(stop, d))).filter((d) => d && (wanted === undefined || isLine(wanted, d.route))) as Leaving[] };
  };
  let { boards, leaving } = await ask(ids);
  let around = !isStop;
  // The line may leave from another stop next to it
  const others = near.filter((s) => !ids.includes(s.gtfsId)).map((s) => s.gtfsId);
  if (wanted !== undefined && !leaving.length && others.length) {
    const wider = await ask(others);
    if (wider.leaving.length) [boards, leaving, around] = [wider.boards, wider.leaving, true];
  }

  const shown = leaving.toSorted((a, b) => a.at - b.at).slice(0, wish.count);
  const until = Math.max(time.at + 2 * 3_600_000, ...shown.map((d) => d.at));
  const atStop = once(boards.flatMap((b) => b.alerts).filter((a) => isDuring(a, time.at, until)))
    .map(([a]) => a!)
    .toSorted(bySeverity)
    .slice(0, 3);
  const metresTo = new Map(near.map((s) => [s.gtfsId, s.distance]));
  const where = around ? `Stops within ${NEAR} m of ${inWords(place)}` : place.kind !== "stop" ? `Station: ${place.label}` : place.exact && boards[0] ? `Stop: ${stopName(boards[0].stop)}` : `All stops called ${place.label}`;
  // A line that skips the stop asked about may not be among what's shown
  const asked = new Set([...ids, ...boards.map((b) => b.stop.gtfsId)]);
  const isListed = (e: NamedAlert["entities"][number]) =>
    e.route && e.stop ? asked.has(e.stop.gtfsId) && (!wanted || isLine(wanted, e.route)) : wanted ? isLine(wanted, e) : !!e.shortName && shown.some(({ route }) => route.shortName === e.shortName && route.mode === e.mode);
  const line = (d: Leaving): string =>
    `${clockOn(d.at, time.at)} ${d.line} towards ${d.headsign} from ${stopName(d.stop)}${around && metresTo.has(d.stop.gtfsId) ? `, ${distance(metresTo.get(d.stop.gtfsId)!)} away` : ""} [${d.isCancelled ? "CANCELLED, doesn't come" : liveness(d.scheduled, d.estimated)}]`;
  return [
    header(now),
    where,
    ...[...found.notes, ...time.notes].map((n) => `Note: ${n}`),
    `Departures${wanted ? ` of ${linesInWords(wanted, wish.line!)}` : ""} from ${time.at === now ? "now" : dayAndClock(time.at)}${time.at === now ? "" : ` (${dayOf(time.at)} unless another day is given)`}:`,
    ...(shown.length ? shown.map(line) : [`None in the next 24 hours${wanted ? ". Does this line stop here? Check the line with the person" : ""}. Don't make any up.`]),
    ...atStop.map((a) => notice(a, "Disruption at the stop", language, now)),
    ...(await lineNotices(client, isListed, atStop, language, time.at, until, now)),
    "This says when something leaves, not where the person should change. To get somewhere, use hsl_plan_journey.",
    credit(now),
  ].join("\n");
}

async function stopsNear(client: Digitransit, { lat, lon }: Place, language: Language): Promise<Near[]> {
  const { stopsByRadius } = await client.graph(STOPS_NEAR, { lat, lon, radius: NEAR, first: MOST_STOPS }, language);
  return (stopsByRadius?.edges ?? []).flatMap(({ node }) => (node?.stop ? [{ ...node.stop, distance: node.distance ?? 0 }] : []));
}

/** One name has a stop for each direction, and a station has its platforms: all of them are meant */
function sameName(near: Near[], place: Place): Near[] {
  if (place.kind !== "stop" && place.kind !== "station") return [];
  const name = fold(place.label.split(",")[0]!);
  return near.filter((s) => s.gtfsId === place.stop || s.parentStation?.gtfsId === place.stop || (!place.exact && (fold(s.name) === name || fold(s.parentStation?.name ?? "") === name)));
}

interface Leaving {
  stop: StopInfo;
  route: NonNullable<DepartureInfo["trip"]>["route"];
  line: string;
  headsign: string;
  at: number;
  scheduled: number;
  estimated: number | undefined;
  isCancelled: boolean;
}
function leavingOf(stop: StopInfo, d: DepartureInfo): Leaving | undefined {
  if (!d.trip) return undefined;
  // Counted from the day a trip belongs to: 25:10 is ten past one the next night
  const scheduled = (d.serviceDay + d.scheduledDeparture) * 1000;
  const estimated = d.realtime ? (d.serviceDay + (d.realtimeDeparture ?? d.scheduledDeparture)) * 1000 : undefined;
  const isCancelled = d.realtimeState === "CANCELED";
  const { route } = d.trip;
  return { stop, route, line: lineOf(route.mode, route, d.trip.isReplacement), headsign: d.headsign ?? d.trip.tripHeadsign ?? "an unknown destination", scheduled, estimated, at: isCancelled ? scheduled : (estimated ?? scheduled), isCancelled };
}

/** "Disruption at the stop: The stop has moved. (until Thu 24 Dec 2026, 04:00)" */
const notice = (a: AlertInfo, about: string, language: Language, now: number): string => `${about}: ${alertText(a, 260, language)}${alertTime(a, now) ? ` (${alertTime(a, now)})` : ""}`;

const MOST_NOTICES = 2;
/** A stop's own notices tell nothing of a strike or a line that stands still. What only informs about a line, and not about it at this stop, is left to hsl_disruptions: most of it is about timetables */
async function lineNotices(client: Digitransit, isListed: (entity: NamedAlert["entities"][number]) => boolean, said: AlertInfo[], language: Language, from: number, until: number, now: number): Promise<string[]> {
  try {
    const { alerts } = await client.graph(ALERTS, {}, language);
    const about = alerts.filter((a) => isDuring(a, from, until) && !said.some((s) => textOf(s) === textOf(a)) && (isForAll(a) || a.entities.some((e) => (a.alertSeverityLevel !== "INFO" || e.stop) && isListed(e))));
    const groups = once(about).toSorted((g, h) => bySeverity(g[0]!, h[0]!) || Number(h.some(isForAll)) - Number(g.some(isForAll)));
    const lines = groups.slice(0, MOST_NOTICES).map((g) => {
      const which = g.some(isForAll) ? FOR_ALL : listed([...new Set(g.flatMap((a) => a.entities.filter(isListed)).map(lineNamed))]);
      return notice(g[0]!, `${g[0]!.alertSeverityLevel === "INFO" ? "HSL's notice" : "Disruption"} for ${which}`, language, now);
    });
    return groups.length > MOST_NOTICES ? [...lines, `${groups.length - MOST_NOTICES} more: hsl_disruptions tells them.`] : lines;
  } catch (err) {
    // The departures themselves are fine without it
    if (err instanceof Tell) return ["Whether HSL tells of disruptions couldn't be checked."];
    throw err;
  }
}
