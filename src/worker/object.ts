/**
 * The one object that does everything: it keeps the key and the places, asks
 * Digitransit one thing at a time, and answers the assistants. There's one named
 * "owner", and a second one, "keyring", that only keeps the server's own key.
 */
import { DurableObject } from "cloudflare:workers";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Database } from "../database.js";
import { Digitransit, type Language } from "../digitransit/client.js";
import { type Found, type Keeper, Keeping, type KeyAnswer, type KeyState, type Listed } from "../keeping.js";
import { Places } from "../places.js";
import { createServer, type WayToSettings } from "../server.js";
import { type NewPlace, Store } from "../store.js";
import { type Env, keysOf, newKey } from "./env.js";
import { type Relay, relayed, through, throughStream } from "./relay.js";
import { type Connecting, Vault } from "./vault.js";

/** Which assistant asks, added by index.ts once the sign-in was checked */
export const GRANT = "X-Connected";

/** The SDK's own logger writes to the console */
const QUIET = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

export function databaseOf(storage: DurableObjectStorage): Database {
  const all: Database["all"] = (sql, ...values) => storage.sql.exec(sql, ...values).toArray();
  return {
    all,
    run(sql, ...values) {
      all(sql, ...values);
      return Number(all("SELECT changes() AS n")[0]?.["n"]);
    },
    whole: (work) => storage.transactionSync(work),
    // Cloudflare keeps what was deleted for up to 30 days, to be able to restore it. Nothing here can shorten that
    scrub: () => undefined,
    close: () => undefined,
  };
}

const settingsAt = (origin: string): WayToSettings => ({
  does: "Gives the address of this server's own page, where the person puts in their free Digitransit key and saves places.",
  tell: async (show) =>
    `The person opens this address, on any device: ${origin}/settings?show=${show}\nThey enter the PIN of this server there. The page then ${show === "key" ? "explains how to get the free key, and takes it" : "lets them save and delete places"}. Then ask again. Never ask for the PIN or the key in the chat.`,
});

interface Parts {
  store: Store;
  vault: Vault;
  client: Digitransit;
  places: Places;
  keeping: Keeping;
}

export class HslServer extends DurableObject<Env> implements Keeper {
  private parts: Promise<Parts> | undefined;

  /** Only asked of the object "keyring". */
  madeKey(): string {
    const database = databaseOf(this.ctx.storage);
    database.run("CREATE TABLE IF NOT EXISTS made (one INTEGER PRIMARY KEY CHECK (one = 1), key TEXT NOT NULL)");
    database.run("INSERT OR IGNORE INTO made VALUES (1, ?)", newKey());
    return String(database.all("SELECT key FROM made")[0]?.["key"]);
  }

  private open(): Promise<Parts> {
    this.parts ??= keysOf(this.env).then((keys) => {
      const database = databaseOf(this.ctx.storage);
      const store = new Store(database, keys.box("kept"));
      const client = new Digitransit(store, relayed);
      const places = new Places(client, store);
      return { store, client, places, keeping: new Keeping(store, places, relayed), vault: new Vault(database, keys, this.env.OWNER_PIN) };
    });
    this.parts.catch(() => (this.parts = undefined));
    return this.parts;
  }

  /** An assistant's request, already checked by index.ts. */
  answer(request: Request, relay: Relay): Promise<Response> {
    return throughStream(relay, () => this.fetch(request));
  }
  /** Also called by the version before, while an update is under way. */
  override async fetch(request: Request): Promise<Response> {
    const { vault, store, client, places } = await this.open();
    if (vault.isDisconnected(request.headers.get(GRANT) ?? "")) return new Response(null, { status: 401 });
    const settings = settingsAt(new URL(request.url).origin);
    return createMcpHandler(() => createServer({ store, client, places, settings }), { logger: QUIET }).fetch(request);
  }

  // For the pages: who comes in

  async checkPin(typed: string, address: string) {
    return (await this.open()).vault.checkPin(typed, address);
  }
  async allow(...limits: Parameters<Vault["allow"]>) {
    return (await this.open()).vault.allow(...limits);
  }
  async settingsRound() {
    return (await this.open()).vault.settingsRound();
  }
  async closeSettings() {
    (await this.open()).vault.closeSettings();
  }
  async connecting(what: Connecting) {
    return (await this.open()).vault.connecting(what);
  }
  async connection(id: string, browser: string) {
    return (await this.open()).vault.connection(id, browser);
  }
  async connected(id: string) {
    return (await this.open()).vault.connected(id);
  }
  async disconnect(grant: string) {
    (await this.open()).vault.disconnect(grant);
  }
  async areDisconnected(grants: string[]) {
    const { vault } = await this.open();
    return grants.map(vault.isDisconnected);
  }

  // For the pages: what's kept

  async key(): Promise<KeyState> {
    return (await this.open()).keeping.key();
  }
  async tryKey(typed: string, relay?: Relay): Promise<KeyAnswer> {
    const { keeping } = await this.open();
    return through(relay, () => keeping.tryKey(typed));
  }
  async list(): Promise<Listed[]> {
    return (await this.open()).keeping.list();
  }
  async look(name: string, address: string, language: Language, relay?: Relay): Promise<Found> {
    const { keeping } = await this.open();
    return through(relay, () => keeping.look(name, address, language));
  }
  async save(place: NewPlace): Promise<boolean> {
    return (await this.open()).keeping.save(place);
  }
  async remove(n: number, name: string): Promise<void> {
    return (await this.open()).keeping.remove(n, name);
  }
  async forgetAll(): Promise<void> {
    return (await this.open()).keeping.forgetAll();
  }
}
