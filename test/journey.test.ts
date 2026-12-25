/** What a person hears about a journey: the one HSL's page would show, said so that it can't be misread. */
import { expect, test } from "vitest";
import { inOrder, worthwhile } from "../src/digitransit/planner.js";
import type { ItineraryInfo } from "../src/digitransit/queries.js";
import { type Alert, CHRISTMAS } from "./emulator/digitransit.js";
import { assistant, helsinki, THEN } from "./support/setup.js";

const options = (text: string): string[] => text.split("\n").filter((l) => l.startsWith("Option "));
const HOUR = 3_600_000;

test("an answer in full", async () => {
  const { call, fake } = await assistant();
  fake.alerts = [CHRISTMAS(THEN)];
  const { text, isError } = await call("hsl_plan_journey", { from: "Töölöntori", to: "Helsinki Airport", arrive_by: "tomorrow 08:30" });
  expect(isError).toBe(false);
  expect(text).toMatchInlineSnapshot(`
    "It's now Wed 23 Dec 2026, 16:52 in Helsinki.
    From: Töölöntori, Taka-Töölö, Helsinki (street)
    To: Lentoaseman asema, Vantaa (Helsinki Airport) (station)
    Asked for: arrive by Thu 24 Dec 2026, 08:30
    Note: all times are from the timetable, there's no live data for them yet.

    Option 1: Thu 24 Dec 2026. Start walking at 07:35, bus 400 leaves Töölöntori at 07:36, arrive at 08:26. 51 min, 1 change, 380 m on foot. Ticket ABC, 4.50 € for an adult.
    - 07:35 walk 10 m (1 min) to Töölöntori
    - 07:36 bus 400 towards Vantaankoski via Martinlaakso as. from Töölöntori (stop H1309). Get off at Martinlaakson asema at 08:00, 22 stops.
    - 08:00 walk 130 m (2 min) to Martinlaakso
    - 08:08 train P towards Lentoasema-Tikkurila from Martinlaakso (V0176, platform 1). Get off at Lentoasema at 08:21, 5 stops.
    - 08:21 walk 250 m (5 min) to the destination, arrive at 08:26

    Option 2: Thu 24 Dec 2026. Start walking at 07:34, bus 69 leaves Töölöntori at 07:35, arrive at 08:23. 49 min, 1 change, 470 m on foot. Ticket ABC, 4.50 € for an adult.
    - 07:34 walk 10 m (1 min) to Töölöntori
    - 07:35 bus 69 towards Malmi from Töölöntori (stop H1309). Get off at Pasila at 07:47, 7 stops.
    - 07:47 walk 210 m (3 min) to Pasila
    - 07:55 train I towards Tikkurila-Lentoasema from Pasila (H0092, platform 2). Get off at Lentoasema at 08:18, 7 stops.
    - 08:18 walk 250 m (5 min) to the destination, arrive at 08:23

    Option 3: Thu 24 Dec 2026. Start walking at 07:27, train I leaves Helsinki at 07:50, arrive at 08:23. 56 min, no changes, 1.9 km on foot. Ticket ABC, 4.50 € for an adult.
    - 07:27 walk 1.6 km (23 min) to Helsinki
    - 07:50 train I towards Tikkurila-Lentoasema from Helsinki (H0063, platform 5). Get off at Lentoasema at 08:18, 7 stops.
    - 08:18 walk 250 m (5 min) to the destination, arrive at 08:23

    HSL's notice for all options: (HSL gives this only in Finnish; translate it) Joulunpyhinä 24.–26.12. liikennöidään poikkeusaikatauluin. Katso aikataulut Reittioppaasta. (until Sun 27 Dec 2026, 10:52)
    Tell the person the lines, stops and times exactly as they are here.
    The same search in HSL's Journey Planner, to check: https://reittiopas.hsl.fi/en/reitti/T%C3%B6%C3%B6l%C3%B6ntori%2C%20Taka-T%C3%B6%C3%B6l%C3%B6%2C%20Helsinki%3A%3A60.1797%2C24.9225/Lentoaseman%20asema%2C%20Vantaa%20%28Helsinki%20Airport%29%2A%2AHSL%3A4000002%3A%3A60.3157%2C24.9681?time=1798093800&arriveBy=true
    Source: © Digitransit, CC BY 4.0, received Wed 23 Dec 2026, 16:52."
  `);
  expect(Buffer.byteLength(text)).toBeLessThan(2600);
});

