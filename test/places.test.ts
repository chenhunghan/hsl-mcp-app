/** The wrong place: which one is taken for a person's words, and when it asks instead. */
import { expect, test } from "vitest";
import { Tell } from "../src/tell.js";
import { isAround } from "../src/region.js";
import { parts } from "./support/setup.js";

async function finder() {
  const all = await parts();
  const find = async (text: string, language: "fi" | "sv" | "en" = "en") => {
    const found = await all.places.find(text, language);
    return "place" in found ? { is: found.place.label, stop: found.place.stop, kind: found.place.kind, notes: found.notes } : { why: found.why, choices: found.choices.map((c) => c.label) };
  };
  const refusal = (text: string) =>
    all.places.find(text, "en").then(
      (found) => expect.unreachable(JSON.stringify(found)),
      (err: unknown) => (err instanceof Tell ? err.message : expect.unreachable(String(err))),
    );
  return { ...all, find, refusal };
}

/** What the place search gives, in place of the imitation's own. Shops and houses here are made up */
type Made = { label: string; name?: string; layer?: string; postcode?: string; at: [lat: number, lon: number] };
async function finderOf(hits: Made[]) {
  const all = await finder();
  const feature = ({ label, name = label.split(",")[0]!, layer = "venue", postcode, at }: Made) => ({ geometry: { coordinates: [at[1], at[0]] }, properties: { id: `x:${label}`, layer, name, label, localadmin: label.split(", ").at(-1), postalcode: postcode } });
  all.fake.instead = (h) => (h.path.endsWith("/search") ? { status: 200, body: JSON.stringify({ features: h.query.get("layers")!.includes("stop") ? [] : hits.map(feature) }) } : undefined);
  return all;
}

test("a station is found by any of its names", async () => {
  const { find } = await finder();
  // Station, stops and other things have the name, and all are at one place
  expect(await find("Kamppi")).toEqual({ is: "Kampin metroasema, Helsinki", stop: "HSL:1000102", kind: "station", notes: [] });
  expect(await find("kampin metroasema")).toMatchObject({ stop: "HSL:1000102" });
  expect(await find("Aalto-yliopisto")).toMatchObject({ is: "Aalto-yliopiston metroasema, Espoo", stop: "HSL:2000102" });
  // Without dots, a restaurant called Intiakeskus comes first
  expect(await find("Itakeskus")).toMatchObject({ is: "Itäkeskuksen metroasema, Helsinki", stop: "HSL:1000111" });
  expect(await find("Itäkeskus metro station")).toMatchObject({ stop: "HSL:1000111" });
  expect(await find("Itäkeskus (M)")).toMatchObject({ stop: "HSL:1000111" });
  expect(await find("Kamppi (lähiliikenneterminaali)")).toMatchObject({ stop: "HSL:1000001" });
  // An answer's own words
  expect(await find("Kampin metroasema, Helsinki (station)")).toMatchObject({ stop: "HSL:1000102" });
  expect(await find("Päärautatieasema, Helsinki (Helsinki Central Station) (station)")).toMatchObject({ stop: "HSL:1000201" });
  expect(await find("Pasila railway station, Helsinki")).toMatchObject({ is: "Pasilan asema, Helsinki" });
});

test("English names that HSL's search doesn't know, with the Finnish one from the signs", async () => {
  const { find, places } = await finder();
  // Asked that way, the search gives a restaurant and a dance school
  expect(await find("Helsinki Central Station")).toMatchObject({ is: "Päärautatieasema, Helsinki (Helsinki Central Station)", stop: "HSL:1000201" });
  expect(await find("Helsinki Airport")).toMatchObject({ is: "Lentoaseman asema, Vantaa (Helsinki Airport)", kind: "station" });
  expect(await find("Aalto University")).toMatchObject({ is: "Aalto-yliopiston metroasema, Espoo (Aalto University)" });
  expect(await find("Market Square")).toMatchObject({ is: "Kauppatori, Kaartinkaupunki, Helsinki (Market Square)" });
  // The stops that the search gives for it are the trains' at the central station
  const board = await places.find("Helsinki Airport", "en", true);
  expect(board).toMatchObject({ place: { kind: "station", label: expect.stringContaining("Lentoaseman asema") } });
});

