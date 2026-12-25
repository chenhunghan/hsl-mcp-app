/** What HSL says is wrong now, in the whole region or for one line. */
import type { Digitransit, Language } from "./digitransit/client.js";
import { ALERTS, type NamedAlert } from "./digitransit/queries.js";
import { clock } from "./time.js";
import { alertText, alertTime, bySeverity, credit, FOR_ALL, header, isForAll, isLine, lineOf, lineWanted, linesInWords, listed, once } from "./words.js";

export interface DisruptionWish {
  line?: string | undefined;
  limit: number;
  language: Language;
}

/** Disruptions that begin later today or tomorrow are worth knowing too */
const AHEAD = 24 * 3_600_000;

export async function disruptions(client: Digitransit, { line, limit, language }: DisruptionWish, now: number): Promise<string> {
  const { alerts } = await client.graph(ALERTS, {}, language);
  const wanted = line === undefined ? undefined : lineWanted(line);
  const isOwn = (a: NamedAlert) => !wanted || a.entities.some((e) => isLine(wanted, e));
  const current = alerts.filter((a) => (a.effectiveEndDate ?? Infinity) * 1000 >= now && (a.effectiveStartDate ?? 0) * 1000 <= now + AHEAD && (isOwn(a) || isForAll(a)));
  // Christmas timetables for all are no trouble with this line, and a strike of all is
  const isTrouble = (g: NamedAlert[]) => g.some((a) => isOwn(a) || a.alertSeverityLevel !== "INFO");
  const groups = once(current).toSorted((g, h) => Number(isTrouble(h)) - Number(isTrouble(g)) || bySeverity(g[0]!, h[0]!) || (g[0]!.effectiveStartDate ?? 0) - (h[0]!.effectiveStartDate ?? 0));
  const texts = groups.slice(0, limit).map((g) => {
    const a = g[0]!;
    const time = alertTime(a, now);
    const text = `${alertText(a, 260, language)}${time ? ` (${time})` : ""}`;
    if (!isTrouble(g)) return `HSL's notice for ${FOR_ALL}: ${text}`;
    const about = [...new Set(g.flatMap((x) => x.entities).flatMap((e) => (e.__typename === "Agency" ? [FOR_ALL] : e.shortName ? [lineOf(e.mode, e)] : e.name ? [`stop ${e.name}${e.code ? ` ${e.code}` : ""}`] : [])))];
    return `- ${a.alertSeverityLevel === "SEVERE" ? "SEVERE: " : ""}${about.length ? `${listed(about)}: ` : ""}${text}`;
  });
  const which = wanted ? ` for ${linesInWords(wanted, line!)}` : "";
  // A word that no sign shows: what's found or not found then says nothing about it
  const isName = !wanted || "mode" in wanted || wanted.names.some((n) => /^\p{L}$|\d/u.test(n)) || current.some(isOwn);
  return [
    header(now),
    !isName
      ? `"${line}" isn't the name of a line, so whether something is wrong with it isn't known. Ask with the number or letter that's on the vehicle, or without a line.`
      : groups.some(isTrouble)
        ? `Disruptions${which || " in HSL's region"} now and in the next 24 hours, the worst first:`
        : `HSL tells of no disruptions${which} now or in the next 24 hours.`,
    ...texts,
    ...(groups.length > limit ? [`${groups.length - limit} more. Ask for one line, or with a higher limit.`] : []),
    `Single cancelled departures aren't always listed here: hsl_departures shows them for a stop. Checked at ${clock(now)}.`,
    credit(now),
  ].join("\n");
}
