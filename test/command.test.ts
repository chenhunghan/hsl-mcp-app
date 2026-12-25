/** The built command, as an assistant and a person use it. */
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { openStore } from "../src/files.js";
import { KEY } from "./emulator/digitransit.js";
import { call, computer } from "./support/computer.js";
import { onDisk, until } from "./support/setup.js";

const TRIP = { from: "Kamppi", to: "Aalto University", leave_at: "tomorrow 08:30" };

describe("the command", () => {
  test("gets its key and a place at its own page, and answers, all from an assistant", async () => {
    const pc = await computer({ key: "" });
    const client = await pc.assistant();
    expect(await call(client, "hsl_plan_journey", TRIP)).toContain("Use hsl_settings");
    expect(await call(client, "hsl_settings", { page: "key" })).toContain("A page has opened");
    const page = await pc.page();
    expect(await page.send({ action: "key", key: KEY })).toContain("Your key works");
    expect(await page.send({ action: "save", name: "Home", address: "Mannerheimintie 10, Helsinki", lat: "60.1705", lon: "24.9414", stop: "" })).toContain("Saved: Home");
    expect(await call(client, "hsl_plan_journey", { ...TRIP, from: "home" })).toMatch(/arrive at \d\d:\d\d/);
    if (process.platform !== "win32") {
      expect(statSync(pc.folder).mode & 0o777).toBe(0o700);
      for (const file of readdirSync(pc.folder)) expect(statSync(join(pc.folder, file)).mode & 0o077, file).toBe(0);
    }
    // The next assistant has it too
    expect(await call(await pc.assistant(), "hsl_places")).toContain('"Home"');
  });

  test("a refusal that one assistant met holds for the others too", async () => {
    const pc = await computer();
    const [one, two] = await Promise.all([pc.assistant(), pc.assistant()]);
    pc.fake.instead = () => ({ status: 403 });
    expect(await call(one, "hsl_disruptions")).toContain("status 403");
    expect(await call(two, "hsl_plan_journey", TRIP)).toContain("status 403");
    expect(pc.fake.heard).toHaveLength(1);
  });

  test("ends with its assistant, also while it waits for an answer, and says nothing outside MCP", async () => {
    const pc = await computer();
    const child = pc.start();
    const end = new Promise<number | null>((done) => child.once("exit", done));
    let [stdout, stderr] = ["", ""];
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const say = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    say({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    say({ method: "notifications/initialized" });
    await until("an answer", () => stdout.includes('"id":1'));
    pc.fake.instead = () => "never";
    say({ id: 2, method: "tools/call", params: { name: "hsl_disruptions", arguments: {} } });
    await until("a question", () => pc.fake.heard.length > 0);
    const from = Date.now();
    child.stdin.end();
    expect(await end).toBe(0);
    expect(Date.now() - from).toBeLessThan(3000);
    for (const line of stdout.trim().split("\n")) expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
    expect(stderr).toBe("");
  });

  test("settings in a terminal: opens the page, and ends when the person is done", async () => {
    const pc = await computer({ key: "" });
    const run = pc.run(["settings"]);
    const page = await pc.page();
    expect(page.url).toContain("show=key");
    await page.send({ action: "key", key: KEY });
    expect(await page.send({ action: "close" })).toContain("All set");
    expect(await run).toEqual({ code: 0, stderr: "", stdout: expect.stringMatching(/^A page has opened in your browser/) });
    expect(openStore(pc.folder).key()).toBe(KEY);
  });

  test("the probe takes a key only where nothing keeps or shows it", async () => {
    const pc = await computer({ key: "" });
    // It would stay in the terminal's history, or in a file
    expect(await pc.run(["probe", KEY])).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("It asks for the key itself") });
    expect(await pc.run(["probe"], `${KEY}\n`)).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("Run this in a terminal of your own") });
    expect(pc.fake.heard).toEqual([]);
    expect(existsSync(pc.folder)).toBe(false);
  });

  test("reset deletes everything, also a damaged file", async () => {
    const pc = await computer();
    const store = openStore(pc.folder);
    store.addPlace({ name: "Mummola", address: "Mannerheimintie 10, Helsinki", lat: 60.17, lon: 24.94 });
    store.close();
    expect(onDisk(pc.folder)).toMatch(/Mummola/);
    expect(await pc.run(["reset"])).toMatchObject({ code: 0, stdout: expect.stringContaining("are deleted from") });
    expect(onDisk(pc.folder)).not.toMatch(new RegExp(`Mummola|Mannerheimintie|${KEY}`));
    writeFileSync(join(pc.folder, "data.sqlite"), "x".repeat(8192));
    expect(await pc.run(["settings"])).toMatchObject({ code: 1, stderr: expect.stringContaining("is damaged. Delete it with the command reset") });
    expect(await pc.run(["reset"])).toMatchObject({ code: 0 });
    expect(existsSync(join(pc.folder, "data.sqlite"))).toBe(false);
  });

  test("what reset deleted stays deleted, also when an assistant's page was still checking a key", async () => {
    const pc = await computer({ key: "" });
    await call(await pc.assistant(), "hsl_settings", { page: "key" });
    const page = await pc.page();
    const kept = () => {
      const store = openStore(pc.folder);
      const key = store.key();
      store.close();
      return key;
    };
    // The first time, and once more: also a deletion after another one is seen
    for (let n = 0; n < 2; n++) {
      let answer = () => {};
      const slow = new Promise<void>((done) => (answer = done));
      const asked = pc.fake.asked("search").length;
      pc.fake.instead = async (h) => void (h.path.endsWith("/search") && (await slow));
      const checking = page.send({ action: "key", key: KEY });
      await until("the check's second question", () => pc.fake.asked("search").length > asked);
      expect(await pc.run(["reset"])).toMatchObject({ code: 0 });
      answer();
      expect(await checking).not.toContain("Your key works");
      expect(kept()).toBeUndefined();
    }
    expect(await page.send({ action: "key", key: KEY })).toContain("Your key works");
    expect(kept()).toBe(KEY);
  });

  test("an unknown word explains what there is, and touches nothing", async () => {
    const pc = await computer({ key: "" });
    expect(await pc.run(["setup"])).toMatchObject({ code: 1, stdout: expect.stringContaining("settings  put in your Digitransit key") });
    expect(existsSync(pc.folder)).toBe(false);
  });
});
