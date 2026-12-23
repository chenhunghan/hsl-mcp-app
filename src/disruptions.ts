/** What HSL says is wrong now, in the whole region or for one line. */
import type { Digitransit, Language } from "./digitransit/client.js";
import { ALERTS } from "./digitransit/queries.js";
import { fold } from "./places.js";
import { clock, dayAndClock } from "./time.js";
import { alertEnd, alertText, bySeverity, credit, header, lineOf, once } from "./words.js";

export interface DisruptionWish {
  line?: string | undefined;
  limit: number;
  language: Language;
}

/** Disruptions that begin later today or tomorrow are worth knowing too */
const AHEAD = 24 * 3_600_000;

export async function disruptions(client: Digitransit, { line, limit, language }: DisruptionWish, now: number): Promise<string> {
  const { alerts } = await client.graph(ALERTS, {}, language);
  const wanted = line === undefined ? undefined : fold(line).split(" ").at(-1)!;
  const current = alerts.filter((a) => (a.effectiveEndDate ?? Infinity) * 1000 >= now && (a.effectiveStartDate ?? 0) * 1000 <= now + AHEAD && (wanted === undefined || a.entities.some((e) => fold(e.shortName ?? "") === wanted)));
  const groups = once(current).toSorted(([a], [b]) => bySeverity(a!, b!) || (a!.effectiveStartDate ?? 0) - (b!.effectiveStartDate ?? 0));
  const texts = groups.slice(0, limit).map((g) => {
    const [a] = g;
    const entities = g.flatMap((x) => x.entities);
    const about = [...new Set(entities.flatMap((e) => (e.shortName ? [lineOf(e.mode, e)] : e.name ? [`stop ${e.name}${e.code ? ` ${e.code}` : ""}`] : [])))];
    const starts = (a!.effectiveStartDate ?? 0) * 1000;
    const time = [starts > now ? `from ${dayAndClock(starts)}` : "", alertEnd(a!, now)].filter(Boolean).join(" ");
    return `- ${a!.alertSeverityLevel === "SEVERE" ? "SEVERE: " : ""}${about.length ? `${about.slice(0, 6).join(", ")}${about.length > 6 ? ` and ${about.length - 6} more` : ""}: ` : ""}${alertText(a!, 260, language)}${time ? ` (${time})` : ""}`;
  });
  return [
    header(now),
    groups.length ? `Disruptions${line ? ` for line ${line}` : " in HSL's region"} now and in the next 24 hours, the worst first:` : `HSL tells of no disruptions${line ? ` for line ${line}` : ""} now or in the next 24 hours.`,
    ...texts,
    ...(groups.length > limit ? [`${groups.length - limit} more. Ask for one line, or with a higher limit.`] : []),
    `Single cancelled departures aren't always listed here: hsl_departures shows them for a stop. Checked at ${clock(now)}.`,
    credit(now),
  ].join("\n");
}
