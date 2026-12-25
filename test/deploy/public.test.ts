/** What the Deploy to Cloudflare button, the releases and people's copies read. */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parse } from "../../scripts/merge-wrangler.mjs";
import { PORTAL } from "../../src/pages.js";
import { WORDS as SHARED } from "../../src/page-words.js";
import { TOWNS } from "../../src/region.js";
import { LIMITS } from "../../src/worker/vault.js";
import { WORDS } from "../../src/worker/words.js";

const read = (path: string) => readFileSync(path, "utf8");
const NAME = "hsl-mcp-app";
const wrangler = parse(read("wrangler.jsonc"));
const pkg = JSON.parse(read("package.json"));

describe("the Deploy to Cloudflare button", () => {
  test("asks for OWNER_PIN only, prefills nothing, and says what each field is", () => {
    const asked = read(".dev.vars.example").split("\n").filter((l) => /^\s*[A-Z_]+\s*=/.test(l));
    expect(asked).toEqual(["OWNER_PIN="]);
    expect(Object.keys(pkg.cloudflare.bindings).sort()).toEqual(["OAUTH_KV", "OWNER_PIN"]);
    expect(pkg.cloudflare.bindings.OWNER_PIN.description).toContain(`at least ${LIMITS.leastPin} characters`);
    expect(LIMITS.leastPin).toBeLessThanOrEqual(6);
    expect(wrangler.vars).toBeUndefined();
  });

  // Never change these: a copy would lose its key and places, or not deploy any more
  test("makes the storage under the names that copies have", () => {
    expect(wrangler.kv_namespaces).toEqual([{ binding: "OAUTH_KV" }]);
    expect(wrangler.durable_objects.bindings).toEqual([{ name: "HSL", class_name: "HslServer" }]);
    expect(wrangler.migrations).toEqual([{ tag: "v1", new_sqlite_classes: ["HslServer"] }]);
  });

  test("sends requests to Digitransit from Finland", () => {
    expect(wrangler.placement).toEqual({ mode: "targeted", region: "gcp:europe-north1" });
  });

  test("gives an address, and keeps no logs", () => {
    expect(wrangler.workers_dev).toBe(true);
    expect(wrangler.observability).toEqual({ enabled: false, logs: { enabled: false, invocation_logs: false } });
    expect(wrangler.upload_source_maps).toBe(false);
  });

  test("runs no build of its own: Cloudflare runs a script named build before each deploy", () => {
    expect(pkg.scripts.build).toBeUndefined();
    expect(pkg.scripts.deploy).toMatch(/^node scripts\/update-bootstrap\.mjs && wrangler deploy /);
  });
});

describe("releases", () => {
  const config = JSON.parse(read("release-please-config.json"));

  test("are tagged as the update workflow looks for them", () => {
    expect(pkg.name).toBe(NAME);
    expect(config["release-type"]).toBe("node");
    expect(Object.keys(config.packages)).toEqual(["."]);
    expect(config["include-component-in-tag"]).not.toBe(false);
    expect(read(`docs/update-${NAME}.yml`)).toContain(`refs/tags/${NAME}-v$1`);
    expect(JSON.parse(read(".release-please-manifest.json"))).toEqual({ ".": pkg.version });
  });

  // People's copies have no .github/ of this repository
  test.skipIf(!existsSync(".github/workflows/release-please.yml"))("are made only here, and not published to npm", () => {
    const workflow = read(".github/workflows/release-please.yml");
    expect(workflow).toContain(`if: github.repository == 'chenhunghan/${NAME}'`);
    expect(workflow).not.toContain("npm publish");
    expect(pkg.private).toBe(true);
  });

  test.skipIf(!existsSync(".github/workflows/release-please.yml"))("tell the MCP registry about a release, and run nothing there but its tool", () => {
    const [before, registry] = read(".github/workflows/release-please.yml").split(/^  registry:$/m) as [string, string];
    expect(before).not.toContain("id-token");
    expect(registry).toContain(`if: github.repository == 'chenhunghan/${NAME}' && needs.release-please.outputs.release_created == 'true'\n`);
    expect(registry).toContain("ref: ${{ needs.release-please.outputs.tag_name }}\n");
    expect(registry).toContain("permissions:\n      contents: read\n      id-token: write\n    steps:");
    expect(registry).toMatch(/\b[0-9a-f]{64} .*sha256sum --check/);
    expect(registry).not.toMatch(/secrets\.|\bnpx\b|\bnpm\b/);
  });
});

describe("server.json, for the MCP registry", () => {
  const server = JSON.parse(read("server.json"));
  const config = JSON.parse(read("release-please-config.json"));

  test("gets every release's version", () => {
    expect(server.name).toBe(`io.github.chenhunghan/${pkg.name}`);
    expect(server.version).toBe(pkg.version);
    expect(config.packages["."]["extra-files"]).toEqual([{ type: "json", path: "server.json", jsonpath: "$.version" }]);
  });

  // It isn't on npm, and an address would look like a server that anyone can connect to
  test("says that it's unofficial and run by each person, and leads only to the README", () => {
    expect(server.title).toMatch(/\(unofficial, self-hosted\)$/);
    expect(server.description).toMatch(/^Unofficial: .*You run it yourself\.$/);
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.websiteUrl).toBe(`https://github.com/chenhunghan/${pkg.name}#readme`);
    expect(server.packages ?? server.remotes).toBeUndefined();
  });
});

describe("README.md", () => {
  const text = read("README.md");
  const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);

  test("says before how to get it that it's unofficial, where it works, and what wasn't tried", () => {
    expect(text.slice(0, text.indexOf("\n## "))).toContain("**Unofficial.** It isn't made by, connected to or approved by HSL (Helsinki Region Transport) or Digitransit.");
    const before = text.slice(0, text.indexOf("deploy.workers.cloudflare.com"));
    for (const said of [...TOWNS.map(([name]) => name), "Not tried yet", PORTAL.slice(0, -1)]) expect(before).toContain(said);
  });

  test("credits what isn't its own", () => {
    for (const said of ["https://creativecommons.org/licenses/by/4.0/", "https://opendatacommons.org/licenses/odbl/", "OpenStreetMap"]) expect(text).toContain(said);
  });

  test("has the button for this repository, and links only to what's there", () => {
    expect(links).toContain(`https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/${NAME}`);
    const headings = [...text.matchAll(/^#+ (.+)$/gm)].map((m) => `#${m[1]!.toLowerCase().replace(/[^\p{L}\d -]/gu, "").replaceAll(" ", "-")}`);
    for (const link of links.filter((l) => !l.startsWith("https://"))) expect(link.startsWith("#") ? headings.includes(link) : existsSync(link), link).toBe(true);
  });

  test("needs nobody to type more than their server's plain address", () => {
    expect(text).toContain(`https://${NAME}.<you>.workers.dev\``);
    expect(text).not.toMatch(/workers\.dev\/|`\/\w/);
  });

  test("names the pages and buttons as they are", () => {
    for (const name of [WORDS.en.settings, WORDS.en.updates, SHARED.en.key, SHARED.en.deleteAll]) expect(text).toContain(`**${name}**`);
    expect(text).toMatch(new RegExp(`OWNER_PIN\\*\\*.*at least ${LIMITS.leastPin} characters`));
    // Until the name on npm is ours, anyone could take it
    expect(text).not.toMatch(/npx (-y )?hsl/);
  });
});