test("an English name with its town or district after it is the same place, and with another town it isn't", async () => {
  const { find, refusal } = await finder();
  const station = { is: "Päärautatieasema, Helsinki (Helsinki Central Station)", stop: "HSL:1000201" };
  for (const said of ["Central Station, Helsinki", "Helsinki Central Station, Helsinki", "Helsinki Central Railway Station, Helsinki, Finland", "Central Railway Station, 00100 Helsinki", "Central Station Helsinki", "Central Station, Helsingfors", "Helsinki Central Station, Kluuvi, Helsinki"]) expect(await find(said), said).toMatchObject(station);
  expect(await find("Helsinki Airport, Vantaa")).toMatchObject({ is: "Lentoaseman asema, Vantaa (Helsinki Airport)" });
  expect(await find("Airport, Helsinki")).toMatchObject({ is: "Lentoaseman asema, Vantaa (Helsinki Airport)" });
  expect(await find("Aalto University, Espoo")).toMatchObject({ is: "Aalto-yliopiston metroasema, Espoo (Aalto University)" });
  expect(await find("University of Helsinki, Helsinki")).toMatchObject({ is: expect.stringContaining("(University of Helsinki)") });
  expect(await find("Railway Square, Helsinki")).toMatchObject({ is: "Rautatientori, Helsinki (Railway Square)" });
  // Not these: Espoo's station, another town's airport, and Aalto's building in Helsinki
  expect(JSON.stringify(await find("Central Station, Espoo").catch((e: Error) => e.message))).not.toContain("Päärautatieasema");
  expect(await refusal("Airport, Turku")).toContain("outside HSL's region");
  expect(JSON.stringify(await find("Aalto University, Helsinki").catch((e: Error) => e.message))).not.toContain("(Aalto University)");
});

test("a Swedish name is answered with the one on the signs, and in Swedish to somebody who speaks it", async () => {
  const { find } = await finder();
  expect(await find("Järnvägstorget")).toMatchObject({ is: "Rautatientori, Helsinki", stop: "HSL:1000003" });
  expect(await find("Järnvägstorget", "sv")).toMatchObject({ is: "Järnvägstorget, Helsingfors", stop: "HSL:1000003" });
  expect(await find("Centralstationen", "sv")).toMatchObject({ is: "Centralstationen, Helsingfors", stop: "HSL:1000201" });
});

test("a place that only looks like the one asked for is never taken", async () => {
  const { find, refusal, fake } = await finder();
  // The search gives Tampajanrinne in Kirkkonummi for it, and is 0.857 sure
  expect(await refusal("Tampere")).toContain('"Tampere" is outside HSL\'s region (Helsinki, Espoo');
  expect(await refusal("rautatieasema, Tampere")).toContain("https://matka.fintraffic.fi");
  // Known without asking anybody
  expect(fake.heard).toHaveLength(0);
  // Not a town that's known here, so all of Finland is asked
  expect(await refusal("Särkänniemi")).toContain('"Särkänniemi" is Särkänniemi, Tampere, outside HSL\'s region');
  expect(fake.heard.at(-1)!.query.has("boundary.polygon")).toBe(false);
  // Misspelt: what looks like it is offered, not taken. What doesn't isn't even offered
  expect(await find("Kampppi")).toEqual({ why: "Nothing has this name. These only look like it", choices: ["Kamppi, Helsinki"] });
  expect(await refusal("Xyzzy")).toContain('Nothing called "Xyzzy" was found');
  // A name that's in the region too is that one
  expect(await find("Puistola")).toMatchObject({ is: "Puistola, Tapulikaupunki, Helsinki" });
});

