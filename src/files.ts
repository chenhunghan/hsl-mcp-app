/**
 * What a person's own computer gives: one folder with a SQLite file.
 * Several processes use it at once, one for each assistant.
 */
import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Database } from "./database.js";
import { Store } from "./store.js";
import { Tell } from "./tell.js";

export const DIRECTORY_VARIABLE = "HSL_MCP_APP_DIR";
export const FILE = "data.sqlite";

/** Not imported at the top: older Node versions don't have it, and some that do print a warning when it loads. */
function sqlite(): typeof import("node:sqlite") {
  const warn = process.emitWarning;
  process.emitWarning = () => undefined;
  try {
    const found = process.getBuiltinModule?.("node:sqlite");
    if (found) return found;
  } finally {
    process.emitWarning = warn;
  }
  throw new Error(`It needs Node.js 22.19 or newer, and this is ${process.version}. Get the newest from https://nodejs.org.`);
}

/** The folder for everything this program keeps, readable by this user only. */
export function openFolder(): string {
  const folder = resolve(process.env[DIRECTORY_VARIABLE] ?? join(homedir(), ".hsl-mcp-app"));
  process.umask(0o077);
  mkdirSync(folder, { recursive: true });
  if (process.platform !== "win32") chmodSync(folder, 0o700);
  return folder;
}

/** The file isn't a database any more */
const isBroken = (err: unknown): boolean => [11, 26].includes(((err as { errcode?: number }).errcode ?? 0) & 0xff);

export class Damaged extends Tell {}

export function openStore(folder: string): Store {
  const db = new (sqlite().DatabaseSync)(join(folder, FILE));
  const database: Database = {
    all: (sql, ...values) => db.prepare(sql).all(...values) as Record<string, unknown>[],
    run: (sql, ...values) => Number(db.prepare(sql).run(...values).changes),
    whole(work) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // SQLite has already done it
        }
        throw err;
      }
    },
    scrub: () => db.exec("VACUUM"),
    close: () => db.close(),
  };
  try {
    // secure_delete and TRUNCATE: what was removed doesn't stay readable in the file or its journal
    db.exec("PRAGMA busy_timeout = 10000; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON; PRAGMA journal_mode = TRUNCATE");
    return new Store(database);
  } catch (err) {
    db.close();
    if (isBroken(err)) throw new Damaged("The file with the key and the saved places is damaged. Delete it with the command reset, and put them in again.");
    throw err;
  }
}
