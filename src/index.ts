/**
 * The command. Without a word after it, it's an MCP server on stdio for the
 * assistant that started it. The others are for the person, in a terminal.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import packageJson from "../package.json" with { type: "json" };
import { Digitransit } from "./digitransit/client.js";
import { send } from "./digitransit/http.js";
import { Damaged, FILE, openFolder, openStore } from "./files.js";
import { askHidden } from "./hidden.js";
import { Keeping } from "./keeping.js";
import { LocalPages } from "./local.js";
import { Places } from "./places.js";
import { probe } from "./probe.js";
import { createServer } from "./server.js";
import { Tell } from "./tell.js";

const HELP = `${packageJson.name} ${packageJson.version}, unofficial

An assistant starts it without anything after its name. You can use:
  settings  put in your Digitransit key and save places, in your browser
  probe     for developers: show how Digitransit really answers. Asks for a key and keeps nothing
  reset     delete the key and the places
`;

const say = (line: string): void => void process.stdout.write(`${line}\n`);

function open() {
  const store = openStore(openFolder());
  const client = new Digitransit(store, send);
  const places = new Places(client, store);
  return { store, client, places, settings: new LocalPages(new Keeping(store, places, send)) };
}

function runServer(): void {
  // Standard output belongs to MCP, and nothing is logged anywhere
  for (const way of ["log", "info", "debug", "warn", "error"] as const) console[way] = () => undefined;
  const parts = open();
  // The assistant has gone
  const end = () => process.exit();
  process.stdin.once("end", end).once("close", end);
  process.stdout.once("error", end);
  serveStdio(() => createServer(parts));
}

async function main(command: string | undefined, more: string[]): Promise<void> {
  if (command === undefined) return runServer();
  switch (command) {
    case "settings": {
      const { settings, store } = open();
      const url = await settings.start(store.key() === undefined ? "key" : undefined);
      say(`A page has opened in your browser. If it hasn't, open this address on this computer:\n${url}\n\nPress "Done" there when you're ready, or Ctrl+C here.`);
      // The page's server doesn't keep the program running by itself
      const awake = setInterval(() => undefined, 60_000);
      await settings.ended();
      clearInterval(awake);
      await settings.close();
      store.close();
      break;
    }
    case "probe": {
      // It would stay in the terminal's history, where other programs can read it
      if (more.length) throw new Tell("Run it without anything after it. It asks for the key itself, and doesn't show it.");
      const key = await askHidden("Your Digitransit key (it isn't shown): ");
      if (!/^[\w-]{16,128}$/.test(key)) throw new Tell("That doesn't look like a key. Copy it whole from your profile at https://portal-api.digitransit.fi/ and run this again.");
      // What differs is a finding, not a failure of the command
      await probe(key, send, say);
      break;
    }
    case "reset": {
      const folder = openFolder();
      try {
        const store = openStore(folder);
        store.forgetAll();
        store.close();
      } catch (err) {
        if (!(err instanceof Damaged)) throw err;
        for (const file of [FILE, `${FILE}-journal`]) rmSync(join(folder, file), { force: true });
      }
      say(`The key and the places are deleted from ${folder}.`);
      break;
    }
    default:
      say(HELP);
      process.exitCode = ["help", "--help", "-h", "--version", "-v"].includes(command) ? 0 : 1;
  }
}

main(process.argv[2], process.argv.slice(3)).catch((err: unknown) => {
  // Its own words. The rest is a fault, and its text could say where somebody goes
  const known = err instanceof Tell || (err instanceof Error && err.constructor === Error && !("code" in err));
  process.stderr.write(`${known ? err.message : "Something in this program went wrong."}\n`);
  process.exit(1);
});
