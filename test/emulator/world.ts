/**
 * A small invented timetable between well-known public places. Names and about
 * where they are fit the real ones; ids, codes, lines' stops and times don't.
 */
export interface Stop {
  id: string;
  name: string;
  sv: string;
  code: string | null;
  platform: string | null;
  zone: string;
  lat: number;
  lon: number;
  station?: string;
  stepFree: boolean;
}
export interface Station {
  id: string;
  name: string;
  sv: string;
  town: string;
  lat: number;
  lon: number;
}
export interface Line {
  id: string;
  name: string;
  mode: "BUS" | "TRAM" | "SUBWAY" | "RAIL" | "FERRY";
  headsign: string;
  sv: string;
  every: number;
  /** Minutes after the first stop */
  stops: [stop: string, minutes: number][];
}

export const STATIONS: Station[] = [
  { id: "HSL:9000001", name: "Kamppi", sv: "Kampen", town: "Helsinki", lat: 60.1689, lon: 24.9314 },
  { id: "HSL:9000002", name: "Aalto-yliopisto", sv: "Aalto-universitetet", town: "Espoo", lat: 60.1846, lon: 24.8245 },
  { id: "HSL:9000003", name: "Rautatientori", sv: "Järnvägstorget", town: "Helsinki", lat: 60.1709, lon: 24.9414 },
  { id: "HSL:9000004", name: "Itäkeskus", sv: "Östra centrum", town: "Helsinki", lat: 60.2103, lon: 25.0776 },
  { id: "HSL:9000005", name: "Päärautatieasema", sv: "Centralstationen", town: "Helsinki", lat: 60.1719, lon: 24.9414 },
  { id: "HSL:9000006", name: "Pasila", sv: "Böle", town: "Helsinki", lat: 60.1987, lon: 24.9336 },
  { id: "HSL:9000007", name: "Tikkurila", sv: "Dickursby", town: "Vantaa", lat: 60.2925, lon: 25.0443 },
  { id: "HSL:9000008", name: "Lentoasema", sv: "Flygplatsen", town: "Vantaa", lat: 60.3157, lon: 24.9681 },
];

const platforms = (station: number, zone: string, codes: [string, string], mode: "metro" | "train"): Stop[] => {
  const s = STATIONS[station - 1]!;
  return [1, 2].map((n) => ({ id: `HSL:90100${station}${n}`, name: s.name, sv: s.sv, code: codes[n - 1]!, platform: String(n), zone, lat: s.lat + (n - 1) * 0.0001, lon: s.lon, station: s.id, stepFree: mode === "metro" || station !== 6 }));
};
const stop = (id: string, name: string, sv: string, code: string, zone: string, lat: number, lon: number, stepFree = true): Stop => ({ id, name, sv, code, platform: null, zone, lat, lon, stepFree });

export const STOPS: Stop[] = [
  ...platforms(1, "A", ["H0013", "H0014"], "metro"),
  ...platforms(2, "B", ["E0001", "E0002"], "metro"),
  ...platforms(3, "A", ["H0015", "H0016"], "metro"),
  ...platforms(4, "B", ["H0033", "H0034"], "metro"),
  ...platforms(5, "A", ["H0071", "H0072"], "train"),
  ...platforms(6, "A", ["H0091", "H0092"], "train"),
  ...platforms(7, "C", ["V0061", "V0062"], "train"),
  ...platforms(8, "C", ["V0081", "V0082"], "train"),
  stop("HSL:9020001", "Töölöntori", "Tölö torg", "H0210", "A", 60.1798, 24.9226),
  stop("HSL:9020002", "Töölöntori", "Tölö torg", "H0211", "A", 60.1795, 24.9224),
  stop("HSL:9020003", "Rautatieasema", "Järnvägsstationen", "H0301", "A", 60.1712, 24.941),
  stop("HSL:9020004", "Kampintori", "Kampentorget", "H0212", "A", 60.1683, 24.9307),
  stop("HSL:9020005", "Rautatientori", "Järnvägstorget", "H0311", "A", 60.1714, 24.9441),
  stop("HSL:9020006", "Lentoasema", "Flygplatsen", "V0510", "C", 60.3163, 24.9683),
  stop("HSL:9020007", "Asematie", "Stationsvägen", "V0620", "C", 60.2931, 25.0428, false),
  stop("HSL:9020008", "Itäkeskus", "Östra centrum", "H0410", "B", 60.2108, 25.0783),
];

