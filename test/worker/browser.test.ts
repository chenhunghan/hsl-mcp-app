/** The whole way in a real browser, as a person goes it. Each page is checked against WCAG 2.2 AA, and on a narrow screen. */
import { type Browser, type BrowserContextOptions, chromium, type Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Keeping } from "../../src/keeping.js";
import { LocalPages } from "../../src/local.js";
import { WORDS as SHARED } from "../../src/page-words.js";
import { PORTAL } from "../../src/pages.js";
import { send } from "../../src/digitransit/http.js";
import { WORDS } from "../../src/worker/words.js";
import { KEY } from "../emulator/digitransit.js";
import { OFFLINE, presses, wcagProblems } from "../support/browser.js";
import { call } from "../support/computer.js";
import { PIN, server } from "../support/server.js";
import { later, parts, until } from "../support/setup.js";

let browser: Browser;
beforeAll(async () => void (browser = await chromium.launch(OFFLINE)));
afterAll(() => browser?.close());

async function person(options: BrowserContextOptions) {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"], ...options });
  later(() => context.close());
  const errors: string[] = [];
  context.on("console", (m) => m.type() === "error" && !/status of 400/.test(m.text()) && errors.push(m.text()));
  // In the place of Digitransit's own page
  await context.route(`${PORTAL}**`, (route) => route.fulfill({ contentType: "text/html", body: "<h1>Portal</h1>" }));
  /** On the page with this heading, which everyone can use */
  const on = async (page: Page, title: string) => {
    await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor();
    const problems = await wcagProblems(page);
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 640 });
    const wide = (await page.evaluate("document.documentElement.scrollWidth")) as number;
    await page.setViewportSize(size);
    expect({ title, problems, wide }).toEqual({ title, problems: [], wide: 320 });
  };
  return { context, errors, on, page: await context.newPage() };
}
type Person = Awaited<ReturnType<typeof person>>;

/** From the first page about the key to a saved home, which is the same everywhere */
async function keyAndHome({ page, on, context }: Person, language: "en" | "fi") {
  const s = SHARED[language];
  await on(page, s.getKey);
  await page.getByRole("link", { name: s.start }).click();
  for (const { title } of s.steps) {
    await on(page, title);
    const [portal] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: s.openPortal }).click()]);
    await portal.getByRole("heading", { name: "Portal" }).waitFor();
    // Digitransit's page learns nothing about the one it was opened from
    expect(await portal.evaluate("[document.referrer, window.opener]")).toEqual(["", null]);
    await portal.close();
    await page.getByRole("link", { name: s.didIt }).click();
  }
  await on(page, s.pasteKey);
  await page.getByLabel(s.yourKey).fill("not a key");
  await page.keyboard.press("Enter");
  await page.getByText(s.keyWrong).waitFor();
  await on(page, s.pasteKey);
  // The cursor is in the field that was wrong
  await page.keyboard.type(KEY);
  await page.keyboard.press("Enter");
  await on(page, s.keyDone);
  await page.getByRole("link", { name: s.saveHome }).click();
  await on(page, s.whatPlace);
  await page.getByRole("button", { name: s.usual[0]! }).click();
  await on(page, s.whereIs(s.usual[0]!));
  await page.getByLabel(s.address).fill("Mannerheimintie 10, Helsinki");
  await page.keyboard.press("Enter");
  await on(page, s.isItThis);
  // No address of theirs stands in the browser's history
  expect(page.url()).not.toMatch(/Mannerheim/);
  await page.getByRole("button", { name: s.yes }).click();
  await on(page, s.saved(s.usual[0]!));
}

