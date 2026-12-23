/** A person's computer: the built command, with a home folder of its own, an imitated Digitransit, and a browser that only writes down what it's told to open. */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client, type ClientOptions } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { openStore } from "../../src/files.js";
import { FakeDigitransit, KEY } from "../emulator/digitransit.js";
import { later, temporaryFolder, until } from "./setup.js";

export const COMMAND = resolve("dist/index.js");

export async function computer({ key = KEY }: { key?: string | undefined } = {}) {
  const fake = await new FakeDigitransit().start();
  later(() => fake.stop());
  const home = temporaryFolder();
  const folder = join(home, ".hsl-mcp-app");
  const [bin, log] = [join(home, "bin"), join(home, "opened.txt")];
  mkdirSync(bin);
  for (const name of ["open", "xdg-open"]) {
    writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${log}'\n`);
    chmodSync(join(bin, name), 0o755);
  }
  if (key) {
    mkdirSync(folder);
    const store = openStore(folder);
    store.setKey(key);
    store.close();
  }
  const env: Record<string, string> = {
    PATH: `${bin}:${process.env["PATH"]}`,
    HOME: home,
    TMPDIR: home,
    NODE_OPTIONS: `--import=${resolve("test/support/offline.mjs")}`,
    FAKE_DIGITRANSIT: fake.url,
  };
  const opened = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  const start = (args: string[] = []): ChildProcessWithoutNullStreams => {
    const child = spawn(process.execPath, [COMMAND, ...args], { env });
    later(() => child.kill("SIGKILL"));
    return child;
  };
  return {
    fake,
    home,
    folder,
    opened,
    start,
    /** As in a terminal, with what's typed there */
    run: (args: string[], typed = "") =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
        const child = start(args);
        let [stdout, stderr] = ["", ""];
        child.stdout.on("data", (d) => (stdout += d));
        child.stderr.on("data", (d) => (stderr += d));
        child.once("close", (code) => done({ code, stdout, stderr }));
        child.stdin.end(typed);
      }),
    async assistant(options?: ClientOptions): Promise<Client> {
      const client = new Client({ name: "test", version: "1" }, options);
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [COMMAND], env, stderr: "pipe" }));
      later(() => client.close().catch(() => undefined));
      return client;
    },
    /** The page that has opened, and its forms */
    async page() {
      const url = await until("a page to open", () => opened().at(-1));
      return {
        url,
        send: async (form: Record<string, string>) => (await fetch(url, { method: "POST", headers: { Origin: new URL(url).origin }, body: new URLSearchParams(form) })).text(),
      };
    },
  };
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const { content } = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
  return content[0]?.text ?? "";
}
