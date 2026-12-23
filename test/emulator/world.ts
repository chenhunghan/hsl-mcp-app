/**
 * A small timetable between well-known public places. What was seen of the real
 * service (see observed-2026-12-23.txt) is as it was: names, ids, codes and
 * where things are. The rest is invented so that it looks the same.
 */
import { readFileSync } from "node:fs";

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
  /** Metres more than it looks from above: stairs, corridors */
  inside?: number;
  stepFree: boolean;
}
export interface Station {
  id: string;
  /** What's on it is "Kampin metroasema", and its stops are called "Kamppi" */
  name: string;
  sv: string;
  also?: string;
  town: string;
  lat: number;
  lon: number;
}
export interface Line {
  id: string;
  name: string;
  mode: "BUS" | "TRAM" | "SUBWAY" | "RAIL" | "FERRY";
  /** On the vehicle and at the stop: "Kivenlahti via Tapiola" */
  headsign: string;
  sv: string;
  every: number;
  /** Minutes after a full hour that the first one leaves */
  offset?: number;
  /** One a day, at this time from its first stop: a variant of the line that's listed on its own */
  once?: string;
  /** Minutes after the first stop */
  stops: [stop: string, minutes: number][];
}

export const STATIONS: Station[] = [
  { id: "HSL:1000102", name: "Kampin metroasema", also: "Kamppi", sv: "Kampens metrostation", town: "Helsinki", lat: 60.168842, lon: 24.931199 },
  { id: "HSL:1000001", name: "Kamppi (lähiliikenneterminaali)", sv: "Kampen (närtrafikterminalen)", town: "Helsinki", lat: 60.169, lon: 24.9317 },
  { id: "HSL:1000015", name: "Kamppi (kaukoliikenneterminaali)", sv: "Kampen (fjärrtrafikterminalen)", town: "Helsinki", lat: 60.1696, lon: 24.9334 },
  { id: "HSL:2000102", name: "Aalto-yliopiston metroasema", sv: "Aalto-universitetets metrostation", town: "Espoo", lat: 60.1846, lon: 24.82554 },
  { id: "HSL:1000003", name: "Rautatientori", sv: "Järnvägstorget", town: "Helsinki", lat: 60.1713, lon: 24.9426 },
  { id: "HSL:1000201", name: "Päärautatieasema", sv: "Centralstationen", town: "Helsinki", lat: 60.1718, lon: 24.9412 },
  { id: "HSL:1000111", name: "Itäkeskuksen metroasema", also: "Itäkeskus", sv: "Östra centrums metrostation", town: "Helsinki", lat: 60.21, lon: 25.0775 },
  { id: "HSL:1000008", name: "Itäkeskus", sv: "Östra centrum", town: "Helsinki", lat: 60.21, lon: 25.0771 },
  { id: "HSL:1999999", name: "Itäkeskus", sv: "Östra centrum", town: "Helsinki", lat: 60.2096, lon: 25.0745 },
  { id: "HSL:4000001", name: "Martinlaakson asema", sv: "Mårtensdals station", town: "Vantaa", lat: 60.2783, lon: 24.8528 },
  { id: "HSL:4000002", name: "Lentoaseman asema", sv: "Flygplatsens station", town: "Vantaa", lat: 60.3157, lon: 24.9681 },
  { id: "HSL:4000003", name: "Martinlaakso", sv: "Mårtensdal", town: "Vantaa", lat: 60.2786, lon: 24.852 },
  { id: "HSL:9000001", name: "Pasilan asema", sv: "Böle station", town: "Helsinki", lat: 60.1987, lon: 24.9336 },
  { id: "HSL:9000002", name: "Tikkurilan asema", sv: "Dickursby station", town: "Vantaa", lat: 60.2925, lon: 25.0443 },
];

const stop = (id: string, name: string, sv: string, code: string, zone: string, lat: number, lon: number, more: Partial<Stop> = {}): Stop => ({ id, name, sv, code, platform: null, zone, lat, lon, stepFree: true, ...more });
const local = { station: "HSL:1000001" };

