/** A journey: what was asked, HSL's suggestions for it, and few words that say them. */
import { type Digitransit, type Language, Refused } from "./digitransit/client.js";
import { cancelled, type Found, plan, type Trip } from "./digitransit/planner.js";
import type { ItineraryInfo, LegInfo } from "./digitransit/queries.js";
import { journeyPlannerLink } from "./link.js";
import { inWords, type Places } from "./places.js";
import { ELSEWHERE, metres, REGION } from "./region.js";
import { Tell } from "./tell.js";
import { clock, clockOn, dayAndClock, dayOf, minutesBetween, readWhen } from "./time.js";
import { alertEnd, alertText, bySeverity, choicesText, credit, distance, header, isDuring, lineOf, liveness, once, stopName } from "./words.js";

export interface Wish {
  from: string;
  to: string;
  leave_at?: string | undefined;
  arrive_by?: string | undefined;
  prefer?: Trip["prefer"];
  step_free?: boolean | undefined;
  options: number;
  language: Language;
}

const MINUTE = 60_000;
/** How far ahead vehicles are followed and cancellations are known, about */
const LIVE = 180 * MINUTE;

const at = (time: { scheduledTime: string }) => Date.parse(time.scheduledTime);
const estimated = (time: LegInfo["start"]): number | undefined => (time.estimated ? Date.parse(time.estimated.time) : undefined);
const when = (time: LegInfo["start"]): number => estimated(time) ?? at(time);

export async function journey(client: Digitransit, places: Places, wish: Wish, now: number): Promise<string> {
  const { language } = wish;
  // Some assistants fill in what they don't use with nothing
  const [leaveAt, arriveBy] = [wish.leave_at?.trim() || undefined, wish.arrive_by?.trim() || undefined];
  if (leaveAt && arriveBy) throw new Tell("Give either leave_at or arrive_by, not both.");
  // Before anything is asked: a time that isn't clear costs no request
  const time = readWhen(arriveBy ?? leaveAt ?? "now", now, arriveBy ? "arrive" : "leave");
  const [from, to] = [await places.find(wish.from, language), await places.find(wish.to, language)];
  if (!("place" in from) || !("place" in to)) {
    const unclear = ([["from", from], ["to", to]] as const).flatMap(([role, found]) => ("place" in found ? [] : [choicesText(found, role)]));
    return [header(now), "Nothing was planned yet.", ...unclear].join("\n");
  }
  if (from.place.stop ? from.place.stop === to.place.stop : metres(from.place, to.place) < 20) throw new Tell(`Both places were understood as ${inWords(to.place)}. Nothing was planned.`);

  const trip: Trip = { from: from.place, to: to.place, at: time.at, arrive: arriveBy !== undefined, prefer: wish.prefer, stepFree: wish.step_free };
  const found = await plan(client, trip, wish.options, language);
  // The planner has no clock: for "arrive by" it also gives those that have left
  const isAhead = (way: ItineraryInfo) => !trip.arrive || minutesBetween(Date.parse(way.start), now) <= 0;
  const rides = found.rides.filter(isAhead).slice(0, wish.options);
  const walk = found.walk && isAhead(found.walk) ? found.walk : undefined;
  if (!rides.length && !walk) {
    const starts = [...found.rides, found.walk].flatMap((way) => (way ? [Date.parse(way.start)] : []));
    const why = starts.length ? tooLateText(trip, Math.max(...starts), now) : noneText(trip, found, inWords(from.place), inWords(to.place));
    throw new Tell(`${header(now)}\n${why}`);
  }

  const isSoon = trip.at < now + LIVE;
  // With no live time anywhere it's said once, not at every ride
  const isLive = rides.some((r) => r.legs.some((l) => l.transitLeg && l.start.estimated));
  const wishes = [wish.prefer === "fewer_changes" && "fewer changes", wish.prefer === "less_walking" && "less walking", wish.step_free && "step-free"].filter(Boolean).join(", ");
  const gone = isSoon && rides.length ? await cancelledText(client, trip, rides, language) : [];
  const notices = noticesText(rides, language, now);
  return [
    header(now),
    `From: ${inWords(from.place)}`,
    `To: ${inWords(to.place)}`,
    `Asked for: ${trip.arrive ? `arrive by ${dayAndClock(trip.at)}` : trip.at === now ? "leave now" : `leave at ${dayAndClock(trip.at)}`}${wishes ? `, ${wishes}` : ""}`,
    ...[...from.notes, ...to.notes, ...time.notes].map((n) => `Note: ${n}`),
    ...(rides.length && !isLive ? ["Note: all times are from the timetable, there's no live data for them yet."] : []),
    ...rides.map((r, i) => `\nOption ${i + 1}: ${optionText(r, isLive)}`),
    ...(walk ? [`\n${walkText(walk, rides.length > 0, found)}`] : []),
    "",
    ...gone,
    ...notices,
    ...(wish.step_free ? ["Step-free as far as HSL's data knows. A lift that's out of order may be missing from it."] : []),
    "Tell the person the lines, stops and times exactly as they are here.",
    `The same search in HSL's Journey Planner, to check${wishes ? " (without the wishes: they're set on that page)" : ""}: ${journeyPlannerLink(trip, language)}`,
    credit(now),
  ].join("\n");
}

