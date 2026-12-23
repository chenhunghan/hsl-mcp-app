import { probe } from "./probe.js";
import { askHidden } from "./hidden.js";
import { send } from "./digitransit/http.js";
import { Tell } from "./tell.js";

const say = (line: string): void => void process.stdout.write(`${line}\n`);

async function main([command, ...more]: string[]): Promise<void> {
  if (command !== "probe") {
    say("So far there's only one command: probe");
    process.exitCode = 1;
    return;
  }
  if (more.length) throw new Tell("Run it without anything after it. It asks for the key itself, and doesn't show it.");
  const key = await askHidden("Your Digitransit key (it isn't shown): ");
  if (!/^[\w-]{16,128}$/.test(key)) throw new Tell("That doesn't look like a key. Copy it whole from your profile at https://portal-api.digitransit.fi/ and run this again.");
  // What differs is a finding, not a failure of the command
  await probe(key, send, say);
}

main(process.argv.slice(2)).catch((err: unknown) => {
  process.stderr.write(`${err instanceof Tell ? err.message : "Something in this program went wrong."}\n`);
  process.exitCode = 1;
});