export const STOPS: Stop[] = [
  // The metro's stops have a code, but no platform
  stop("HSL:1040602", "Kamppi", "Kampen", "H0016", "A", 60.1689, 24.9312, { station: "HSL:1000102", inside: 45 }),
  stop("HSL:1040601", "Kamppi", "Kampen", "H0017", "A", 60.1688, 24.9312, { station: "HSL:1000102", inside: 62 }),
  ...Array.from({ length: 26 }, (_, i) => stop(`HSL:1040${141 + i}`, "Kamppi", "Kampen", `H${1241 + i}`, "A", 60.169, 24.9317, { ...local, platform: String(41 + i), inside: 82.5 + i * 7 })),
  stop("HSL:1040190", "Hki linja-autoasema", "Hfors busstation", "H1215", "A", 60.1694, 24.93247, { station: "HSL:1000015", platform: "1-35" }),
  stop("HSL:2222604", "Aalto-yliopisto", "Aalto-universitetet", "E0004", "B", 60.1845, 24.8235, { station: "HSL:2000102" }),
  stop("HSL:2222603", "Aalto-yliopisto", "Aalto-universitetet", "E0003", "B", 60.1844, 24.8235, { station: "HSL:2000102" }),
  stop("HSL:1020602", "Rautatientori", "Järnvägstorget", "H0018", "A", 60.1704, 24.9398, { station: "HSL:1000003" }),
  stop("HSL:1020601", "Rautatientori", "Järnvägstorget", "H0019", "A", 60.1704, 24.9398, { station: "HSL:1000003" }),
  stop("HSL:1453601", "Itäkeskus", "Östra centrum", "H0035", "B", 60.21, 25.0778, { station: "HSL:1000111" }),
  stop("HSL:1453602", "Itäkeskus", "Östra centrum", "H0034", "B", 60.2101, 25.0777, { station: "HSL:1000111" }),
  // Trains
  stop("HSL:1020501", "Helsinki", "Helsingfors", "H0062", "A", 60.1713, 24.9417, { station: "HSL:1000201", platform: "4" }),
  stop("HSL:1020551", "Helsinki", "Helsingfors", "H0063", "A", 60.1713, 24.9414, { station: "HSL:1000201", platform: "5" }),
  stop("HSL:9010011", "Pasila", "Böle", "H0091", "A", 60.1987, 24.9336, { station: "HSL:9000001", platform: "1", stepFree: false }),
  stop("HSL:9010012", "Pasila", "Böle", "H0092", "A", 60.1988, 24.9336, { station: "HSL:9000001", platform: "2", stepFree: false }),
  stop("HSL:9010021", "Tikkurila", "Dickursby", "V0061", "C", 60.2925, 25.0443, { station: "HSL:9000002", platform: "1" }),
  stop("HSL:9010022", "Tikkurila", "Dickursby", "V0062", "C", 60.2926, 25.0443, { station: "HSL:9000002", platform: "2" }),
  stop("HSL:4170551", "Martinlaakso", "Mårtensdal", "V0176", "B", 60.2783, 24.8528, { station: "HSL:4000001", platform: "1" }),
  stop("HSL:4530501", "Lentoasema", "Airport", "V0531", "C", 60.3157, 24.9681, { station: "HSL:4000002", platform: "1" }),
  stop("HSL:4530502", "Lentoasema", "Airport", "V0532", "C", 60.3158, 24.9681, { station: "HSL:4000002", platform: "2" }),
  // Trams and buses
  stop("HSL:1140127", "Töölöntori", "Tölö torg", "H1309", "A", 60.1798, 24.9226),
  stop("HSL:1140128", "Töölöntori", "Tölö torg", "H1310", "A", 60.1795, 24.9224),
  stop("HSL:1020453", "Päärautatieasema", "Centralstationen", "H0301", "A", 60.1703, 24.941),
  stop("HSL:1020454", "Päärautatieasema", "Centralstationen", "H0302", "A", 60.1704, 24.9408),
  stop("HSL:1020201", "Rautatientori", "Järnvägstorget", "H2139", "A", 60.1719, 24.9438, { station: "HSL:1000003" }),
  stop("HSL:4170245", "Martinlaakson asema", "Mårtensdals station", "V1745", "B", 60.2786, 24.852, { station: "HSL:4000003", platform: "16" }),
  stop("HSL:4530020", "Lentoasema", "Airport", "V5310", "C", 60.3163, 24.9683, { platform: "9" }),
  stop("HSL:4710020", "Asematie", "Stationsvägen", "V6201", "C", 60.2931, 25.0428, { stepFree: false }),
  stop("HSL:1140201", "Ruusulankatu", "Rosavillagatan", "H0208", "A", 60.1832, 24.9205),
  stop("HSL:1100202", "Sörnäinen (M)", "Sörnäs (M)", "H0265", "A", 60.187, 24.9602),
  stop("HSL:1220105", "Kalervonkatu", "Kalervogatan", "H3021", "A", 60.2016, 24.9634),
  stop("HSL:1240107", "Koskelantie", "Forsbyvägen", "H3050", "A", 60.2125, 24.956),
];
export const STOPS_BY_CODE = new Map(STOPS.map((s) => [s.code, s]));
const at = (code: string): string => STOPS_BY_CODE.get(code)!.id;