test("the options are in the order of HSL's page, whatever the planner's is", async () => {
  const { call } = await assistant();
  // This trip was compared with HSL's page on 23 December 2026: these five, in this order
  const { text } = await call("hsl_plan_journey", { from: "60.1797,24.9225", to: "60.3163,24.9683", arrive_by: "2026-12-24 08:30", options: 5 });
  const times = options(text).map((l) => [/(?:at|walking at) (\d\d:\d\d)/.exec(l)?.[1], /arrive at (\d\d:\d\d)/.exec(l)?.[1]].join("-"));
  expect(times).toEqual(["07:35-08:26", "07:34-08:23", "07:27-08:23", "07:13-08:13", "07:21-08:08"]);
  // Leaving now, the one that's there first comes first
  const now = await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto-yliopisto" });
  expect(options(now.text).map((l) => /arrive at (\d\d:\d\d)/.exec(l)?.[1])).toEqual(["17:03", "17:06", "17:10"]);
});

test("a journey that another one beats in every way isn't shown", () => {
  const one = (start: string, end: string, changes: number, walk: number) => ({ start: `2026-12-24T${start}:00+02:00`, end: `2026-12-24T${end}:00+02:00`, numberOfTransfers: changes, walkDistance: walk, legs: [] }) as ItineraryInfo;
  const [good, beaten, lessWalking, same] = [one("08:00", "08:30", 1, 300), one("07:55", "08:30", 1, 310), one("07:50", "08:31", 1, 100), one("08:00", "08:30", 1, 300)];
  expect(worthwhile([good, beaten, lessWalking, same])).toEqual([good, lessWalking, same]);
  const [first, second] = [one("07:34", "08:23", 1, 465), one("07:27", "08:23", 0, 1868)];
  expect(inOrder([good, first, second, lessWalking], true)).toEqual([lessWalking, good, first, second]);
  expect(inOrder([good, first, second], false)).toEqual([first, second, good]);
});

test("asks HSL's planner what HSL's page asks it", async () => {
  const { call, fake } = await assistant();
  await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto-yliopisto", leave_at: "18:00", options: 1 });
  const [asked] = fake.asked("HslMcpPlan");
  expect(asked!.variables).toMatchObject({
    from: { label: "Kampin metroasema, Helsinki", location: { stopLocation: { stopLocationId: "HSL:1000102" } } },
    when: { earliestDeparture: "2026-12-23T18:00:00+02:00" },
    walkSpeed: 1.28,
    walkReluctance: 1.8,
    walkBoardCost: 120,
    transferCost: 180,
    transferSlack: "PT90S",
    wheelchair: false,
    first: 5,
  });
  await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto-yliopisto", prefer: "less_walking", step_free: true });
  expect(fake.asked("HslMcpPlan").at(-1)!.variables).toMatchObject({ walkReluctance: 5, wheelchair: true });
  await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto-yliopisto", prefer: "fewer_changes" });
  expect(fake.asked("HslMcpPlan").at(-1)!.variables).toMatchObject({ transferCost: 1600 });
});