function optionText(ride: ItineraryInfo, isLive: boolean): string {
  const { legs } = ride;
  // The whole journey's times are the live ones already
  const [start, end] = [Date.parse(ride.start), Date.parse(ride.end)];
  const first = legs.find((l) => l.transitLeg)!;
  const changes = ride.numberOfTransfers;
  const ticket = ticketText(legs);
  // When to go and when the first one leaves are two things, and HSL's page says both too
  const walks = legs[0] !== first && start < when(first.start);
  const leaves = `${lineOf(first.mode, first.route, first.trip?.isReplacement)} leaves ${first.from.stop?.name ?? first.from.name} at ${clockOn(when(first.start), start)}`;
  const lines = [`${dayOf(start)}. ${walks ? `Start walking at ${clock(start)}, ${leaves}` : `${leaves[0]!.toUpperCase()}${leaves.slice(1)}`}, arrive at ${clockOn(end, start)}. ${minutesBetween(start, end)} min, ${changes === 0 ? "no changes" : changes === 1 ? "1 change" : `${changes} changes`}, ${(ride.walkDistance ?? 0) < 1 ? "no walking" : `${distance(ride.walkDistance!)} on foot`}.${ticket ? ` ${ticket}` : ""}`];
  let now = start;
  for (const [i, leg] of legs.entries()) {
    const next = legs[i + 1];
    if (!leg.transitLeg) {
      // Walks have no live times of their own: one begins when the ride before it ends
      const until = next ? now + Date.parse(leg.end.scheduledTime) - Date.parse(leg.start.scheduledTime) : end;
      const where = next ? `to ${next.from.stop?.name ?? next.from.name}` : "to the destination";
      // Walks of no length, on one platform, say nothing
      if ((leg.distance ?? 0) >= 1 || !next) lines.push(`- ${clockOn(now, start)} walk ${distance(leg.distance ?? 0)} (${Math.max(1, minutesBetween(now, until))} min) ${where}${next ? "" : `, arrive at ${clockOn(until, start)}`}`);
      now = until;
      continue;
    }
    const [from, to] = [when(leg.start), when(leg.end)];
    const line = `${lineOf(leg.mode, leg.route, leg.trip?.isReplacement)} towards ${leg.headsign ?? leg.trip?.tripHeadsign ?? "an unknown destination"}`;
    const stops = leg.stopCalls.length > 1 ? `, ${leg.stopCalls.length === 2 ? "the next stop" : `${leg.stopCalls.length - 1} stops`}` : "";
    const off = `Get off at ${leg.to.stop?.name ?? leg.to.name} at ${clockOn(to, start)}${stops}.`;
    if (leg.interlineWithPreviousLeg) lines.push(`- stay on the same vehicle, which goes on as ${line}. ${off}`);
    else lines.push(`- ${clockOn(from, start)} ${line} from ${leg.from.stop ? stopName(leg.from.stop) : leg.from.name}${isLive ? ` [${liveness(at(leg.start), estimated(leg.start))}]` : ""}. ${off}`);
    now = to;
  }
  return lines.join("\n");
}

/** One ticket for the whole journey, or that it isn't known: a sum could be wrong */
function ticketText(legs: LegInfo[]): string {
  const rides = legs.filter((l) => l.transitLeg);
  if (!rides.length) return "";
  const [first, ...others] = rides;
  // A ticket that's good for several rides has the same id on each of them
  const whole = first!.fareProducts.filter((f) => f.product && others.every((l) => l.fareProducts.some((g) => g.id === f.id)));
  const [ticket] = whole.toSorted((a, b) => (a.product!.price?.amount ?? 0) - (b.product!.price?.amount ?? 0) || a.product!.id.length - b.product!.id.length);
  if (!ticket) return rides.some((l) => l.fareProducts.length) ? "Which tickets it needs isn't known: HSL's Journey Planner or app says." : "";
  const zones = /^HSL:([A-E]{1,5})$/.exec(ticket.product!.id)?.[1] ?? ticket.product!.name ?? "";
  const { amount, currency } = ticket.product!.price ?? {};
  // The service calls it "regular": a full-price single ticket
  return zones ? `Ticket ${zones}${amount ? `, ${amount.toFixed(2)} ${currency?.code === "EUR" ? "€" : currency?.code} for an adult` : ""}.` : "";
}

