/** What's kept, in one SQLite database (database.ts): the key, the saved places, and when Digitransit refused. Nothing about journeys. */
import type { Box, Database } from "./database.js";
import type { Memory, Refusal } from "./digitransit/client.js";
import { nameKey } from "./places.js";

export interface NewPlace {
  /** What the person calls it */
  name: string;
  /** What it was understood as, for the page only */
  address: string;
  lat: number;
  lon: number;
  /** "HSL:1234567" when it's a stop */
  stop?: string | undefined;
}
export interface SavedPlace extends NewPlace {
  n: number;
}

export const MOST_PLACES = 30;

export class Store implements Memory {
  /** `box`: hides the key and the places. A person's own computer has none: who can read the file could read its key too. */
  constructor(
    private db: Database,
    private box?: Box,
  ) {
    db.run("CREATE TABLE IF NOT EXISTS kept (what TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
    db.run("CREATE TABLE IF NOT EXISTS places (n INTEGER PRIMARY KEY, place TEXT NOT NULL)");
  }

  whole<T>(work: () => T): T {
    return this.db.whole(work);
  }
  private hidden = (text: string): string => (this.box ? this.box.seal(text) : text);
  private open = (text: string): string | undefined => (this.box ? this.box.open(text) : text);

  private kept(what: string): string | undefined {
    return this.db.all("SELECT value FROM kept WHERE what = ?", what)[0]?.["value"] as string | undefined;
  }
  private keep(what: string, value: string | undefined): void {
    if (value === undefined) this.db.run("DELETE FROM kept WHERE what = ?", what);
    else this.db.run("INSERT OR REPLACE INTO kept VALUES (?, ?)", what, value);
  }

  key(): string | undefined {
    const sealed = this.kept("key");
    return sealed === undefined ? undefined : this.open(sealed);
  }
  /** A refusal was for the key that was there before. `since`: how many deletions there were when its check began. False, and it isn't kept, when there are more by now */
  setKey(key: string | undefined, since?: number): boolean {
    return this.db.whole(() => {
      if (since !== undefined && since !== this.deletions()) return false;
      this.keep("key", key === undefined ? undefined : this.hidden(key));
      this.keep("refusal", undefined);
      return true;
    });
  }

  refusal(): Refusal | undefined {
    const text = this.kept("refusal");
    return text === undefined ? undefined : (JSON.parse(text) as Refusal);
  }
  setRefusal(refusal: Refusal | undefined): void {
    this.keep("refusal", refusal && JSON.stringify(refusal));
  }

  places(): SavedPlace[] {
    return this.db.all("SELECT n, place FROM places ORDER BY n").flatMap(({ n, place }) => {
      const text = this.open(String(place));
      return text === undefined ? [] : [{ ...(JSON.parse(text) as NewPlace), n: Number(n) }];
    });
  }
  /** One name is one place: sent twice, or anew after moving, the last one counts. False when there's no room for more. */
  addPlace(place: NewPlace): boolean {
    return this.db.whole(() => {
      for (const { n, name } of this.places()) if (nameKey(name) === nameKey(place.name)) this.removePlace(n);
      if (this.places().length >= MOST_PLACES) return false;
      this.db.run("INSERT INTO places (place) VALUES (?)", this.hidden(JSON.stringify(place)));
      return true;
    });
  }
  removePlace(n: number): void {
    this.db.run("DELETE FROM places WHERE n = ?", n);
  }

  /** How many times everything was deleted. It's in the file, as another process can do it too */
  deletions(): number {
    return Number(this.kept("deletions") ?? 0);
  }
  forgetAll(): void {
    this.db.whole(() => {
      const deletions = this.deletions() + 1;
      this.db.run("DELETE FROM kept");
      this.keep("deletions", String(deletions));
      this.db.run("DELETE FROM places");
    });
    this.db.scrub();
  }
  close(): void {
    this.db.close();
  }
}
