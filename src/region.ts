/** Where HSL's journeys are: nine municipalities. */
export const TOWNS: [finnish: string, swedish: string][] = [
  ["Helsinki", "Helsingfors"],
  ["Espoo", "Esbo"],
  ["Vantaa", "Vanda"],
  ["Kauniainen", "Grankulla"],
  ["Kerava", "Kervo"],
  ["Kirkkonummi", "Kyrkslätt"],
  ["Sipoo", "Sibbo"],
  ["Siuntio", "Sjundeå"],
  ["Tuusula", "Tusby"],
];
const NAMES = new Set(TOWNS.flat());
export const isInRegion = (town: string): boolean => NAMES.has(town);

export const REGION = `HSL's region (${TOWNS.map(([name]) => name).join(", ")})`;
/** Fintraffic's journey planner for all of Finland */
export const ELSEWHERE = "For the rest of Finland there's https://matka.fintraffic.fi";

/** Towns that people travel to from here, outside the region. The place search gives streets and shops in the region for them, and is sure of it. Finnish and Swedish */
export const FAR = new Set(
  "tampere tammerfors turku abo lahti lahtis oulu uleaborg jyvaskyla kuopio porvoo borga hyvinkaa hyvinge jarvenpaa traskanda lohja lojo hameenlinna tavastehus riihimaki nurmijarvi mantsala loviisa lovisa karkkila hanko hango raasepori raseborg tammisaari ekenas kotka kouvola lappeenranta villmanstrand imatra mikkeli savonlinna joensuu pori bjorneborg rauma vaasa vasa seinajoki kokkola rovaniemi salo inkoo inga vihti vichtis tallinn tallinna stockholm tukholma".split(" "),
);

/** Around all of them, roughly and a little too wide: the municipality's name decides at the edges. Longitude, latitude */
export const AROUND: [lon: number, lat: number][] = [
  [25.56, 60.27],
  [25.41, 60.15],
  [25.35, 59.92],
  [24.27, 59.77],
  [24.24, 59.98],
  [23.98, 60.14],
  [23.98, 60.21],
  [24.31, 60.32],
  [24.66, 60.38],
  [24.9, 60.47],
  [24.87, 60.57],
  [25.04, 60.6],
  [25.39, 60.42],
];

export function isAround(lat: number, lon: number): boolean {
  let inside = false;
  for (const [i, [x1, y1]] of AROUND.entries()) {
    const [x2, y2] = AROUND.at(i - 1)!;
    if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

/** Metres, as the crow flies */
export function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const north = (a.lat - b.lat) * 111_320;
  const east = (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(north, east);
}