const WEST: [string, number][] = [[at("H0035"), 0], [at("H0018"), 14], [at("H0016"), 16], [at("E0004"), 26]];
const EAST: [string, number][] = [[at("E0003"), 0], [at("H0017"), 10], [at("H0019"), 12], [at("H0034"), 26]];
export const LINES: Line[] = [
  // Of one line, a stop has one list for each variant, and they come in no useful order
  { id: "HSL:31M1", name: "M1", mode: "SUBWAY", headsign: "Kivenlahti via Tapiola", sv: "Stensvik via Hagalund", every: 1440, once: "21:24", stops: WEST },
  { id: "HSL:31M1", name: "M1", mode: "SUBWAY", headsign: "Kivenlahti via Tapiola", sv: "Stensvik via Hagalund", every: 8, offset: 4, stops: WEST },
  { id: "HSL:31M2", name: "M2", mode: "SUBWAY", headsign: "Tapiola", sv: "Hagalund", every: 8, stops: WEST },
  { id: "HSL:31M1", name: "M1", mode: "SUBWAY", headsign: "Vuosaari via Itäkeskus", sv: "Nordsjö via Östra centrum", every: 8, offset: 4, stops: EAST },
  { id: "HSL:31M2", name: "M2", mode: "SUBWAY", headsign: "Mellunmäki via Itäkeskus", sv: "Mellungsbacka via Östra centrum", every: 8, stops: EAST },
  { id: "HSL:3002P", name: "P", mode: "RAIL", headsign: "Lentoasema-Tikkurila", sv: "Flygplatsen-Dickursby", every: 10, stops: [[at("H0062"), 0], [at("H0091"), 5], [at("V0176"), 21], [at("V0531"), 34]] },
  { id: "HSL:3001I", name: "I", mode: "RAIL", headsign: "Tikkurila-Lentoasema", sv: "Dickursby-Flygplatsen", every: 10, offset: 5, stops: [[at("H0063"), 0], [at("H0091"), 5], [at("V0061"), 16], [at("V0532"), 27]] },
  { id: "HSL:3002P", name: "P", mode: "RAIL", headsign: "Tikkurila-Helsinki", sv: "Dickursby-Helsingfors", every: 10, stops: [[at("V0532"), 0], [at("V0062"), 11], [at("H0092"), 22], [at("H0063"), 27]] },
  { id: "HSL:1004", name: "4", mode: "TRAM", headsign: "Katajanokka", sv: "Skatudden", every: 10, stops: [[at("H1309"), 0], [at("H0301"), 9]] },
  { id: "HSL:1010", name: "10", mode: "TRAM", headsign: "Pikku Huopalahti", sv: "Lillhoplax", every: 10, stops: [[at("H0302"), 0], [at("H1310"), 9], [at("H0208"), 11]] },
  { id: "HSL:1018", name: "18", mode: "BUS", headsign: "Eira", sv: "Eira", every: 20, stops: [[at("H1309"), 0], [at("H1241"), 6]] },
  { id: "HSL:1037", name: "37", mode: "BUS", headsign: "Myyrmäki as. via Malminkartano", sv: "Myrbacka st. via Malmgård", every: 20, offset: 10, stops: [[at("H1241"), 0], [at("H1310"), 7]] },
  { id: "HSL:1041", name: "41", mode: "BUS", headsign: "Pohjois-Haagan as.", sv: "Norra Haga st.", every: 16, offset: 8, stops: [[at("H1242"), 0], [at("H1310"), 8]] },
  { id: "HSL:4600", name: "600", mode: "BUS", headsign: "Lentoasema", sv: "Flygplatsen", every: 15, stops: [[at("H2139"), 0], [at("V5310"), 38]] },
  { id: "HSL:4571", name: "571", mode: "BUS", headsign: "Lentoasema", sv: "Flygplatsen", every: 30, stops: [[at("V6201"), 0], [at("V5310"), 17]] },
];

