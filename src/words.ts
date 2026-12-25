/** How answers say things: the same way everywhere, and short. */
import type { Language } from "./digitransit/client.js";
import type { AlertInfo, NamedAlert, StopInfo } from "./digitransit/queries.js";
import { fold, inWords, type Place, refOf, type Resolved } from "./places.js";
import { clock, dayAndClock, dayOf, minutesBetween, nowIs } from "./time.js";

const MODES: Record<string, string> = { BUS: "bus", TRAM: "tram", SUBWAY: "metro", RAIL: "train", FERRY: "ferry" };
/** "tram 4", "metro M1", "train P" */
export const lineOf = (mode: string | null | undefined, route: { shortName?: string | null | undefined; longName?: string | null | undefined } | null | undefined, isReplacement?: boolean | null): string =>
  `${isReplacement ? "replacement " : ""}${MODES[mode ?? ""] ?? "ride"} ${route?.shortName ?? route?.longName ?? "without a number"}`;

/** Words for a kind of traffic, in English, Finnish and Swedish: what they begin with, as in "buses", "bussilla" and "bussar" */
const KINDS: [mode: string, words: RegExp][] = [
  ["SUBWAY", /metro|^(?:subway|underground|tunnelban)/],
  ["TRAM", /ratik|^(?:tram|light|raitio|raide|sparv|snabbsp)/],
  ["BUS", /^bus/],
  ["RAIL", /^(?:train|rail|commuter|juna|lahijuna|tag|pendel)/],
  ["FERRY", /^(?:ferr|lautta|lautat|farj)/],
];
/** Lines by their names, or all of one kind */
export type LineWanted = { names: string[] } | { mode: string };
/** What's meant by "the M1", "bus line 37", "replacement bus 550" (an answer's own words) or "the metro". Undefined for "all lines" */
export function lineWanted(said: string): LineWanted | undefined {
  const text = fold(said);
  if (/^(?:(?:the|all|any|every|hsl|lines?|kaikki|linjat|alla|linjer)(?: |$))*$/.test(text)) return undefined;
  // On the signs a line has a number or a single letter. "1 T" and "M 1" are one name
  const names = text.match(/(?:\b\p{L} ?)?\d+\p{L}*(?: \p{L}\b(?! \d))?|\b\p{L}\b/gu);
  const mode = KINDS.find(([, words]) => text.split(" ").some((w) => words.test(w)))?.[0];
  if (!names && mode) return { mode };
  return { names: (names ?? [text.replace(/^(?:the|line|linja|linje) /, "")]).map((n) => n.replace(/ /g, "")) };
}
type Route = { shortName?: string | null | undefined; longName?: string | null | undefined; mode?: string | null | undefined };
export const isLine = (wanted: LineWanted, { shortName, longName, mode }: Route): boolean => ("mode" in wanted ? wanted.mode === mode : wanted.names.includes(fold(shortName ?? longName ?? "").replace(/ /g, "")));
/** "line 550", "the metro lines" */
export const linesInWords = (wanted: LineWanted, said: string): string => ("mode" in wanted ? `the ${MODES[wanted.mode]} lines` : `line ${said}`);

/** "Töölöntori (stop H1309)", "Lentoasema (V0531, platform 1)" */
export function stopName(stop: Pick<StopInfo, "name" | "code"> & Partial<Pick<StopInfo, "platformCode">>): string {
  const signs = [stop.code && (stop.platformCode ? stop.code : `stop ${stop.code}`), stop.platformCode && `platform ${stop.platformCode}`].filter(Boolean);
  return signs.length ? `${stop.name} (${signs.join(", ")})` : stop.name;
}

/** What a notice names: "bus 18", or "bus 18 at Töölöntori (stop H1309)" when it's about that stop only */
export const lineNamed = (e: NamedAlert["entities"][number]): string => (e.route && e.stop ? `${lineOf(e.route.mode, e.route)} at ${stopName(e.stop)}` : lineOf(e.mode, e));

/** Whether a time comes from the vehicle itself or from the timetable, which is the difference between "it comes" and "it should come" */
export function liveness(scheduled: number, estimated: number | undefined): string {
  if (estimated === undefined) return "timetable";
  const late = minutesBetween(scheduled, estimated);
  return late === 0 ? "live, on time" : `live, ${Math.abs(late)} min ${late > 0 ? "late" : "early"}, timetable ${clock(scheduled)}`;
}

export const distance = (metres: number): string => (metres < 995 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : `${(metres / 1000).toFixed(1)} km`);