test.each([
  ["fi", "fi-FI", "dark"],
  ["en", "en-GB", "light"],
] as const)("on their own server, in %s: from its plain address to an assistant that finds the way", async (language, locale, colorScheme) => {
  const [w, s] = [WORDS[language], SHARED[language]];
  const at = await server();
  const who = await person({ locale, colorScheme });
  const { page, on, context, errors } = who;

  // All that the person ever types or keeps. The rest are the pages' own links and buttons
  const plainAddress = () => page.goto(`${at.origin}/`);
  await plainAddress();
  await on(page, w.enterPin);
  await page.getByLabel(w.pin).fill(PIN);
  await page.keyboard.press("Enter");
  await on(page, s.getKey);
  // Whoever stops here comes back to the same step
  await plainAddress();
  await keyAndHome(who, language);
  await page.getByRole("link", { name: w.connectOne }).click();

  await on(page, w.which);
  await page.getByRole("link", { name: "Claude" }).click();
  await on(page, w.copyAddress);
  await page.getByRole("link", { name: w.copy }).click();
  await on(page, w.addIn("Claude"));
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe(`${at.origin}/mcp`);

  let back = "";
  await context.route("https://claude.ai/**", (route) => {
    back = route.request().url();
    return route.fulfill({ body: "back" });
  });
  const app = await at.asking();
  await page.goto(at.origin + app.page);
  await on(page, w.letUse("Claude"));
  await page.getByLabel(w.pin).fill("0000");
  await page.keyboard.press("Enter");
  await page.getByText(w.wrongPin).waitFor();
  await on(page, w.letUse("Claude"));
  await page.keyboard.type(PIN);
  await page.keyboard.press("Enter");
  await page.waitForURL("https://claude.ai/**");
  const client = await at.assistant((await app.exchange(new URL(back).searchParams.get("code")!)).access_token);
  const home = await call(client, "hsl_plan_journey", { from: "Kamppi", to: s.usual[0]!, leave_at: "tomorrow 12:00" });
  expect(home).toMatch(/arrive at \d\d:\d\d/);
  expect(home).not.toMatch(/To: .*Mannerheimintie/);

  // The address that the assistant gives them to open
  await page.goto(/http\S+\/settings\S+/.exec(await call(client, "hsl_settings"))![0]);
  await on(page, s.yourPlaces);
  for (const more of await page.locator("summary").all()) await more.click();
  await on(page, s.yourPlaces);
  await plainAddress();
  await on(page, w.which);
  await page.getByRole("link", { name: w.settings }).click();
  await on(page, w.settings);
  await page.getByRole("link", { name: w.assistants }).click();
  await on(page, w.whoCan);
  expect(errors).toEqual([]);
});

test.each([["fi", "fi-FI"], ["en", "en-GB"]] as const)("sees at once that Digitransit is being asked, and that once, in %s", async (language, locale) => {
  const [w, s] = [WORDS[language], SHARED[language]];
  const at = await server();
  const { page, on, errors } = await person({ locale });
  const pressed = await presses(page);
  /** Presses the button twice, and Enter, while Digitransit doesn't answer yet */
  const threeTimes = async (button: string, shows: string) => {
    const { x, y } = (await page.getByRole("button", { name: button, exact: true }).boundingBox())!;
    let release = () => {};
    const held = new Promise<undefined>((done) => (release = () => done(undefined)));
    at.fake.instead = () => held;
    at.fake.heard = [];
    pressed.length = 0;
    for (let i = 0; i < 2; i++) await page.mouse.click(x + 9, y + 9);
    await page.keyboard.press("Enter");
    await until("three presses", () => pressed.length === 3);
    expect(pressed).toEqual([false, true, true].map((ignored) => ({ ignored, shows, says: shows })));
    await until("Digitransit to be asked", () => at.fake.heard.length > 0);
    release();
  };

  await page.goto(`${at.origin}/settings?show=key&step=5`);
  await page.getByLabel(w.pin).fill(PIN);
  await page.keyboard.press("Enter");
  await page.getByLabel(s.yourKey).fill(KEY);
  await threeTimes(s.checkKey, s.checkingKey);
  await on(page, s.keyDone);
  // Two questions for one check, one for each of its interfaces
  expect(at.fake.heard).toHaveLength(2);

  await page.getByRole("link", { name: s.saveHome }).click();
  await page.getByRole("button", { name: s.usual[0]! }).click();
  await page.getByLabel(s.address).fill("Mannerheimintie 10, Helsinki");
  await threeTimes(s.next, s.searching);
  await on(page, s.isItThis);
  expect(errors).toEqual([]);
});

test("on their own computer: the key, home, and done", async () => {
  const { fake, store, places } = await parts();
  store.setKey(undefined);
  const local = new LocalPages(new Keeping(store, places, send), () => undefined);
  later(() => local.close());
  const who = await person({ locale: "en-GB", colorScheme: "light" });
  await who.page.goto(await local.start("key"));
  await keyAndHome(who, "en");
  await who.page.getByRole("button", { name: "Done" }).click();
  await who.on(who.page, "All set");
  expect(store.key()).toBe(KEY);
  expect(store.places()).toMatchObject([{ name: "Home", address: expect.stringContaining("Mannerheimintie 10") }]);
  expect(fake.heard.length).toBeGreaterThan(0);
  expect(who.errors).toEqual([]);
});