/** Töölöntori to the airport, by 08:30 tomorrow: what the real planner suggested, in its order. A walk is its metres; of the rides only the first journey's own times are known */
export type SeenRide = [mode: Line["mode"], line: string, from: string, to: string, leaves: string, arrives: string, headsign: string];
export interface Seen {
  start: string;
  end: string;
  legs: (number | SeenRide)[];
}
const BUS400: SeenRide = ["BUS", "400", "H1309", "V1745", "07:36", "08:00", "Vantaankoski via Martinlaakso as."];
const I = (from: string, leaves: string, arrives: string): SeenRide => ["RAIL", "I", from, "V0531", leaves, arrives, "Tikkurila-Lentoasema"];
const first: Seen = { start: "07:35", end: "08:26", legs: [12, BUS400, 127, ["RAIL", "P", "V0176", "V0531", "08:08", "08:21", "Lentoasema-Tikkurila"], 245] };
const onFoot: Seen = { start: "07:27", end: "08:23", legs: [1623, I("H0063", "07:50", "08:18"), 245] };
const tram: Seen = { start: "07:13", end: "08:13", legs: [180, ["TRAM", "8", "H0208", "H0265", "07:16", "07:29", "Arabia"], 170, ["BUS", "600", "H3021", "V5310", "07:36", "08:11", "Lentoasema"], 105] };
const early: Seen = { start: "07:03", end: "07:53", legs: [12, ["BUS", "69", "H1309", "H3050", "07:04", "07:17", "Malmi"], 170, ["BUS", "600", "H3050", "V5310", "07:24", "07:51", "Lentoasema"], 105] };
export const SEEN: Record<"usual" | "fewer_changes" | "less_walking" | "step_free", Seen[]> = {
  usual: [
    first,
    { start: "07:34", end: "08:23", legs: [12, ["BUS", "69", "H1309", "H0091", "07:35", "07:47", "Malmi"], 208, I("H0092", "07:55", "08:18"), 245] },
    onFoot,
    { start: "07:21", end: "08:08", legs: [330, ["BUS", "40", "H0208", "H0091", "07:26", "07:35", "Kannelmäki"], 254, ["RAIL", "Z", "H0092", "V0061", "07:41", "07:49", "Lahti"], 95, I("V0062", "07:55", "08:03"), 245] },
    tram,
  ],
  fewer_changes: [first, onFoot, tram, { start: "07:12", end: "08:08", legs: [1623, I("H0063", "07:35", "08:03"), 245] }, early],
  less_walking: [
    first,
    { start: "07:34", end: "08:23", legs: [12, ["BUS", "69", "H1309", "H0091", "07:35", "07:47", "Malmi"], 190, I("H0092", "07:55", "08:18"), 245] },
    { start: "07:21", end: "08:08", legs: [40, ["BUS", "20", "H1309", "H0208", "07:22", "07:25", "Munkkivuori"], 60, ["TRAM", "7", "H0208", "H0091", "07:28", "07:36", "Pasila"], 128, ["RAIL", "Z", "H0092", "V0061", "07:41", "07:49", "Lahti"], 95, I("V0062", "07:55", "08:03"), 245] },
    tram,
    early,
  ],
  step_free: [
    { start: "07:29", end: "08:24", legs: [420, ["TRAM", "2", "H1309", "H0301", "07:35", "07:43", "Olympiaterminaali"], 212, I("H0063", "07:50", "08:18"), 345] },
    { start: "07:27", end: "08:24", legs: [1615, I("H0063", "07:50", "08:18"), 345] },
    { start: "07:20", end: "08:09", legs: [420, ["TRAM", "4", "H1309", "H0301", "07:26", "07:33", "Katajanokka"], 178, ["RAIL", "Z", "H0062", "V0061", "07:41", "07:51", "Lahti"], 95, I("V0062", "07:55", "08:03"), 345] },
    { start: "07:12", end: "08:09", legs: [1615, I("H0063", "07:35", "08:03"), 345] },
    { start: "06:58", end: "07:57", legs: [420, ["TRAM", "1T", "H1309", "H0301", "07:04", "07:12", "Länsisatama"], 356, ["RAIL", "P", "H0062", "V0531", "07:17", "07:51", "Lentoasema-Tikkurila"], 345] },
  ],
};

