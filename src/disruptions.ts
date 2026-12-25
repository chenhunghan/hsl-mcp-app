/** What HSL says is wrong now, in the whole region or for one line. */
import type { Digitransit, Language } from "./digitransit/client.js";
import { ALERTS, type NamedAlert } from "./digitransit/queries.js";
import { clock } from "./time.js";
import { alertText, alertTime, bySeverity, credit, FOR_ALL, header, isForAll, isLine, lineOf, lineWanted, linesInWords, listed, once, stopName } from "./words.js";

export interface DisruptionWish {
  line?: string | undefined;
  limit: number;
  language: Language;
}

/** Disruptions that begin later today or tomorrow are worth knowing too */
const AHEAD = 24 * 3_600_000;

/** The lines that a stop, a station or a line's one stop concerns */
const linesOf = (e: NamedAlert["entities"][number]) => [...e.routes, ...e.stops.flatMap((s) => s.routes), ...(e.route ? [e.route] : [])];

const MOST_TIMES = 3;
/** One text can come for several times, such as two nights: "until …; from … until …" */
function timesOf(group: NamedAlert[], now: number): string {
  const times = [...new Set(group.toSorted((a, b) => (a.effectiveStartDate ?? 0) - (b.effectiveStartDate ?? 0)).map((a) => alertTime(a, now)))];
  // One that goes on without an end holds the others
  if (times.includes("")) return "";
  return [...times.slice(0, MOST_TIMES), ...(times.length > MOST_TIMES ? [`${times.length - MOST_TIMES} more times`] : [])].join("; ");
}

export async function disruptions(client: Digitransit, { line, limit, language }: DisruptionWish, now: number): Promise<string> {
  const { alerts } = await client.graph(ALERTS, {}, language);
  const wanted = line === undefined ? undefined : lineWanted(line);
  const isNamed = (a: NamedAlert) => !wanted || a.entities.some((e) => isLine(wanted, e));
  // A closed stop or station concerns its lines, and HSL may name only the stop
  const isOwn = (a: NamedAlert) => isNamed(a) || a.entities.some((e) => linesOf(e).some((r) => isLine(wanted!, r)));
  const inTime = alerts.filter((a) => (a.effectiveEndDate ?? Infinity) * 1000 >= now && (a.effectiveStartDate ?? 0) * 1000 <= now + AHEAD);
  const current = inTime.filter((a) => isOwn(a) || isForAll(a));
  const unsure = once(inTime.filter((a) => !current.includes(a) && a.entities.some((e) => e.__typename === "Stop" && !linesOf(e).length))).length;
  // Christmas timetables for all are no trouble with this line, and a strike of all is
  const isTrouble = (g: NamedAlert[]) => g.some((a) => isOwn(a) || a.alertSeverityLevel !== "INFO");
  const groups = once(current).toSorted((g, h) => Number(isTrouble(h)) - Number(isTrouble(g)) || bySeverity(g[0]!, h[0]!) || Number(h.some(isNamed)) - Number(g.some(isNamed)) || (g[0]!.effectiveStartDate ?? 0) - (h[0]!.effectiveStartDate ?? 0));
  const unsureText = `${unsure === 1 ? "1 notice is about a stop" : `${unsure} notices are about stops`} whose lines aren't known. Ask without a line to see ${unsure === 1 ? "it" : "them"}.`;
  const isTold = groups.some(isTrouble);
  const texts = groups.slice(0, limit).map((g) => {
    const a = g[0]!;
    const time = timesOf(g, now);
    const text = `${alertText(a, 260, language)}${time ? ` (${time})` : ""}`;
    if (!isTrouble(g)) return `HSL's notice for ${FOR_ALL}: ${text}`;
    const about = [...new Set(g.flatMap((x) => x.entities).flatMap((e) => (e.__typename === "Agency" ? [FOR_ALL] : e.shortName ? [lineOf(e.mode, e)] : e.route && e.stop ? [`${lineOf(e.route.mode, e.route)} at ${stopName(e.stop)}`] : e.name ? [`stop ${e.name}${e.code ? ` ${e.code}` : ""}`] : [])))];
    return `- ${a.alertSeverityLevel === "SEVERE" ? "SEVERE: " : ""}${about.length ? `${listed(about)}: ` : ""}${text}`;
  });
  const which = wanted ? ` for ${linesInWords(wanted, line!)}` : "";
  // A word that no sign shows: what's found or not found then says nothing about it
  const isName = !wanted || "mode" in wanted || wanted.names.some((n) => /^\p{L}$|\d/u.test(n)) || current.some(isOwn);
  return [
    header(now),
    !isName
      ? `"${line}" isn't the name of a line, so whether something is wrong with it isn't known. Ask with the number or letter that's on the vehicle, or without a line.`
      : isTold
        ? `Disruptions${which || " in HSL's region"} now and in the next 24 hours, the worst first:`
        : unsure
          ? `Whether something is wrong with ${linesInWords(wanted!, line!)} isn't known: ${unsureText}`
          : `HSL tells of no disruptions${which} now or in the next 24 hours.`,
    ...texts,
    ...(groups.length > limit ? [`${groups.length - limit} more. Ask for one line, or with a higher limit.`] : []),
    ...(unsure && isName && isTold ? [unsureText] : []),
    `Single cancelled departures aren't always listed here: hsl_departures shows them for a stop. Checked at ${clock(now)}.`,
    credit(now),
  ].join("\n");
}