/** A departure that would have been suggested, but isn't coming: the person may know it from the timetable */
async function cancelledText(client: Digitransit, trip: Trip, rides: ItineraryInfo[], language: Language): Promise<string[]> {
  try {
    const last = Math.max(...rides.map((r) => Date.parse(r.end)));
    const legs = (await cancelled(client, trip, language)).filter((l) => at(l.start) <= last);
    const texts = new Set(legs.map((l) => `${lineOf(l.mode, l.route)} at ${clock(at(l.start))} from ${l.from.stop ? stopName(l.from.stop) : l.from.name}`));
    return texts.size ? [`Cancelled, so not among the options: ${[...texts].slice(0, 4).join("; ")}.`] : [];
  } catch (err) {
    // The journeys themselves are fine without it
    if (err instanceof Refused || err instanceof Tell) return ["Whether HSL has cancelled other departures couldn't be checked."];
    throw err;
  }
}

const MOST_NOTICES = 3;
/** Each text once. Some come with every ride, like the one about Christmas timetables */
function noticesText(rides: ItineraryInfo[], language: Language, now: number): string[] {
  const about = rides.flatMap((r, i) => r.legs.flatMap((l) => l.alerts.filter((a) => isDuring(a, Date.parse(r.start), Date.parse(r.end))).map((a) => ({ ...a, option: i + 1 }))));
  const groups = once(about).toSorted(([a], [b]) => bySeverity(a!, b!));
  const lines = groups.slice(0, MOST_NOTICES).map((g) => {
    const options = [...new Set(g.map((a) => a.option))];
    const end = alertEnd(g[0]!, now);
    const which = options.length === rides.length && rides.length > 1 ? "all options" : `option ${options.join(", ")}`;
    return `${g[0]!.alertSeverityLevel === "INFO" ? "HSL's notice" : "Disruption"} for ${which}: ${alertText(g[0]!, 260, language)}${end ? ` (${end})` : ""}`;
  });
  return groups.length > MOST_NOTICES ? [...lines, `${groups.length - MOST_NOTICES} more: hsl_disruptions tells them.`] : lines;
}

function walkText(walk: ItineraryInfo, isBesideRides: boolean, { rides, errors }: Found): string {
  const is = `${distance(walk.walkDistance ?? 0)}, ${minutesBetween(Date.parse(walk.start), Date.parse(walk.end))} min.`;
  if (isBesideRides) return `Or on foot all the way: ${is}`;
  // The planner gives the walk whatever the reason is that it has no ride
  if (errors.some((e) => e.code === "WALKING_BETTER_THAN_TRANSIT")) return `On foot all the way, which is better than any ride: ${is}`;
  return `On foot all the way: ${is} ${rides.length ? "The rides that arrive in time have left." : "No ride was found for this time."}`;
}

const tooLateText = ({ at }: Trip, last: number, now: number): string =>
  `It's too late to be there by ${clockOn(at, now)}: the last journey that arrives in time began at ${clockOn(last, now)}. Ask again without arrive_by for the quickest one now.`;

function noneText({ at, arrive }: Trip, { errors }: Found, from: string, to: string): string {
  const codes = errors.map((e) => e.code);
  const which = (field: string) => (errors.find((e) => e.code === field)?.inputField === "TO" ? to : from);
  const none = `No journey was found from ${from} to ${to}`;
  if (codes.includes("OUTSIDE_BOUNDS")) return `${which("OUTSIDE_BOUNDS")} is outside the area of HSL's route planner, which is ${REGION}. ${ELSEWHERE}`;
  if (codes.includes("OUTSIDE_SERVICE_PERIOD")) return `HSL's timetables don't reach ${dayOf(at)}. Nothing was planned.`;
  if (codes.includes("LOCATION_NOT_FOUND")) return `The route planner found no street or path at ${which("LOCATION_NOT_FOUND")}. Try an address nearby.`;
  if (codes.includes("NO_STOPS_IN_RANGE")) return `${none}: there's no stop within walking distance of ${which("NO_STOPS_IN_RANGE")}.`;
  return `${none} that would ${arrive ? "arrive by" : "leave soon after"} ${dayAndClock(at)}. Another time may work. Don't make one up.`;
}