const P = (station: number, platform: number) => `HSL:90100${station}${platform}`;
export const LINES: Line[] = [
  { id: "HSL:31M1", name: "M1", mode: "SUBWAY", headsign: "Kivenlahti", sv: "Stensvik", every: 5, stops: [[P(4, 1), 0], [P(3, 1), 14], [P(1, 1), 16], [P(2, 1), 27]] },
  { id: "HSL:31M1", name: "M1", mode: "SUBWAY", headsign: "Vuosaari", sv: "Nordsjö", every: 5, stops: [[P(2, 2), 0], [P(1, 2), 11], [P(3, 2), 13], [P(4, 2), 27]] },
  { id: "HSL:3001P", name: "P", mode: "RAIL", headsign: "Lentoasema", sv: "Flygplatsen", every: 10, stops: [[P(5, 1), 0], [P(6, 1), 5], [P(7, 1), 16], [P(8, 1), 27]] },
  { id: "HSL:3001I", name: "I", mode: "RAIL", headsign: "Helsinki", sv: "Helsingfors", every: 10, stops: [[P(8, 2), 0], [P(7, 2), 11], [P(6, 2), 22], [P(5, 2), 27]] },
  { id: "HSL:1004", name: "4", mode: "TRAM", headsign: "Katajanokka", sv: "Skatudden", every: 10, stops: [["HSL:9020001", 0], ["HSL:9020003", 9]] },
  { id: "HSL:1010", name: "10", mode: "TRAM", headsign: "Töölö", sv: "Tölö", every: 10, stops: [["HSL:9020003", 0], ["HSL:9020002", 9]] },
  { id: "HSL:1018", name: "18", mode: "BUS", headsign: "Eira", sv: "Eira", every: 20, stops: [["HSL:9020001", 0], ["HSL:9020004", 6]] },
  { id: "HSL:4600", name: "600", mode: "BUS", headsign: "Lentoasema", sv: "Flygplatsen", every: 15, stops: [["HSL:9020005", 0], ["HSL:9020006", 38]] },
  { id: "HSL:4571", name: "571", mode: "BUS", headsign: "Lentoasema", sv: "Flygplatsen", every: 30, stops: [["HSL:9020007", 0], ["HSL:9020006", 17]] },
];

/** What the place search knows, besides stops */
export interface Known {
  /** Finnish, Swedish, English */
  names: [string, string?, string?];
  layer: "venue" | "address" | "street" | "localadmin";
  town: string;
  townSv?: string;
  district?: string;
  postcode?: string;
  lat: number;
  lon: number;
}
export const PLACES: Known[] = [
  { names: ["Kampin keskus", "Kampens centrum", "Kamppi Center"], layer: "venue", town: "Helsinki", district: "Kamppi", lat: 60.169, lon: 24.9326 },
  { names: ["Aalto-yliopisto", "Aalto-universitetet", "Aalto University"], layer: "venue", town: "Espoo", district: "Otaniemi", lat: 60.1867, lon: 24.8276 },
  { names: ["Helsingin päärautatieasema", "Helsingfors centralstation", "Helsinki Central Station"], layer: "venue", town: "Helsinki", district: "Kluuvi", lat: 60.1719, lon: 24.9414 },
  { names: ["Helsinki-Vantaan lentoasema", "Helsingfors-Vanda flygplats", "Helsinki Airport"], layer: "venue", town: "Vantaa", district: "Lentokenttä", lat: 60.3172, lon: 24.9633 },
  { names: ["Keskustakirjasto Oodi", "Centrumbiblioteket Ode", "Central Library Oodi"], layer: "venue", town: "Helsinki", district: "Töölönlahti", lat: 60.174, lon: 24.9381 },
  { names: ["Asematie 1", "Stationsvägen 1"], layer: "address", town: "Vantaa", townSv: "Vanda", district: "Tikkurila", postcode: "01300", lat: 60.2934, lon: 25.0421 },
  { names: ["Asematie 1", "Stationsvägen 1"], layer: "address", town: "Kauniainen", townSv: "Grankulla", postcode: "02700", lat: 60.211, lon: 24.729 },
  { names: ["Asematie 1", "Stationsvägen 1"], layer: "address", town: "Kirkkonummi", townSv: "Kyrkslätt", postcode: "02400", lat: 60.1196, lon: 24.4393 },
  { names: ["Mannerheimintie 10", "Mannerheimvägen 10"], layer: "address", town: "Helsinki", townSv: "Helsingfors", district: "Keskusta", postcode: "00100", lat: 60.1701, lon: 24.9379 },
  { names: ["Mannerheimintie", "Mannerheimvägen"], layer: "street", town: "Helsinki", townSv: "Helsingfors", lat: 60.1872, lon: 24.9192 },
  { names: ["Runeberginkatu 50", "Runebergsgatan 50"], layer: "address", town: "Helsinki", townSv: "Helsingfors", district: "Etu-Töölö", postcode: "00260", lat: 60.1804, lon: 24.9218 },
  { names: ["Tampereentie 3", "Tammerforsvägen 3"], layer: "address", town: "Vantaa", townSv: "Vanda", postcode: "01730", lat: 60.2851, lon: 24.8605 },
  { names: ["Tampere", "Tammerfors"], layer: "localadmin", town: "Tampere", townSv: "Tammerfors", lat: 61.4981, lon: 23.7731 },
  { names: ["Tampereen rautatieasema", "Tammerfors järnvägsstation", "Tampere railway station"], layer: "venue", town: "Tampere", lat: 61.4981, lon: 23.7731 },
];
