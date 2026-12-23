/** The place search, asked the way HSL's Journey Planner asks it: once for addresses and places, once for stops. */
import { z } from "zod";
import { AROUND } from "../region.js";
import type { Digitransit, Language } from "./client.js";

const FEATURES = z.object({
  features: z.array(
    z.object({
      geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }),
      properties: z.object({
        id: z.string().nullish(),
        layer: z.string(),
        name: z.string(),
        label: z.string().nullish(),
        confidence: z.number().nullish(),
        localadmin: z.string().nullish(),
        locality: z.string().nullish(),
        neighbourhood: z.string().nullish(),
        postalcode: z.union([z.string(), z.number()]).nullish(),
      }),
    }),
  ),
});

export interface Hit {
  name: string;
  label: string;
  /** venue, address, street, stop, station */
  layer: string;
  town: string | undefined;
  district: string | undefined;
  postcode: string | undefined;
  confidence: number;
  lat: number;
  lon: number;
  /** "HSL:1234567", for stops and stations */
  stop?: string;
  /** What's written at the stop, such as H1234 */
  code?: string;
}

const hitsOf = ({ features }: z.infer<typeof FEATURES>): Hit[] =>
  features.map(({ geometry, properties: p }) => {
    // "GTFS:HSL:1234567#H1234"
    const [, stop, code] = /^GTFS:([^#]+)(?:#(.+))?$/.exec(p.id ?? "") ?? [];
    return {
      name: p.name,
      label: p.label ?? p.name,
      layer: p.layer,
      town: p.localadmin ?? p.locality ?? undefined,
      district: p.neighbourhood ?? undefined,
      postcode: p.postalcode == null ? undefined : String(p.postalcode),
      confidence: p.confidence ?? 0,
      lon: geometry.coordinates[0],
      lat: geometry.coordinates[1],
      ...(stop && { stop }),
      ...(code && { code }),
    };
  });

const POLYGON = AROUND.map((point) => point.join(" ")).join(",");

/** Addresses and named places; `everywhere`: in all of Finland, to find out that a place is outside the region */
export const searchPlaces = async (client: Digitransit, text: string, lang: Language, everywhere = false): Promise<Hit[]> =>
  hitsOf(
    await client.geocode(
      "search",
      { text, lang, size: "10", ...(everywhere ? { layers: "venue,address,street,localadmin,locality" } : { layers: "venue,address,street", sources: "oa,osm,nlsfi", "boundary.polygon": POLYGON }) },
      FEATURES,
    ),
  );

export const searchStops = async (client: Digitransit, text: string, lang: Language, layers = "stop,station"): Promise<Hit[]> =>
  hitsOf(await client.geocode("search", { text, lang, size: "10", sources: "gtfsHSL,gtfsHSLlautta,gtfsSipoo", layers, dedupestops: "1" }, FEATURES));

/** The address at a point */
export const addressAt = async (client: Digitransit, lat: number, lon: number, lang: Language): Promise<Hit | undefined> =>
  hitsOf(await client.geocode("reverse", { "point.lat": String(lat), "point.lon": String(lon), lang, size: "1", layers: "address" }, FEATURES))[0];