/** What the place search knows, besides stops */
export interface Known {
  /** Finnish, Swedish, English */
  names: [string, string?, string?];
  layer: string;
  town: string;
  townSv?: string;
  district?: string;
  postcode?: string;
  lat: number;
  lon: number;
}
const helsinki = { town: "Helsinki", townSv: "Helsingfors" };
export const PLACES: Known[] = [
  { names: ["Kampin keskus", "Kampens centrum", "Kamppi Center"], layer: "venue", ...helsinki, district: "Kamppi", lat: 60.169, lon: 24.9326 },
  { names: ["Keskustakirjasto Oodi", "Centrumbiblioteket Ode", "Central Library Oodi"], layer: "venue", ...helsinki, district: "Kluuvi", lat: 60.174, lon: 24.9381 },
  { names: ["Töölöntori", "Tölö torg"], layer: "street", ...helsinki, district: "Taka-Töölö", postcode: "00260", lat: 60.1797, lon: 24.9225 },
  { names: ["Mannerheimintie", "Mannerheimvägen"], layer: "street", ...helsinki, lat: 60.1872, lon: 24.9192 },
  { names: ["Runeberginkatu 50", "Runebergsgatan 50"], layer: "address", ...helsinki, district: "Etu-Töölö", postcode: "00260", lat: 60.1804, lon: 24.9218 },
  { names: ["Runeberginkatu 52", "Runebergsgatan 52"], layer: "address", ...helsinki, district: "Etu-Töölö", postcode: "00260", lat: 60.1806, lon: 24.9217 },
  { names: ["Kauppatori", "Salutorget", "Market Square"], layer: "venue", ...helsinki, district: "Kaartinkaupunki", postcode: "00170", lat: 60.1675, lon: 24.9535 },
  { names: ["Puistola", "Parkstad"], layer: "venue", ...helsinki, district: "Tapulikaupunki", lat: 60.2745, lon: 25.0446 },
  { names: ["Puistola", "Parkstad"], layer: "venue", town: "Porvoo", townSv: "Borgå", lat: 60.3925, lon: 25.6533 },
  { names: ["Särkänniemi"], layer: "venue", town: "Tampere", townSv: "Tammerfors", lat: 61.505, lon: 23.7435 },
];

/** One hit as the probe prints it */
export interface SeenHit {
  name: string;
  label: string;
  layer: string;
  town: string;
  postcode: string | undefined;
  confidence: number;
  lat: number;
  lon: number;
  id?: string;
  code?: string;
}
/** What the real place search answered, by "places|en|Kamppi", "stops|en|Kamppi" and "everywhere|en|Tampere" */
export const SEARCHED = new Map<string, SeenHit[]>();
{
  let [about, language, kind, all] = ["", "en", "", false];
  for (const line of readFileSync("test/emulator/observed-2026-12-23.txt", "utf8").split("\n")) {
    const title = /^# (?:Place "(.+)" \((\w\w)\)|"(.+)" in all|A stop by its code, (\S+)|.*)/.exec(line);
    if (title) [about, language, all] = [title[1] ?? title[3] ?? title[4] ?? "", title[2] ?? "en", title[3] !== undefined];
    const list = /^ {2}(places|stops): \d+$/.exec(line)?.[1];
    if (list) kind = all ? "everywhere" : list;
    const [name, label, layer, town, postcode, confidence, place, stop] = line.startsWith("    ") ? line.trim().split(" | ") : [];
    if (!about || !place) continue;
    const [lat, lon] = place.split(",").map(Number) as [number, number];
    const [id, ...code] = stop?.split(" ") ?? [];
    const key = `${kind}|${language}|${about}`;
    SEARCHED.set(key, [...(SEARCHED.get(key) ?? []), { name: name!, label: label!, layer: layer!, town: town!, postcode: postcode === "-" ? undefined : postcode, confidence: Number(confidence), lat, lon, ...(id && { id }), ...(code.length === 1 && { code: code[0]! }) }]);
  }
}
