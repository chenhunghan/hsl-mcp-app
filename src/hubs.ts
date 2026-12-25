/**
 * Places that assistants call by an English name. HSL's place search knows few
 * of those: for "Helsinki Central Station" it gives a restaurant and a dance school.
 */
export interface Hub {
  /** In small letters, without accents */
  said: string[];
  /** Towns and districts that may be said after it: with another one, another place is meant */
  around: string[];
  /** Shown beside the name that's on the signs */
  beside: string;
  /** What HSL's place search finds it by, the best first */
  find: string[];
  /** HSL's own id, where it's been seen */
  stop?: string;
}
export const HUBS: Hub[] = [
  {
    said: ["helsinki central station", "helsinki central railway station", "central railway station", "helsinki railway station", "helsinki train station", "helsinki main railway station", "main railway station", "helsinki main station", "central station", "helsinki central"],
    around: ["helsinki", "helsingfors", "kluuvi", "gloet"],
    beside: "Helsinki Central Station",
    find: ["Centralstationen"],
    stop: "HSL:1000201",
  },
  { said: ["airport", "helsinki airport", "helsinki vantaa airport", "helsinki vantaa international airport", "vantaa airport", "hel", "hel airport"], around: ["vantaa", "vanda", "helsinki", "helsingfors"], beside: "Helsinki Airport", find: ["Lentoasema", "Helsinki Airport"] },
  { said: ["aalto university"], around: ["espoo", "esbo", "otaniemi", "otnas"], beside: "Aalto University", find: ["Aalto-yliopisto"] },
  { said: ["railway square"], around: ["helsinki", "helsingfors", "kluuvi", "gloet"], beside: "Railway Square", find: ["Rautatientori"] },
  { said: ["university of helsinki", "helsinki university"], around: ["helsinki", "helsingfors", "kluuvi", "gloet"], beside: "University of Helsinki", find: ["Helsingin yliopisto"] },
  { said: ["market square", "helsinki market square"], around: ["helsinki", "helsingfors", "kaartinkaupunki", "gardesstaden"], beside: "Market Square", find: ["Kauppatori"] },
];
