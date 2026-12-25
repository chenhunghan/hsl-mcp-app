/** The wrong time: what "tomorrow" is, clock changes, nights, and dates that can't be misread. */
import { expect, test } from "vitest";
import { clock, dayAndClock, isoOf, minutesBetween, readWhen } from "../src/time.js";
import { helsinki, THEN } from "./support/setup.js";

const read = (text: string, now = THEN, what: "leave" | "arrive" = "leave") => {
  const { at, notes } = readWhen(text, now, what);
  return [dayAndClock(at), ...notes];
};
const refusal = (text: string, now = THEN): string => {
  try {
    return expect.unreachable(JSON.stringify(read(text, now)));
  } catch (err) {
    return (err as Error).message;
  }
};

test("words that assistants use, from the server's own clock", () => {
  expect(read("now")).toEqual(["Wed 23 Dec 2026, 16:52"]);
  expect(read("in 20 min")).toEqual(["Wed 23 Dec 2026, 17:12"]);
  expect(read("in 2 hours")).toEqual(["Wed 23 Dec 2026, 18:52"]);
  expect(read("17:30")).toEqual(["Wed 23 Dec 2026, 17:30"]);
  // Already past today
  expect(read("08:15")).toEqual(["Thu 24 Dec 2026, 08:15"]);
  // Just past, and still about to leave
  expect(read("16:50")).toEqual(["Wed 23 Dec 2026, 16:52"]);
  expect(read("tomorrow at 8.15")).toEqual(["Thu 24 Dec 2026, 08:15"]);
  expect(read("Friday 08:15")).toEqual(["Fri 25 Dec 2026, 08:15"]);
  expect(read("wednesday 08:15")).toEqual(["Wed 30 Dec 2026, 08:15", "08:15 has passed today, so Wed 30 Dec 2026 was taken."]);
  expect(read("2026-12-24T08:15:00")).toEqual(["Thu 24 Dec 2026, 08:15"]);
  expect(read("2026-12-24T08:15+02:00")).toEqual(["Thu 24 Dec 2026, 08:15"]);
});

test("a time that has just passed is now for someone who's leaving, however the day is said", () => {
  for (const said of ["16:50", "today 16:45", "tonight 16:50", "wednesday 16:50", "2026-12-23 16:50"]) expect(read(said), said).toEqual(["Wed 23 Dec 2026, 16:52"]);
  // Nobody arrives in the past. Another day is never taken without a word
  expect(read("wednesday 16:50", THEN, "arrive")).toEqual(["Wed 30 Dec 2026, 16:50", "16:50 has passed today, so Wed 30 Dec 2026 was taken."]);
  const late = helsinki("2026-12-23T22:15");
  expect(read("tonight 22:00", late)).toEqual(["Thu 24 Dec 2026, 22:00", "22:00 has passed today, so Thu 24 Dec 2026 was taken."]);
  // The night goes on after midnight
  expect(read("tonight 01:10", late)).toEqual(["Thu 24 Dec 2026, 01:10"]);
  expect(read("tonight 01:10", helsinki("2026-12-24T02:00"))).toEqual(["Fri 25 Dec 2026, 01:10", expect.stringContaining("has passed today")]);
});

