/**
 * How HSL's Journey Planner asks for a journey. These values are its own
 * (its public settings, read in December 2026): with others, the same trip
 * gets other suggestions than the person sees on HSL's page.
 */
import { isoOf } from "../time.js";
import type { Digitransit, Language } from "./client.js";
import { CANCELLED, type ItineraryInfo, PLAN } from "./queries.js";

export interface Point {
  label: string;
  lat: number;
  lon: number;
  /** "HSL:1234567" when it's a stop or a station */
  stop?: string;
}
export interface Trip {
  from: Point;
  to: Point;
  at: number;
  arrive: boolean;
  prefer?: "fewer_changes" | "less_walking" | undefined;
  stepFree?: boolean | undefined;
}

const USUAL = { walkSpeed: 1.28, walkReluctance: 1.8, walkBoardCost: 120, transferCost: 180, transferSlack: "PT90S" };
const PREFER = { fewer_changes: { transferCost: 1600 }, less_walking: { walkReluctance: 5 } };
const WALK = ["WALK"];
const MODES = { direct: WALK, directOnly: false, transitOnly: false, transit: { access: WALK, transfer: WALK, egress: WALK, transit: ["BUS", "FERRY", "RAIL", "SUBWAY", "TRAM"].map((mode) => ({ mode })) } };
/** HSL's page asks for this many at a time. The search window depends on it, so it stays the same however many are shown */
const PAGE = 5;
/** HSL's page shows only journeys with these operators' trips */
const FEEDS = /^(HSL|HSLlautta|Sipoo):/;

const location = ({ label, lat, lon, stop }: Point) => ({ label, location: stop ? { stopLocation: { stopLocationId: stop } } : { coordinate: { latitude: lat, longitude: lon } } });

export const variablesOf = ({ from, to, at, arrive, prefer, stepFree }: Trip) => ({
  from: location(from),
  to: location(to),
  when: { [arrive ? "latestArrival" : "earliestDeparture"]: isoOf(at) },
  modes: MODES,
  ...USUAL,
  ...(prefer && PREFER[prefer]),
  wheelchair: stepFree ?? false,
});

export interface Found {
  /** In the order of HSL's page */
  rides: ItineraryInfo[];
  /** All the way on foot. HSL's page doesn't list that among the rides either */
  walk: ItineraryInfo | undefined;
  errors: { code: string; inputField?: string | null | undefined }[];
}

/**
 * As HSL's page puts them: the earliest arrival first, or for "arrive by" the
 * latest one. The planner's own order isn't that. Of two that arrive together,
 * the planner's first stays first, which for "arrive by" is the one that leaves later.
 */
export const inOrder = (rides: ItineraryInfo[], arrive: boolean): ItineraryInfo[] => rides.toSorted((a, b) => (Date.parse(a.end) - Date.parse(b.end)) * (arrive ? -1 : 1));

/** Without those that another one beats: it leaves no earlier, arrives no later, and has no more changes or walking */
export const worthwhile = (rides: ItineraryInfo[]): ItineraryInfo[] => {
  const costs = (r: ItineraryInfo) => [-Date.parse(r.start), Date.parse(r.end), r.numberOfTransfers, Math.round(r.walkDistance ?? 0)];
  const beats = (a: ItineraryInfo, b: ItineraryInfo) => {
    const [x, y] = [costs(a), costs(b)];
    return x.every((n, i) => n <= y[i]!) && x.some((n, i) => n < y[i]!);
  };
  return rides.filter((r) => !rides.some((other) => beats(other, r)));
};

/** When the first answer has fewer than wanted, it looks further, as HSL's page does. */
export async function plan(client: Digitransit, trip: Trip, wanted: number, language: Language): Promise<Found> {
  const variables = variablesOf(trip);
  const found: Found = { rides: [], walk: undefined, errors: [] };
  let page: Record<string, unknown> = { first: PAGE };
  for (let round = 0; ; round++) {
    const { planConnection: answer } = await client.graph(PLAN, { ...variables, ...page }, language);
    for (const { node } of answer.edges) {
      if (!node.legs.some((l) => l.transitLeg)) found.walk ??= node;
      else if (node.legs.every((l) => !l.route || FEEDS.test(l.route.gtfsId))) found.rides.push(node);
    }
    if (round === 0) found.errors = answer.routingErrors;
    const cursor = trip.arrive ? answer.pageInfo.startCursor : answer.pageInfo.endCursor;
    // Any other reason stays the same later in the day
    const isOver = answer.routingErrors.some((e) => e.code !== "NO_TRANSIT_CONNECTION_IN_SEARCH_WINDOW");
    if (found.rides.length >= wanted || round === 2 || !cursor || isOver) return { ...found, rides: inOrder(worthwhile(found.rides), trip.arrive) };
    const more = PAGE - found.rides.length;
    page = trip.arrive ? { before: cursor, last: more } : { after: cursor, first: more };
  }
}

/** Departures that HSL has cancelled and that would have been among the first suggestions */
export async function cancelled(client: Digitransit, trip: Trip, language: Language) {
  const { planConnection } = await client.graph(CANCELLED, { ...variablesOf(trip), first: PAGE }, language);
  return planConnection.edges.flatMap((e) => e.node.legs).filter((l) => l.realtimeState === "CANCELED");
}