test("several with one name: the person chooses, and the choice can be given back", async () => {
  const { find, places } = await finder();
  expect(await find("Asematie 1")).toEqual({ why: "Several places have this name", choices: ["Asematie 1, Kauniainen", "Asematie 1, Vantaa"] });
  expect(await find("Asematie 1, Vantaa")).toMatchObject({ is: "Asematie 1, Vantaa" });
  expect(await find("Asematie 1, 02700 Kauniainen")).toMatchObject({ is: "Asematie 1, Kauniainen" });
  expect(await find("Asematie 1, 01300")).toMatchObject({ is: "Asematie 1, Vantaa" });
  expect(await find("Stationsvägen 1, Grankulla").catch((e: Error) => e.message)).toBeTruthy();
  const { refOf } = await import("../src/places.js");
  const unclear = await places.find("Asematie 1", "en");
  if (!("choices" in unclear)) return expect.unreachable();
  expect(await places.find(refOf(unclear.choices[1]!), "en")).toMatchObject({ place: { label: "Asematie 1, Vantaa", lat: 60.2924, lon: 25.0428 } });
  // A whole town is no place to go to
  expect(await find("Helsinki")).toMatchObject({ why: expect.stringContaining("whole town"), choices: ["Päärautatieasema, Helsinki (Helsinki Central Station)"] });
});

test("two shops in one part of town: the person chooses, and none is called the only one", async () => {
  const cafes = await finderOf([{ label: "Fazer Café Forum, Helsinki", at: [60.169, 24.9385] }, { label: "Fazer Café Kluuvikatu, Helsinki", at: [60.169, 24.9425] }]);
  expect(await cafes.find("Fazer")).toEqual({ why: "Several places have it in their name", choices: ["Fazer Café Forum, Helsinki", "Fazer Café Kluuvikatu, Helsinki"] });
  const kiosks = await finderOf([{ label: "R-kioski, Kaivokatu 1, Helsinki", at: [60.171, 24.941] }, { label: "R-kioski, Simonkatu 9, Helsinki", at: [60.17, 24.936] }]);
  expect(await kiosks.find("R-kioski")).toEqual({ why: "Several places have this name", choices: ["R-kioski, Kaivokatu 1, Helsinki", "R-kioski, Simonkatu 9, Helsinki"] });
  // It has the address of one of them only, so they can be one park with two entries: taken, and said
  const park = await finderOf([{ label: "Linnanmäki, Alppila, Helsinki", at: [60.1882, 24.9402] }, { label: "Linnanmäki, Tivolikuja 1, Helsinki", at: [60.1893, 24.9415] }]);
  expect(await park.find("Linnanmäki")).toEqual({ is: "Linnanmäki, Alppila, Helsinki", stop: undefined, kind: "venue", notes: ["Another one called that is 142 m from it: Linnanmäki, Tivolikuja 1, Helsinki."] });
  const both = await finderOf([{ label: "Fazer Café, Kluuvi, Helsinki", at: [60.169, 24.9385] }, { label: "Fazer Café, Kluuvi, Helsinki", at: [60.169, 24.9425] }]);
  expect(await both.find("Fazer")).toMatchObject({ notes: ['Nothing is called exactly "Fazer". Fazer Café, Kluuvi, Helsinki (place) was taken.', "Another one called that is 222 m from it: Fazer Café, Kluuvi, Helsinki."] });
});

