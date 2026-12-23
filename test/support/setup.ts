import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { Digitransit, type Language } from "../../src/digitransit/client.js";
import { send } from "../../src/digitransit/http.js";
import { openStore } from "../../src/files.js";
import { Places } from "../../src/places.js";
import { createServer } from "../../src/server.js";
import type { Store } from "../../src/store.js";
import { FakeDigitransit, KEY } from "../emulator/digitransit.js";

const undo: (() => unknown)[] = [];
/** Runs after the test, the latest first. */
export const later = (fn: () => unknown): void => void undo.push(fn);
afterEach(async () => {
  for (const fn of undo.splice(0).reverse()) await fn();
});

export function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "hsl-test-"));
  later(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return folder;
}

/** An imitated Digitransit that this process's requests are led to */
export async function fakeDigitransit(): Promise<FakeDigitransit> {
  const fake = await new FakeDigitransit().start();
  process.env["FAKE_DIGITRANSIT"] = fake.url;
  later(() => {
    delete process.env["FAKE_DIGITRANSIT"];
    fake.stop();
  });
  return fake;
}

/** Wednesday 23 December 2026, 16:52:51 in Helsinki: when the real service was asked */
export const THEN = 1_798_037_571_000;
export const helsinki = (local: string, offset = "+02:00"): number => Date.parse(`${local}:00${offset}`);

/** The parts as both versions put them together, with a clock that stands still */
export async function parts(now = THEN): Promise<{ fake: FakeDigitransit; store: Store; client: Digitransit; places: Places; time: { now: number } }> {
  const fake = await fakeDigitransit();
  const time = { now };
  fake.now = () => time.now;
  const store = openStore(temporaryFolder());
  later(() => store.close());
  store.setKey(KEY);
  const client = new Digitransit(store, send, { now: () => time.now, gapMs: 0 });
  return { fake, store, client, places: new Places(client, store, () => time.now), time };
}

/** The tools, called as an assistant calls them */
export async function assistant(now = THEN) {
  const all = await parts(now);
  const [here, there] = InMemoryTransport.createLinkedPair();
  const settings = { does: "Opens the page.", tell: async (page: string) => `The page about ${page} is open.` };
  await createServer({ ...all, settings, now: () => all.time.now }).connect(there);
  const mcp = new Client({ name: "test", version: "1.0.0" });
  await mcp.connect(here);
  later(() => mcp.close());
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> => {
    const { content, isError } = (await mcp.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: content.map((c) => c.text).join("\n"), isError: isError === true };
  };
  return { ...all, mcp, call };
}
export type { Language };

/** Everything on the disk, as text */
export const onDisk = (folder: string): string =>
  readdirSync(folder, { recursive: true, encoding: "utf8", withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), "latin1"))
    .join("\n");

/** Waits until something is true, however long this computer needs. */
export async function until<T>(what: string, look: () => T | Promise<T>, ms = 40_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error(`Waited in vain: ${what}`);
}
