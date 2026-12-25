/** What the pages do with the key and the saved places. The same on a person's own computer and on Cloudflare. */
import { Digitransit, type Language, NoKey, Refused } from "./digitransit/client.js";
import { searchStops } from "./digitransit/geocoding.js";
import { HELLO } from "./digitransit/queries.js";
import type { Send } from "./digitransit/send.js";
import { nameKey, type Places } from "./places.js";
import type { NewPlace, Store } from "./store.js";
import { NotFound, Outside, Tell } from "./tell.js";

export interface KeyState {
  /** Undefined when there's none; false when Digitransit didn't accept it the last time */
  works: boolean | undefined;
}
export interface Listed {
  n: number;
  name: string;
  address: string;
}
export type Found = { places: NewPlace[] } | { problem: "nothing" | "outside" | "key" | "later" };
export type KeyAnswer = "works" | "wrong" | "later";

/** What the pages need. On Cloudflare the object answers, elsewhere this class itself */
export interface Keeper {
  key(): Promise<KeyState>;
  tryKey(typed: string): Promise<KeyAnswer>;
  list(): Promise<Listed[]>;
  look(name: string, address: string, language: Language): Promise<Found>;
  /** False when there's no room for another */
  save(place: NewPlace): Promise<boolean>;
  /** With its name: a page that was left open can have a number that's another place's by now */
  remove(n: number, name: string): Promise<void>;
  forgetAll(): Promise<void>;
}

export class Keeping implements Keeper {
  /** How many times everything was deleted */
  private deletions = 0;

  constructor(
    private store: Store,
    private places: Places,
    private send: Send,
  ) {}

  async key(): Promise<KeyState> {
    return { works: this.store.key() === undefined ? undefined : this.store.refusal()?.status !== 401 };
  }

  /** Asks both interfaces something small with it, and keeps it only if they answer: a key can be for one of them only. */
  async tryKey(typed: string): Promise<KeyAnswer> {
    const key = typed.replace(/\s/g, "");
    if (!/^[\w-]{16,128}$/.test(key)) return "wrong";
    const { deletions } = this;
    let refused: number | undefined;
    const client = new Digitransit({ key: () => key, refusal: () => undefined, setRefusal: (to) => (refused = to?.status) }, this.send);
    try {
      await client.graph(HELLO, {});
      await searchStops(client, "Kamppi", "fi");
    } catch (err) {
      if (!(err instanceof Tell)) throw err;
      return refused === 401 ? "wrong" : "later";
    }
    // The answers can take a while, and everything may have been deleted meanwhile
    if (this.deletions !== deletions) return "later";
    this.store.setKey(key);
    return "works";
  }

  async list(): Promise<Listed[]> {
    return this.store.places().map(({ n, name, address }) => ({ n, name, address }));
  }

  /** What an address was understood as: the person says whether it's right. */
  async look(name: string, address: string, language: Language): Promise<Found> {
    try {
      const found = await this.places.find(address, language);
      const all = "place" in found ? [found.place] : found.choices;
      return { places: all.map((p) => ({ name, address: p.label, lat: p.lat, lon: p.lon, stop: p.stop })) };
    } catch (err) {
      if (!(err instanceof Tell)) throw err;
      return { problem: err instanceof Outside ? "outside" : err instanceof NotFound ? "nothing" : err instanceof NoKey || (err instanceof Refused && err.refusal.status === 401) ? "key" : "later" };
    }
  }

  async save(place: NewPlace): Promise<boolean> {
    return this.store.addPlace(place);
  }
  async remove(n: number, name: string): Promise<void> {
    if (this.store.places().some((p) => p.n === n && nameKey(p.name) === nameKey(name))) this.store.removePlace(n);
  }
  async forgetAll(): Promise<void> {
    this.deletions++;
    this.store.forgetAll();
  }
}