test("what's in one building is one place, and the others in it are named", async () => {
  const { find } = await finderOf([{ label: "Keskustakirjasto Oodi, Töölönlahdenkatu 4, Helsinki", at: [60.174, 24.9381] }, { label: "Kahvila Oodi, Töölönlahdenkatu 4, Helsinki", at: [60.1742, 24.9384] }]);
  expect(await find("Oodi")).toEqual({ is: "Keskustakirjasto Oodi, Töölönlahdenkatu 4, Helsinki", stop: undefined, kind: "venue", notes: ['Nothing is called exactly "Oodi". Keskustakirjasto Oodi, Töölönlahdenkatu 4, Helsinki (place) was taken. Right beside it: Kahvila Oodi.'] });
  // Two staircases of a long house aren't two addresses
  const house = await finderOf([{ label: "Koivukuja 3 A, Vantaa", layer: "address", at: [60.32, 24.85] }, { label: "Koivukuja 3 F, Vantaa", layer: "address", at: [60.321, 24.851] }]);
  expect(await house.find("Koivukuja 3")).toMatchObject({ is: "Koivukuja 3 A, Vantaa" });
});

test("addresses: that house, and no number that nobody said", async () => {
  const { find, fake } = await finder();
  expect(await find("Mannerheimintie 10, 00100 Helsinki")).toEqual({ is: "Mannerheimintie 10, Helsinki", stop: undefined, kind: "address", notes: [] });
  // Which flat it is stays here
  expect(await find("Runeberginkatu 50 B 24, Helsinki, Finland")).toMatchObject({ is: "Runeberginkatu 50, Etu-Töölö, Helsinki" });
  expect(fake.heard.at(-1)!.query.get("text")).toBe("Runeberginkatu 50, Helsinki");
  expect(await find("Runeberginkatu")).toMatchObject({ why: expect.stringContaining("house number is missing") });
  expect(await find("Helsinki, Runeberginkatu 50")).toMatchObject({ why: expect.stringMatching(/^The town was said first/) });
  expect(await find("Helsinki, Runeberginkatu, 00100")).toMatchObject({ why: expect.stringContaining("house number is missing") });
  expect(await find("Mannerheimintie")).toMatchObject({ kind: "street", notes: [expect.stringContaining("No house number")] });
  expect(await find("Mannerheimintie 999")).toMatchObject({ why: expect.stringContaining("Nothing has this name") });
  expect(await find("Oodi")).toMatchObject({ is: expect.stringContaining("Oodi"), notes: [expect.stringContaining('Nothing is called exactly "Oodi"')] });
});

test("a postcode that isn't the address's own is told", async () => {
  const { find } = await finderOf([{ label: "Koivukuja 3, Vantaa", layer: "address", postcode: "01390", at: [60.32, 24.85] }]);
  expect(await find("Koivukuja 3, 00750")).toMatchObject({ is: "Koivukuja 3, Vantaa", notes: ["What was taken is in 01390 Vantaa, not in 00750. Check with the person."] });
  // With the town it's the right one, whatever the postcode
  expect(await find("Koivukuja 3, 00750 Vantaa")).toMatchObject({ is: "Koivukuja 3, Vantaa", notes: ["What was taken is in 01390 Vantaa, not in 00750."] });
  for (const said of ["Koivukuja 3, 01390", "Koivukuja 3, 01390 Vantaa", "Koivukuja 3"]) expect(await find(said), said).toMatchObject({ is: "Koivukuja 3, Vantaa", notes: [] });
  // A long street is in several: only its middle, which was taken, is in this one
  const street = await finderOf([{ label: "Mannerheimintie, Helsinki", layer: "street", postcode: "00100", at: [60.19, 24.91] }]);
  expect(await street.find("Mannerheimintie, 00270 Helsinki")).toMatchObject({ notes: [expect.stringContaining("the middle of the street was used"), "What was taken is in 00100 Helsinki, not in 00270."] });
});

