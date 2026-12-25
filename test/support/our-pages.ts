/** The pages for the key and the places, as both versions show them: every one of them once, in the order a person meets them. */
import { WORDS } from "../../src/page-words.js";
import { KEY, type FakeDigitransit } from "../emulator/digitransit.js";
import { field } from "./server.js";

type Language = "en" | "fi";
export interface Pages {
  fake: FakeDigitransit;
  get(query: string): Promise<Response>;
  send(form: Record<string, string>): Promise<Response>;
  see(res: Promise<Response>, title: string, options?: { technical?: boolean; words?: number }, status?: number): Promise<string>;
}

export const headers = (language: Language) => ({ "Accept-Language": language === "fi" ? "fi-FI,en;q=0.5" : "en-GB" });

export async function everyPage(language: Language, { fake, get, send, see }: Pages): Promise<void> {
  const w = WORDS[language];
  await see(get("show=key"), w.getKey);
  for (const [i, { title }] of w.steps.entries()) await see(get(`show=key&step=${i + 1}`), title);
  await see(get("show=key&step=5"), w.pasteKey);
  await see(send({ action: "key", key: "nonsense" }), w.pasteKey, {}, 400);
  await see(send({ action: "key", key: "a".repeat(32) }), w.pasteKey, {}, 400);
  fake.instead = () => ({ status: 503 });
  const later = await see(send({ action: "key", key: KEY }), w.pasteKey, {}, 400);
  if (!later.includes(w.keyLater.replaceAll("'", "&#39;"))) throw new Error("It should say that Digitransit didn't answer");
  fake.instead = () => undefined;
  // Copied with a line break
  await see(send({ action: "key", key: ` ${KEY.slice(0, 16)}\r\n${KEY.slice(16)} ` }), w.keyDone);
  await see(get("show=key"), w.keyIsThere);

  await see(get("show=places"), w.noneSaved);
  await see(get("show=add"), w.whatPlace);
  const [home = "", work = ""] = w.usual;
  await see(send({ action: "name", name: home }), w.whereIs(home));
  await see(send({ action: "look", name: home, address: "" }), w.whereIs(home), {}, 400);
  await see(send({ action: "look", name: home, address: "Nowhere at all 99" }), w.whereIs(home), {}, 400);
  await see(send({ action: "look", name: home, address: "Tampere" }), w.whereIs(home), {}, 400);
  const one = await see(send({ action: "look", name: home, address: "Mannerheimintie 10, Helsinki" }), w.isItThis);
  const values = (html: string) => Object.fromEntries(["name", "address", "lat", "lon", "stop"].map((n) => [n, field(html, n).replace(/&#(\d+);/g, (_, c: string) => String.fromCharCode(Number(c)))]));
  await see(send({ action: "save", ...values(one) }), w.saved(home));
  // Sent twice, or with another address: still one place
  await see(send({ action: "save", ...values(one) }), w.saved(home));
  // Without its number an address is kilometres long. It can be used, but only knowingly
  const street = await see(send({ action: "look", name: home, address: "Mannerheimintie, Helsinki" }), w.isItThis);
  if (!street.includes(w.middle) || !street.includes(`<button class="go">${w.addNumber}</button>`)) throw new Error("It should say that the number is missing");
  const typed = await see(send({ action: "name", name: home, address: field(street, "address") }), w.whereIs(home));
  if (field(typed, "address") !== "Mannerheimintie, Helsinki" && !typed.includes('value="Mannerheimintie, Helsinki"')) throw new Error("What was typed should still be there");
  const several = await see(send({ action: "look", name: work, address: "Asematie 1" }), w.whichOne);
  await see(send({ action: "save", ...values(several) }), w.saved(work));
  // Made up, not from our own page
  await see(send({ action: "save", name: work, address: "Elsewhere", lat: "0", lon: "0", stop: "" }), w.whatPlace);
  const all = await see(get("show=places"), w.yourPlaces);
  if (all.split('class="pick"').length !== 3) throw new Error("Two places were saved");
  const n = /show=places&#38;n=(\d+)/.exec(all)?.[1] ?? "";
  await see(get(`show=places&n=${n}`), home);
  await see(get("show=places&n=99"), w.yourPlaces);
  const left = await see(send({ action: "remove", n, name: home }), w.yourPlaces);
  if (left.split('class="pick"').length !== 2) throw new Error("One of the two places was deleted");

  // The key was taken back at Digitransit
  fake.key = "f".repeat(32);
  await see(send({ action: "look", name: home, address: "Aalto University" }), w.keyRefusedTitle);
  await see(get("show=key"), w.keyRefusedTitle);
  await see(get("show=delete"), w.deleteTitle);
  await see(send({ action: "forget" }), w.deleted);
  await see(get("show=places"), w.noneSaved);
  await see(send({ action: "look", name: home, address: "Kamppi" }), w.getKey);
}
