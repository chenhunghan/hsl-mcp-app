import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

export const WORKER = resolve(".wrangler/test-bundle");

/** The command as people run it, built once for the tests that start it. Nothing is uploaded. */
export default function build(): void {
  execFileSync(process.execPath, ["scripts/build.mjs"], { stdio: ["ignore", "ignore", "inherit"] });
}