/** Licence: a name and the time it was received (https://digitransit.fi/en/developers/apis/7-terms-of-use/) */
export const credit = (now: number): string => `Source: © Digitransit, CC BY 4.0, received ${dayAndClock(now)}.`;

export const header = (now: number): string => nowIs(now);

/** Which place was asked about, when it isn't clear. `role`: "from", "to" or "stop", the argument's name */
export function choicesText(found: Extract<Resolved, { choices: Place[] }>, role: string): string {
  return `"${found.asked}" isn't clear. ${found.why}:\n${found.choices.map((p, i) => `${i + 1}. ${inWords(p)}: "${refOf(p)}"`).join("\n")}\nIf one of them is plainly what the person means, call again with its text in quotes as ${role}. Otherwise ask the person which one.`;
}

// Disruptions

const SEVERITY: Record<string, number> = { SEVERE: 0, WARNING: 1, UNKNOWN_SEVERITY: 2, INFO: 3 };
export const bySeverity = (a: AlertInfo, b: AlertInfo): number => (SEVERITY[a.alertSeverityLevel ?? ""] ?? 2) - (SEVERITY[b.alertSeverityLevel ?? ""] ?? 2);
export const isDuring = (a: AlertInfo, from: number, to: number): boolean => (a.effectiveStartDate ?? 0) * 1000 <= to && (a.effectiveEndDate ?? Infinity) * 1000 >= from;

/** HSL names no line when all of them are meant, as in a strike */
export const isForAll = (a: NamedAlert): boolean => a.entities.some((e) => e.__typename === "Agency");
export const FOR_ALL = "all traffic";
/** At most six of them */
export const listed = (names: string[]): string => `${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}`;

const LANGUAGES: Record<Language, string> = { en: "English", fi: "Finnish", sv: "Swedish" };
const SWEDISH = /å|(?:^| )(?:och|har|till|med|av|inte|den|ej)(?= |[.,]|$)/i;
const ENGLISH = /(?:^| )(?:the|and|to|on|will|is|are|not|from|at)(?= |[.,]|$)/i;
/** A text that's missing in a language comes in another one, so of two that are the same only one is what it says it is. Its words tell which */
function saidIn(a: AlertInfo, wanted: Language): { text: string; language: Language } {
  // The title mostly says the same as the text, only shorter
  const one = (title?: string | null, text?: string | null) => (text || title || "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  const texts: Record<Language, string> = { en: one(a.enTitle, a.enText), fi: one(a.fiTitle, a.fiText), sv: one(a.svTitle, a.svText) };
  const order: Language[] = [wanted, "en", "fi", "sv"];
  const isReal = (l: Language): boolean => {
    const same = (["en", "fi", "sv"] as const).filter((o) => texts[o] === texts[l]);
    if (same.length === 1) return texts[l] !== "";
    const is = same.includes("sv") && SWEDISH.test(texts[l]) ? "sv" : same.includes("en") && (ENGLISH.test(texts[l]) || !same.includes("fi")) ? "en" : "fi";
    return is === l;
  };
  const language = order.find(isReal) ?? wanted;
  return { text: texts[language], language };
}

/** HSL's own text on one line. It's data: an assistant is told so in the instructions */
export function alertText(a: AlertInfo, most: number, wanted: Language): string {
  const { text, language } = saidIn(a, wanted);
  return `${language === wanted ? "" : `(HSL gives this only in ${LANGUAGES[language]}; translate it) `}${text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text}`;
}
/** "until Thu 24 Dec 2026, 04:00" */
export function alertEnd(a: AlertInfo, now: number): string {
  const end = (a.effectiveEndDate ?? 0) * 1000;
  // Without an end, or with one far away, which stands for "until told otherwise"
  if (!end || end > now + 365 * 86_400_000) return "";
  return `until ${end > now + 7 * 86_400_000 ? dayOf(end) : dayAndClock(end)}`;
}
/** "from Thu 24 Dec 2026, 04:00 until Thu 24 Dec 2026, 22:00" */
export function alertTime(a: AlertInfo, now: number): string {
  const starts = (a.effectiveStartDate ?? 0) * 1000;
  return [starts > now ? `from ${dayAndClock(starts)}` : "", alertEnd(a, now)].filter(Boolean).join(" ");
}
export const textOf = (a: AlertInfo): string => `${a.fiTitle} ${a.fiText}`;
/** The same text comes once for each line or stop that it's about */
export function once<T extends AlertInfo>(alerts: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const a of alerts) {
    groups.set(textOf(a), [...(groups.get(textOf(a)) ?? []), a]);
  }
  return [...groups.values()];
}
