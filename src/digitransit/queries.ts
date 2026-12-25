/**
 * What the route planner is asked. test/queries.test.ts checks each one against
 * its published schema. The first one asks only for what HSL's own page asks
 * for too, so it works on the version that HSL runs.
 */
import { z } from "zod";
import type { Query } from "./client.js";

/** What the question is for. Without it the question has failed, and that must not look like none */
const needed = <T extends z.ZodType>(of: T) => z.array(of.nullable()).transform((all) => all.filter((one) => one !== null) as NonNullable<z.output<T>>[]);
const list = <T extends z.ZodType>(of: T) => needed(of).nullish().transform((all) => all ?? []);
const text = z.string().nullish();

const STOP = "gtfsId name code platformCode zoneId parentStation { gtfsId name }";
const Stop = z.object({ gtfsId: z.string(), name: z.string(), code: text, platformCode: text, zoneId: text, parentStation: z.object({ gtfsId: z.string(), name: z.string() }).nullish() });
export type StopInfo = z.infer<typeof Stop>;

/** When a text doesn't exist in the language asked for, it comes in another one without a word about it. With all three asked for, it shows: then two of them are the same */
const ALERT = `id alertSeverityLevel alertEffect effectiveStartDate effectiveEndDate ${["fi", "sv", "en"].map((l) => `${l}Title: alertHeaderText(language: "${l}") ${l}Text: alertDescriptionText(language: "${l}")`).join(" ")}`;
const Alert = z.object({ id: z.string(), alertSeverityLevel: text, alertEffect: text, effectiveStartDate: z.number().nullish(), effectiveEndDate: z.number().nullish(), fiTitle: text, fiText: text, svTitle: text, svText: text, enTitle: text, enText: text });
export type AlertInfo = z.infer<typeof Alert>;

const TIME = "{ scheduledTime estimated { time } }";
const Time = z.object({ scheduledTime: z.string(), estimated: z.object({ time: z.string() }).nullish() });

// Planning a journey

const PARAMETERS = `$from: PlanLabeledLocationInput!, $to: PlanLabeledLocationInput!, $modes: PlanModesInput!, $when: PlanDateTimeInput!,
  $walkSpeed: Speed, $walkReluctance: Reluctance, $walkBoardCost: Cost, $transferCost: Cost, $transferSlack: Duration, $wheelchair: Boolean`;
const search = (page: string, timetable = "") => `planConnection(
    origin: $from, destination: $to, modes: $modes, dateTime: $when, ${page}
    preferences: {
      accessibility: { wheelchair: { enabled: $wheelchair } }
      street: { walk: { speed: $walkSpeed, reluctance: $walkReluctance, boardCost: $walkBoardCost } }
      transit: { transfer: { cost: $transferCost, slack: $transferSlack } ${timetable} }
    }
  )`;

const Leg = z.object({
  mode: text,
  duration: z.number().nullish(),
  distance: z.number().nullish(),
  transitLeg: z.boolean().nullish(),
  interlineWithPreviousLeg: z.boolean().nullish(),
  headsign: text,
  realtimeState: text,
  start: Time,
  end: Time,
  route: z.object({ gtfsId: z.string(), shortName: text, longName: text }).nullish(),
  trip: z.object({ tripHeadsign: text, isReplacement: z.boolean().nullish() }).nullish(),
  from: z.object({ name: text, stop: Stop.nullish() }),
  to: z.object({ name: text, stop: Stop.nullish() }),
  stopCalls: list(z.object({ __typename: z.string() })),
  fareProducts: list(
    z.object({ id: z.string(), product: z.object({ id: z.string(), name: text, price: z.object({ amount: z.number(), currency: z.object({ code: z.string() }) }).nullish() }).nullish() }),
  ),
  alerts: list(Alert),
});
export type LegInfo = z.infer<typeof Leg>;
const Itinerary = z.object({ start: z.string(), end: z.string(), walkDistance: z.number().nullish(), numberOfTransfers: z.number(), legs: list(Leg) });
export type ItineraryInfo = z.infer<typeof Itinerary>;

const Plan = z.object({
  planConnection: z.object({
    routingErrors: z.array(z.object({ code: z.string(), inputField: text })),
    pageInfo: z.object({ startCursor: text, endCursor: text }),
    edges: list(z.object({ node: Itinerary })),
  }),
});

export const PLAN: Query<z.infer<typeof Plan>> = {
  text: `query HslMcpPlan(${PARAMETERS}, $first: Int, $after: String, $last: Int, $before: String) {
  ${search("first: $first, after: $after, last: $last, before: $before")} {
    routingErrors { code inputField }
    pageInfo { startCursor endCursor }
    edges { node {
      start end walkDistance numberOfTransfers
      legs {
        mode duration distance transitLeg interlineWithPreviousLeg headsign realtimeState
        start ${TIME} end ${TIME}
        route { gtfsId shortName longName }
        trip { tripHeadsign isReplacement }
        from { name stop { ${STOP} } }
        to { name stop { ${STOP} } }
        stopCalls { __typename }
        fareProducts { id product { id name ... on DefaultFareProduct { price { amount currency { code } } } } }
        alerts { ${ALERT} }
      }
    } }
  }
}`,
  answer: Plan,
};