test("live times are told apart from the timetable, and move what comes after them", async () => {
  const { call, fake } = await assistant();
  fake.late["M1"] = 240;
  fake.late["M1 16:36"] = 240;
  fake.late["M2"] = undefined;
  const { text } = await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University", options: 5 });
  expect(text).toContain("- 16:56 metro M1 towards Kivenlahti via Tapiola from Kamppi (stop H0016) [live, 4 min late, timetable 16:52]. Get off at Aalto-yliopisto at 17:06, 5 stops.");
  expect(text).toContain("- 16:56 metro M2 towards Tapiola from Kamppi (stop H0016) [timetable]. Get off at Aalto-yliopisto at 17:06");
  expect(options(text)[0]).toContain("arrive at 17:06");
  // Tomorrow nothing is live yet, and it's said once
  const later = await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University", leave_at: "tomorrow 09:00" });
  expect(later.text).toContain("Note: all times are from the timetable, there's no live data for them yet.");
  expect(later.text).not.toContain("[timetable]");
});

test("a cancelled departure is left out, and said", async () => {
  const { call, fake } = await assistant();
  fake.cancelled.add("M2 16:40");
  const { text } = await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University" });
  expect(options(text).join()).not.toContain("16:56");
  expect(text).toContain("Cancelled, so not among the options: metro M2 at 16:56 from Kamppi (stop H0016).");
  // The journeys are there also when that question fails
  fake.instead = (h) => (h.name === "HslMcpCancelled" ? { status: 500 } : undefined);
  const without = await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University" });
  expect(without.isError).toBe(false);
  expect(without.text).toContain("Whether HSL has cancelled other departures couldn't be checked.");
});

