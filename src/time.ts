/** Time in Helsinki. What people read and assistants give is local time there; everything else is milliseconds. */
import { Tell } from "./tell.js";

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Said for a time that passed this long ago or less, "leave" means now */
const JUST = 10 * MINUTE;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FORMAT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Helsinki", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** The local time as if it were UTC, which makes it easy to count with */
function asUtc(at: number): number {
  const p = Object.fromEntries(FORMAT.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(p["year"]!, p["month"]! - 1, p["day"]!, p["hour"]!, p["minute"]!, p["second"]!);
}
/** 120 minutes in winter, 180 in summer */
const offset = (at: number): number => Math.round((asUtc(at) - Math.floor(at / 1000) * 1000) / MINUTE);

/** Every moment with this local time: one, none (when clocks go forward), or two (when they go back). */
function momentsOf(local: number): number[] {
  return [180, 120].map((minutes) => local - minutes * MINUTE).filter((at) => asUtc(at) === local);
}

/** "2026-12-23" */
export const dateOf = (at: number): string => new Date(asUtc(at)).toISOString().slice(0, 10);

/** "Wed 23 Dec 2026": no order of numbers to mix up */
export function dayOf(at: number): string {
  const d = new Date(asUtc(at));
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "15:04", as HSL shows it, without rounding. In the hour that comes twice in October it says which one. */
export function clock(at: number): string {
  const local = asUtc(at);
  const twice = momentsOf(local).length > 1 ? (offset(at) === 180 ? " summer time" : " winter time") : "";
  return new Date(local).toISOString().slice(11, 16) + twice;
}

/** "15:04", with the day when it isn't the one that has been said */
export const clockOn = (at: number, said: number): string => (dateOf(at) === dateOf(said) ? clock(at) : `${clock(at)} (${dayOf(at)})`);

/** "Wed 23 Dec 2026, 15:04" */
export const dayAndClock = (at: number): string => `${dayOf(at)}, ${clock(at)}`;

/** Minutes between two times as they're shown, so that a sum the person makes is right */
export const minutesBetween = (from: number, to: number): number => Math.floor(to / MINUTE) - Math.floor(from / MINUTE);

/** With the offset, as the route planner takes it */
export function isoOf(at: number): string {
  const hours = offset(at) / 60;
  return `${new Date(asUtc(at)).toISOString().slice(0, 19)}+0${hours}:00`;
}

export interface When {
  at: number;
  /** What was assumed, for the person to hear */
  notes: string[];
}

export const HOW_TO_SAY = 'Local time in Helsinki, 24-hour clock: "now", "in 20 min", "17:30" (the next time it\'s 17:30), "tomorrow 08:15", "friday 08:15" or "2026-12-24 08:15". Without Z or an offset';

const SAID = /^(?:(today|tonight|tomorrow|(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*|\d{4}-\d{2}-\d{2})(?:\s+at\s+|\s*,\s*|\s+|t))?(\d{1,2})[:.](\d{2})(?::\d{2}(?:\.\d+)?)?\s*(z|[+-]\d{2}:?\d{2})?$/i;

/**
 * What an assistant said, as a moment. The server knows the day and the clock,
 * so "tomorrow" and weekdays are worked out here: assistants often don't know today's date.
 */
export function readWhen(text: string, now: number, what: "leave" | "arrive"): When {
  const said = text.trim().toLowerCase();
  if (said === "" || said === "now") return { at: now, notes: [] };
  const wait = /^in\s+(\d{1,3})\s*(min|minutes?|h|hours?)$/.exec(said);
  if (wait) return { at: now + Number(wait[1]) * (wait[2]!.startsWith("h") ? 60 : 1) * MINUTE, notes: [] };

  const [, day, hours, minutes, zone] = SAID.exec(said) ?? [];
  if (!hours || Number(hours) > 23 || Number(minutes) > 59) throw new Tell(`The time "${text.slice(0, 40)}" isn't clear. ${HOW_TO_SAY}. ${nowIs(now)}`);
  const clockMs = (Number(hours) * 60 + Number(minutes)) * MINUTE;
  const today = Math.floor(asUtc(now) / DAY) * DAY;
  const notes: string[] = [];

  /** The moment on a day, and what's odd about it */
  const on = (date: number): { at: number; note?: string } => {
    const [first, second] = momentsOf(date + clockMs);
    // The hour that's skipped in March: what a clock that wasn't set yet would show
    if (first === undefined) {
      const at = date + clockMs - 120 * MINUTE;
      return { at, note: `${hours}:${minutes} doesn't exist on ${dayOf(at)}: clocks go forward. ${clock(at)} was used.` };
    }
    const isSecond = second !== undefined && first < now - (what === "leave" ? JUST : 0);
    return { at: isSecond ? second : first, ...(second !== undefined && { note: `${hours}:${minutes} comes twice on ${dayOf(first)}: clocks go back. The ${isSecond ? "second" : "first"} one was used.` }) };
  };
  const isJustPast = (at: number) => what === "leave" && at < now && at >= now - JUST;
  /** Just after midnight, 23:58 was a few minutes ago, on the day before */
  const lastNight = on(today - DAY);
  const wasNow = (instead: string) => `${hours}:${minutes} was a few minutes ago, so now was taken. For ${instead} ${hours}:${minutes}".`;

  const moved = (at: number) => `${hours}:${minutes} has passed today, so ${dayOf(at)} was taken.`;
  let found: { at: number; note?: string };
  if (day === undefined || day === "tonight") {
    found = on(today);
    if (isJustPast(lastNight.at)) {
      // "Tonight" can be either night then
      if (day) notes.push(`It's past midnight already, so "tonight" was taken as ${dayOf(found.at)}. Ask if the person meant now.`);
      else {
        found = lastNight;
        notes.push(wasNow('the evening that\'s coming, say "today'));
      }
    } else if (found.at < now && !isJustPast(found.at)) {
      found = on(today + DAY);
      // Without a day it's simply the next one. After the evening, 01:10 is still the same night
      if (day && found.at > now + DAY / 2) notes.push(moved(found.at));
    }
  } else if (day === "today") {
    found = on(today);
  } else if (day === "tomorrow") {
    found = on(today + DAY);
    // Someone who's still awake may mean the morning that's coming
    if (asUtc(now) - today < 4 * 60 * MINUTE) notes.push(`It's past midnight already, so "tomorrow" was taken as ${dayOf(found.at)}. Ask if the person meant today.`);
  } else if (/^\d/.test(day)) {
    const date = Date.parse(`${day}T00:00:00Z`);
    if (Number.isNaN(date) || new Date(date).toISOString().slice(0, 10) !== day) throw new Tell(`There's no day ${day}. ${nowIs(now)}`);
    found = on(date);
  } else {
    const wanted = WEEKDAYS.findIndex((d) => day.startsWith(d.toLowerCase()));
    const ahead = (wanted - new Date(today).getUTCDay() + 7) % 7;
    found = on(today + ahead * DAY);
    if (ahead === 6 && isJustPast(lastNight.at)) {
      notes.push(wasNow(`${dayOf(found.at)}, say "${dateOf(found.at)}`));
      found = lastNight;
    } else if (ahead === 0 && found.at < now && !isJustPast(found.at)) {
      found = on(today + 7 * DAY);
      notes.push(moved(found.at));
    }
  }
  if (zone !== undefined) {
    // "…Z" is mostly local time that was marked wrong. Taking either meaning would be a guess
    const given = zone === "z" ? 0 : (zone.startsWith("-") ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
    if (given !== offset(found.at)) throw new Tell(`"${text.slice(0, 40)}" has another time zone than Helsinki. Give the time as clocks in Helsinki show it, without Z or an offset. ${nowIs(now)}`);
  }
  if (isJustPast(found.at)) return { at: now, notes };
  if (found.at < now - JUST) throw new Tell(`${dayAndClock(found.at)} has passed. ${nowIs(now)} Give a time that's still ahead.`);
  if (found.note) notes.push(found.note);
  return { at: found.at, notes };
}

export const nowIs = (now: number): string => `It's now ${dayAndClock(now)} in Helsinki.`;