const Cancelled = z.object({
  planConnection: z.object({
    edges: list(
      z.object({
        node: z.object({
          legs: list(z.object({ mode: text, realtimeState: text, start: Time, headsign: text, route: z.object({ shortName: text, longName: text }).nullish(), from: z.object({ name: text, stop: Stop.nullish() }) })),
        }),
      }),
    ),
  }),
});
/** The same search as if nothing was cancelled, to be able to say which departure isn't coming. A question of its own: plans must work without it. */
export const CANCELLED: Query<z.infer<typeof Cancelled>> = {
  text: `query HslMcpCancelled(${PARAMETERS}, $first: Int) {
  ${search("first: $first", "timetable: { includeRealTimeCancellations: true }")} {
    edges { node { legs { mode realtimeState headsign start ${TIME} route { shortName longName } from { name stop { ${STOP} } } } } }
  }
}`,
  answer: Cancelled,
};

// Stops and departures

const PlacedStop = Stop.extend({ lat: z.number(), lon: z.number() });
const OneStop = z.object({ stop: PlacedStop.nullish(), station: PlacedStop.nullish() });
/** An id can be a stop's or a station's */
export const STOP_BY_ID: Query<z.infer<typeof OneStop>> = {
  text: `query HslMcpStop($id: String!) { stop(id: $id) { ${STOP} lat lon } station(id: $id) { ${STOP} lat lon } }`,
  answer: OneStop,
};

const Near = z.object({ stopsByRadius: z.object({ edges: list(z.object({ node: z.object({ distance: z.number().nullish(), stop: Stop.nullish() }).nullish() })) }).nullish() });
export const STOPS_NEAR: Query<z.infer<typeof Near>> = {
  text: `query HslMcpStopsNear($lat: Float!, $lon: Float!, $radius: Int!, $first: Int) {
  stopsByRadius(lat: $lat, lon: $lon, radius: $radius, first: $first) { edges { node { distance stop { ${STOP} } } } }
}`,
  answer: Near,
};

const DEPARTURE = "serviceDay scheduledDeparture realtimeDeparture realtime realtimeState headsign trip { tripHeadsign isReplacement route { shortName longName mode } }";
const Departure = z.object({
  serviceDay: z.number(),
  scheduledDeparture: z.number(),
  realtimeDeparture: z.number().nullish(),
  realtime: z.boolean().nullish(),
  realtimeState: text,
  headsign: text,
  trip: z.object({ tripHeadsign: text, isReplacement: z.boolean().nullish(), route: z.object({ shortName: text, longName: text, mode: text }) }).nullish(),
});
export type DepartureInfo = z.infer<typeof Departure>;
const WHICH = "startTime: $from, numberOfDepartures: $count, timeRange: 86400, omitNonPickups: true, omitCanceled: false";

const Departures = z.object({ stops: needed(Stop.extend({ alerts: list(Alert), stoptimesWithoutPatterns: list(Departure) })) });
export const DEPARTURES: Query<z.infer<typeof Departures>> = {
  text: `query HslMcpDepartures($ids: [String], $from: Long, $count: Int) {
  stops(ids: $ids) { ${STOP} alerts { ${ALERT} } stoptimesWithoutPatterns(${WHICH}) { ${DEPARTURE} } }
}`,
  answer: Departures,
};

const ByPattern = z.object({ stops: needed(Stop.extend({ alerts: list(Alert), stoptimesForPatterns: list(z.object({ stoptimes: list(Departure) })) })) });
/** The next ones of every line: one that seldom comes would be missing from the list of the next ones of all */
export const DEPARTURES_BY_LINE: Query<z.infer<typeof ByPattern>> = {
  text: `query HslMcpDeparturesByLine($ids: [String], $from: Long, $count: Int) {
  stops(ids: $ids) { ${STOP} alerts { ${ALERT} } stoptimesForPatterns(${WHICH}) { stoptimes { ${DEPARTURE} } } }
}`,
  answer: ByPattern,
};

// Disruptions

const Lines = list(z.object({ shortName: text, mode: text }));
const Named = Alert.extend({ entities: list(z.object({ __typename: z.string(), shortName: text, mode: text, name: text, code: text, routes: Lines, stops: list(z.object({ routes: Lines })), route: z.object({ shortName: text, mode: text }).nullish(), stop: z.object({ gtfsId: z.string(), name: z.string(), code: text }).nullish() })) });
export type NamedAlert = z.infer<typeof Named>;
const Alerts = z.object({ alerts: needed(Named) });
/** A whole station has no lines of its own: its platforms have them */
export const ALERTS: Query<z.infer<typeof Alerts>> = {
  text: `query HslMcpAlerts { alerts(feeds: ["HSL"]) { ${ALERT} entities { __typename ... on Route { shortName mode } ... on Stop { name code routes { shortName mode } stops { routes { shortName mode } } } ... on StopOnRoute { route { shortName mode } stop { gtfsId name code } } } } }`,
  answer: Alerts,
};

const Range = z.object({ serviceTimeRange: z.object({ start: z.number().nullish(), end: z.number().nullish() }).nullish() });
/** The smallest question, to see whether a key works */
export const HELLO: Query<z.infer<typeof Range>> = { text: "query HslMcpHello { serviceTimeRange { start end } }", answer: Range };