test("a stop by its code or id, and coordinates", async () => {
  const { find, refusal, places } = await finder();
  expect(await find("H0017")).toMatchObject({ is: "Kamppi, Helsinki", stop: "HSL:1040601", kind: "stop" });
  expect(await find("h 1309")).toMatchObject({ is: "Töölöntori, Helsinki", stop: "HSL:1140127" });
  // Its neighbours in the search have codes that only look like it
  expect(await refusal("H9999")).toContain("There's no stop with the code H9999");
  expect(await find("HSL:1000102")).toMatchObject({ is: "Kampin metroasema", kind: "station" });
  expect(await refusal("HSL:1")).toContain("no stop or station with the id HSL:1");
  expect(await find("60.169, 24.9317")).toMatchObject({ is: "60.169,24.9317, near Kampinkuja 1, Helsinki" });
  expect(await refusal("24.9317, 60.169")).toContain("Give latitude first: 60.169,24.9317");
  expect(await refusal("61.4981,23.7731")).toContain("outside HSL's region");
  expect(isAround(60.4, 25.65)).toBe(false);
  // For departures the stops count, not the square between them
  expect(await places.find("Töölöntori", "en")).toMatchObject({ place: { kind: "street" }, notes: [] });
  expect(await places.find("Töölöntori", "en", true)).toMatchObject({ place: { kind: "stop" } });
});

test("saved places go by the person's name, in any of three languages, and nobody is asked", async () => {
  const { find, refusal, store, fake } = await finder();
  expect(await refusal("home")).toContain('No place is saved for "home". Ask the person for the address');
  store.addPlace({ name: "Koti", address: "Runeberginkatu 50, Helsinki", lat: 60.1804, lon: 24.9218 });
  store.addPlace({ name: "Mummola", address: "Asematie 1, Vantaa", lat: 60.2924, lon: 25.0428 });
  for (const said of ["Koti", "home", "my home", "hem", "HOME"]) expect(await find(said)).toMatchObject({ is: "Koti", kind: "saved" });
  expect(await find("mummola")).toMatchObject({ is: "Mummola" });
  expect(await refusal("the office")).toContain("Saved: Koti, Mummola");
  expect(fake.heard).toHaveLength(0);
});

test("a saved place is found by the name it was given, with or without 'my' and 'the'", async () => {
  const { find, refusal, store, fake } = await finder();
  const save = (name: string) => store.addPlace({ name, address: "Runeberginkatu 50, Helsinki", lat: 60.1804, lon: 24.9218 });
  save("My gym");
  save("Work");
  for (const said of ["My gym", "my gym", "gym", "the gym"]) expect(await find(said), said).toMatchObject({ is: "My gym", kind: "saved" });
  for (const said of ["the office", "the Work", "my work"]) expect(await find(said), said).toMatchObject({ is: "Work", kind: "saved" });
  // Two places: each by its own name
  save("Gym");
  expect(await find("My gym")).toMatchObject({ is: "My gym" });
  expect(await find("gym")).toMatchObject({ is: "Gym" });
  expect(await refusal("home")).toContain("Saved: My gym, Work, Gym");
  expect(fake.heard).toHaveLength(0);
});

test("a name can be a sign only", async () => {
  const { find, store } = await finder();
  for (const name of ["🏠", "❤️"]) store.addPlace({ name, address: "Runeberginkatu 50, Helsinki", lat: 60.1804, lon: 24.9218 });
  expect(store.places().map((p) => p.name)).toEqual(["🏠", "❤️"]);
  expect(await find("❤️")).toMatchObject({ is: "❤️", kind: "saved" });
  // None of them is meant
  await expect(find("🚲")).rejects.toThrow("Nothing called");
  // The same one again is still one place
  store.addPlace({ name: " 🏠 ", address: "Asematie 1, Vantaa", lat: 60.2924, lon: 25.0428 });
  expect(store.places().map((p) => p.address)).toEqual(["Runeberginkatu 50, Helsinki", "Asematie 1, Vantaa"]);
});

test("the same name again within a day asks nobody", async () => {
  const { find, fake, time } = await finder();
  await find("Kamppi");
  const asked = fake.heard.length;
  await find("Kamppi");
  expect(fake.heard).toHaveLength(asked);
  time.now += 25 * 3_600_000;
  await find("Kamppi");
  expect(fake.heard).toHaveLength(2 * asked);
});