test("just after midnight, a time from just before it is now, and it's said what else it could be", () => {
  const night = helsinki("2026-12-24T00:02");
  const now = "Thu 24 Dec 2026, 00:02";
  expect(read("23:58", night)).toEqual([now, '23:58 was a few minutes ago, so now was taken. For the evening that\'s coming, say "today 23:58".']);
  expect(read("wednesday 23:58", night)).toEqual([now, '23:58 was a few minutes ago, so now was taken. For Wed 30 Dec 2026, say "2026-12-30 23:58".']);
  expect(read("2026-12-23 23:58", night)).toEqual([now]);
  // What the notes say to ask for is understood as they say
  expect(read("today 23:58", night)).toEqual(["Thu 24 Dec 2026, 23:58"]);
  expect(read("2026-12-30 23:58", night)).toEqual(["Wed 30 Dec 2026, 23:58"]);
  // It can be the night that's going on or the one that's coming
  expect(read("tonight 23:58", night)).toEqual(["Thu 24 Dec 2026, 23:58", 'It\'s past midnight already, so "tonight" was taken as Thu 24 Dec 2026. Ask if the person meant now.']);
  // Longer ago, on another day or to arrive, it's the next one
  for (const said of ["23:51", "thursday 23:58"]) expect(read(said, night)[0], said).toBe(`Thu 24 Dec 2026, ${said.slice(-5)}`);
  expect(read("23:58", night, "arrive")).toEqual(["Thu 24 Dec 2026, 23:58"]);
  expect(read("wednesday 23:58", night, "arrive")).toEqual(["Wed 30 Dec 2026, 23:58"]);
  // The day that's just over was still in winter time
  expect(read("23:58+02:00", helsinki("2027-03-28T00:02"))[0]).toBe("Sun 28 Mar 2027, 00:02");
});

test("a time that isn't clear is refused with what the time is now, never guessed", () => {
  expect(refusal("half past eight")).toMatch(/isn't clear.*It's now Wed 23 Dec 2026, 16:52 in Helsinki\./);
  expect(refusal("25:00")).toContain("isn't clear");
  expect(refusal("2026-12-24T06:15Z")).toContain("another time zone than Helsinki");
  expect(refusal("today 08:15")).toContain("Wed 23 Dec 2026, 08:15 has passed");
  expect(refusal("2025-12-24 08:15")).toContain("has passed");
  expect(refusal("2026-02-30 08:15")).toContain("no day 2026-02-30");
});

test("summer time: the day of the trip decides, not today", () => {
  const before = helsinki("2027-03-27T20:00");
  expect(isoOf(readWhen("tomorrow 09:00", before, "leave").at)).toBe("2027-03-28T09:00:00+03:00");
  // Clocks go from 03:00 to 04:00
  expect(read("tomorrow 03:30", before)).toEqual(["Sun 28 Mar 2027, 04:30", expect.stringContaining("doesn't exist")]);
  const autumn = helsinki("2027-10-30T20:00", "+03:00");
  const [when, note] = read("tomorrow 03:30", autumn);
  expect(when).toBe("Sun 31 Oct 2027, 03:30 summer time");
  expect(note).toContain("comes twice");
  expect(clock(Date.parse("2027-10-31T03:30:00+02:00"))).toBe("03:30 winter time");
  // Asked between the two: the one that's still ahead
  for (const said of ["03:50", "today 03:50", "2027-10-31T03:50+02:00"]) expect(read(said, Date.parse("2027-10-31T03:40:00+02:00")), said).toEqual(["Sun 31 Oct 2027, 03:50 winter time", expect.stringContaining("The second one was used")]);
  // Five minutes after the first one: to leave, that's now. To arrive, only the second is still ahead
  const fiveAfter = Date.parse("2027-10-31T03:55:00+03:00");
  for (const said of ["03:50", "today 03:50"]) {
    expect(readWhen(said, fiveAfter, "leave"), said).toEqual({ at: fiveAfter, notes: [] });
    expect(readWhen(said, fiveAfter, "arrive"), said).toEqual({ at: Date.parse("2027-10-31T03:50:00+02:00"), notes: [expect.stringContaining("The second one was used")] });
  }
});

test("after midnight, tomorrow may mean the morning that's coming", () => {
  const night = helsinki("2026-12-24T00:40");
  expect(read("tomorrow 08:00", night)).toEqual(["Fri 25 Dec 2026, 08:00", expect.stringContaining("Ask if the person meant today")]);
  expect(read("tonight 01:10", night)).toEqual(["Thu 24 Dec 2026, 01:10"]);
});

test("minutes are the difference between the clocks that are shown", () => {
  expect(minutesBetween(Date.parse("2026-12-23T16:52:51+02:00"), Date.parse("2026-12-23T17:03:10+02:00"))).toBe(11);
});