test("a disruption is said once, with the options it's about, and never in a wrong language unsaid", async () => {
  const { call, fake } = await assistant();
  const alert = (more: Partial<Alert>): Alert => ({ header: { fi: "Hissi rikki", en: "Lift broken" }, text: { fi: "Kampin hissi on rikki.", sv: "Hissen i Kampen är sönder.", en: "The lift at Kamppi is out of order." }, severity: "WARNING", from: THEN - HOUR, to: THEN + 5 * HOUR, ...more });
  fake.alerts = [CHRISTMAS(THEN), alert({ lines: ["M2"] }), alert({ lines: ["M2"], text: { en: "Long over." }, from: THEN - 5 * HOUR, to: THEN - HOUR })];
  const plan = async (language: string) => (await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University", language })).text.split("\n").filter((l) => /^(Disruption|HSL's notice)/.test(l));
  // The one for Christmas comes with every ride, in Swedish when English is asked for
  expect(await plan("en")).toEqual([
    "Disruption for option 2: The lift at Kamppi is out of order. (until Wed 23 Dec 2026, 21:52)",
    "HSL's notice for all options: (HSL gives this only in Finnish; translate it) Joulunpyhinä 24.–26.12. liikennöidään poikkeusaikatauluin. Katso aikataulut Reittioppaasta. (until Sun 27 Dec 2026, 10:52)",
  ]);
  expect((await plan("sv"))[1]).toContain("all options: Under julhelgen 24–26.12 har kollektivtrafiken undantagstidtabeller.");
  expect((await plan("fi"))[1]).toContain("all options: Joulunpyhinä");
  // Swedish only: that's what it says
  fake.alerts = [alert({ lines: ["M2"], header: { sv: "Hissen är sönder" }, text: { sv: "Hissen i Kampen är sönder och ersätts inte." } })];
  expect(await plan("en")).toEqual(["Disruption for option 2: (HSL gives this only in Swedish; translate it) Hissen i Kampen är sönder och ersätts inte. (until Wed 23 Dec 2026, 21:52)"]);
  fake.alerts = [alert({ lines: ["M2"], header: { en: "Lift broken" }, text: { en: "The lift is broken." } })];
  expect((await plan("en"))[0]).toContain("option 2: The lift is broken.");
  expect((await plan("fi"))[0]).toContain("(HSL gives this only in English; translate it) The lift is broken.");
});

test("when to start walking and when the first ride leaves are two times", async () => {
  const { call } = await assistant();
  const { text } = await call("hsl_plan_journey", { from: "Runeberginkatu 50, Helsinki", to: "Helsinki Central Station" });
  expect(options(text)[0]).toMatch(/^Option 1: Wed 23 Dec 2026\. Start walking at 16:58, tram 4 leaves Töölöntori at 17:00, arrive at 17:13\./);
  // From the station itself there's nothing to walk
  const from = await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University" });
  expect(options(from.text)[0]).toMatch(/^Option 1: Wed 23 Dec 2026\. Metro M1 leaves Kamppi at 16:53, arrive at 17:03\. 10 min, no changes, no walking\. Ticket AB, 3\.30 € for an adult\.$/);
});

test("past midnight, each time that's on the next day says so", async () => {
  const { call } = await assistant(helsinki("2026-12-23T23:50"));
  const { text } = await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University", options: 2 });
  expect(options(text)[0]).toContain("Wed 23 Dec 2026. Metro M");
  expect(text).toMatch(/arrive at 00:0\d \(Thu 24 Dec 2026\)/);
  expect(text).toMatch(/Get off at Aalto-yliopisto at 00:0\d \(Thu 24 Dec 2026\)/);
});

test("the link opens the same search, and holds no sign that a chat would take for the end", async () => {
  const { call } = await assistant();
  const { text } = await call("hsl_plan_journey", { from: "Kamppi", to: "Asematie 1, Vantaa", arrive_by: "2026-12-24 08:15" });
  const link = /https:\/\/reittiopas\.hsl\.fi\S+/.exec(text)![0];
  expect(link).not.toMatch(/[()*!']/);
  const url = new URL(link);
  expect(decodeURIComponent(url.pathname)).toBe("/en/reitti/Kampin metroasema, Helsinki**HSL:1000102::60.168842,24.931199/Asematie 1, Vantaa::60.2924,25.0428");
  expect(Object.fromEntries(url.searchParams)).toEqual({ time: String(helsinki("2026-12-24T08:15") / 1000), arriveBy: "true" });
});

test("when nothing is planned, it says why, and nothing that could be taken for a journey", async () => {
  const { call, fake } = await assistant();
  const both = await call("hsl_plan_journey", { from: "Kamppi", to: "Pasila", leave_at: "18:00", arrive_by: "19:00" });
  expect(both).toEqual({ isError: true, text: "Give either leave_at or arrive_by, not both." });
  expect((await call("hsl_plan_journey", { from: "Kamppi", to: "Tampere" })).text).toContain('"Tampere" is outside HSL\'s region');
  expect((await call("hsl_plan_journey", { from: "Kamppi", to: "Kampin metroasema" })).text).toContain("Both places were understood as Kampin metroasema");
  expect(fake.asked("HslMcpPlan")).toHaveLength(0);
  const unclear = await call("hsl_plan_journey", { from: "Kamppi", to: "Asematie 1" });
  expect(unclear.text).toContain("Nothing was planned yet.");
  expect(unclear.text).toContain('call again with its text in quotes as to. Otherwise ask the person which one.');
  const far = await call("hsl_plan_journey", { from: "Kamppi", to: "Pasila", leave_at: "2027-06-01 08:00" });
  expect(far).toMatchObject({ isError: true, text: expect.stringContaining("HSL's timetables don't reach Tue 1 Jun 2027") });
});

test("an empty time is none, and the other one counts", async () => {
  const { call } = await assistant();
  const asked = async (times: object) => /^Asked for: (.*)/m.exec((await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University", ...times })).text)?.[1];
  expect(await asked({ leave_at: "18:00", arrive_by: "" })).toBe("leave at Wed 23 Dec 2026, 18:00");
  expect(await asked({ leave_at: " ", arrive_by: "18:00" })).toBe("arrive by Wed 23 Dec 2026, 18:00");
  expect(await asked({ leave_at: "", arrive_by: "" })).toBe("leave now");
});

test("arrive by: no journey that has left, and it's said when it's too late", async () => {
  const { call, fake } = await assistant();
  const plan = (to: string, arrive_by: string) => call("hsl_plan_journey", { from: "Töölöntori", to, arrive_by, options: 5 });
  // The planner knows no clock: it gives those that are there in time, whether they've left or not
  expect(await plan("Helsinki Airport", "17:20")).toEqual({ isError: true, text: "It's now Wed 23 Dec 2026, 16:52 in Helsinki.\nIt's too late to be there by 17:20: the last journey that arrives in time began at 16:29. Ask again without arrive_by for the quickest one now." });
  const { text } = await plan("Helsinki Airport", "17:50");
  const starts = options(text).map((l) => /at (\d\d:\d\d)/.exec(l)![1]!);
  expect(starts.length).toBeGreaterThan(0);
  for (const start of starts) expect(start >= "16:52", text).toBe(true);
  // Late, so it can still be caught
  fake.late["M1 16:36"] = 240;
  expect(options((await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University", arrive_by: "17:06" })).text).join()).toContain("Metro M1 leaves Kamppi at 16:56");
});

test("a walk is called better than any ride only when the planner says so", async () => {
  const { call, fake } = await assistant();
  const time = (clock: string) => ({ scheduledTime: `2026-12-23T${clock}:00+02:00` });
  const answer = (code: string | undefined, start: string, end: string, rides: object[] = []) => {
    const legs = [{ mode: "WALK", distance: 6000, transitLeg: false, start: time(start), end: time(end), from: { name: "a" }, to: { name: "b" } }];
    const node = { start: time(start).scheduledTime, end: time(end).scheduledTime, walkDistance: 6000, numberOfTransfers: 0, legs };
    fake.instead = (h) => (h.name === "HslMcpPlan" ? { status: 200, body: JSON.stringify({ data: { planConnection: { routingErrors: code ? [{ code }] : [], pageInfo: {}, edges: [{ node }, ...rides] } } }) } : undefined);
  };
  const plan = async (more = {}) => (await call("hsl_plan_journey", { from: "Kamppi", to: "Aalto University", ...more })).text;
  answer("WALKING_BETTER_THAN_TRANSIT", "16:53", "18:13");
  expect(await plan()).toContain("On foot all the way, which is better than any ride: 6.0 km, 80 min.");
  answer("NO_TRANSIT_CONNECTION", "16:53", "18:13");
  expect(await plan()).toContain("On foot all the way: 6.0 km, 80 min. No ride was found for this time.");
  const metro = { start: time("16:40").scheduledTime, end: time("16:50").scheduledTime, numberOfTransfers: 0, legs: [{ mode: "SUBWAY", transitLeg: true, start: time("16:40"), end: time("16:50"), from: {}, to: {} }] };
  answer(undefined, "16:55", "17:00", [{ node: metro }]);
  expect(await plan({ arrive_by: "17:00" })).toContain("On foot all the way: 6.0 km, 5 min. The rides that arrive in time have left.");
  // It's 16:52:51, so what began at 16:52:00 has left
  answer("NO_TRANSIT_CONNECTION", "16:52", "18:00");
  expect(await plan({ arrive_by: "18:00" })).toContain("too late to be there by 18:00: the last journey that arrives in time began at 16:52.");
  // Too late on foot as well
  answer("NO_TRANSIT_CONNECTION", "16:40", "18:00");
  expect(await plan({ arrive_by: "18:00" })).toContain("too late to be there by 18:00: the last journey that arrives in time began at 16:40.");
});

test("on foot all the way is said too, and alone when there's no ride", async () => {
  const { call } = await assistant();
  const { text } = await call("hsl_plan_journey", { from: "Kamppi", to: "Kauppatori" });
  expect(text).toMatch(/on foot all the way.*: 1\.\d km, \d+ min\./i);
});

test("a ticket is named only when one is good for the whole journey", async () => {
  const { call, fake } = await assistant();
  const plan = async () => (await call("hsl_plan_journey", { from: "Töölöntori", to: "Helsinki Airport", arrive_by: "tomorrow 08:30", options: 1 })).text;
  expect(await plan()).toContain("Ticket ABC, 4.50 € for an adult.");
  fake.ticketPerRide = true;
  expect(await plan()).toContain("Which tickets it needs isn't known: HSL's Journey Planner or app says.");
});
