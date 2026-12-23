/** The address that opens the same search in HSL's Journey Planner, so that the person can check. */
import type { Language } from "./digitransit/client.js";
import type { Point, Trip } from "./digitransit/planner.js";

/** Its own separators don't belong in a name. Brackets and stars are signs of their own where a chat shows the link */
const place = ({ label, lat, lon, stop }: Point): string =>
  encodeURIComponent(`${label.replace(/::|\*\*/g, " ")}${stop ? `**${stop}` : ""}::${lat},${lon}`).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function journeyPlannerLink({ from, to, at, arrive }: Trip, language: Language): string {
  const start = language === "fi" ? "" : `/${language}`;
  return `https://reittiopas.hsl.fi${start}/reitti/${place(from)}/${place(to)}?time=${Math.floor(at / 1000)}${arrive ? "&arriveBy=true" : ""}`;
}
