/** The only code that asks Digitransit for something. Reading only, one request after another, and none for a while after a refusal. */
import { z } from "zod";
import packageJson from "../../package.json" with { type: "json" };
import { Tell, Unexpected } from "../tell.js";
import { clock } from "../time.js";
import { type Answer, NoAnswer, PAUSE, type Send } from "./send.js";

export const ROUTING = "https://api.digitransit.fi/routing/v2/hsl/gtfs/v1";
export const GEOCODING = "https://api.digitransit.fi/geocoding/v1";

export type Language = "fi" | "sv" | "en";

/** What's remembered between requests, and shared by everything that uses the same key */
export interface Memory {
  key(): string | undefined;
  refusal(): Refusal | undefined;
  setRefusal(refusal: Refusal | undefined): void;
  /** In one step: another process can change what's kept between any two others */
  whole<T>(work: () => T): T;
}
export interface Refusal {
  status: number;
  until: number;
  /** How many in a row */
  times: number;
}

/** A question for the route planner, and what its answer must look like */
export interface Query<T> {
  text: string;
  answer: z.ZodType<T>;
}

export interface Heard extends Answer {
  what: string;
  ms: number;
}
export interface ClientOptions {
  now?: () => number;
  /** Time from the start of one request to the next. Digitransit allows about ten a second */
  gapMs?: number;
  /** Sees every answer: for the probe */
  heard?: (heard: Heard) => void;
}

const MINUTE = 60_000;
/** The pause after a refusal is twice as long each time in a row */
const LONGEST_PAUSE = 6 * 60 * MINUTE;
/** An assistant that goes round in circles must not use up what the key is good for */
const MOST_IN_AN_HOUR = 600;

export class Digitransit {
  private readonly now: () => number;
  private readonly gapMs: number;
  private last: Promise<unknown> = Promise.resolve();
  private asked: number[] = [];

  constructor(
    private memory: Memory,
    private send: Send,
    private options: ClientOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.gapMs = options.gapMs ?? 120;
  }

  /** Asks the route planner. The language is for names of stops and texts about disruptions. */
  async graph<T>(query: Query<T>, variables: Record<string, unknown>, language: Language = "en"): Promise<T> {
    const name = /query (\w+)/.exec(query.text)?.[1] ?? "query";
    const body = await this.ask(name, "POST", new URL(ROUTING), language, JSON.stringify({ query: query.text, variables }));
    const { data, errors } = z.object({ data: z.unknown(), errors: z.array(z.unknown()).optional() }).safeParse(body).data ?? {};
    // Errors beside an answer are for parts of it that are empty then. Their texts could hold where someone goes
    if (data === undefined || data === null) throw new Unexpected(errors?.length ? "it refused the question" : "no data");
    const read = query.answer.safeParse(data);
    if (!read.success) throw new Unexpected(kinds(read.error));
    return read.data;
  }

  /** Asks the place search. */
  async geocode<T>(path: "search" | "reverse", parameters: Record<string, string>, answer: z.ZodType<T>): Promise<T> {
    const url = new URL(`${GEOCODING}/${path}`);
    for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value);
    const read = answer.safeParse(await this.ask(`places ${path}`, "GET", url));
    if (!read.success) throw new Unexpected(kinds(read.error));
    return read.data;
  }

  private ask(what: string, method: "GET" | "POST", url: URL, language?: Language, body?: string): Promise<unknown> {
    // In turn: one that was refused stops those behind it
    const mine = this.last.then(() => this.askNow(what, method, url, language, body));
    this.last = mine.then(
      () => undefined,
      () => undefined,
    );
    return mine;
  }

  private async askNow(what: string, method: "GET" | "POST", url: URL, language?: Language, body?: string): Promise<unknown> {
    const key = this.memory.key();
    if (!key) throw new NoKey();
    this.stopIfRefused();
    const began = Date.now();
    if (this.askedEnough()) throw new Tell("This server has asked Digitransit very often in the last hour, so it takes a break. Try again later.");
    const wait = (this.asked.at(-1) ?? 0) + this.gapMs - began;
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    const start = Date.now();
    this.asked.push(start);

    let answer: Answer;
    try {
      const headers = {
        "digitransit-subscription-key": key,
        "User-Agent": `${packageJson.name}/${packageJson.version}`,
        Accept: "application/json",
        ...(language && { "Accept-Language": language }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      };
      answer = await this.send(method, url, headers, body, this.again);
    } catch (err) {
      if (err instanceof NoAnswer) throw new Tell("Digitransit, which knows HSL's timetables, didn't answer. Try again in a moment. Don't answer from memory instead.");
      throw err;
    }
    this.options.heard?.({ ...answer, what, ms: Date.now() - start });
    if (answer.status in PAUSE) {
      const { status, retryAfter } = answer;
      const isThisKey = this.memory.whole(() => {
        if (this.memory.key() !== key) return false;
        const before = this.memory.refusal();
        const times = (before?.times ?? 0) + 1;
        const pause = Math.min(LONGEST_PAUSE, Math.max(Number(retryAfter) * 1000 || 0, PAUSE[status]! * 2 ** Math.min(times - 1, 10)));
        this.memory.setRefusal({ status, times, until: Math.max(before?.until ?? 0, this.now() + pause) });
        return true;
      });
      // The refusal was about the key that was sent
      if (!isThisKey) throw new Tell("The key for Digitransit was changed meanwhile. Ask again.");
      this.stopIfRefused();
    }
    if (answer.status >= 500) throw new Tell(`Digitransit, which knows HSL's timetables, has a problem now (status ${answer.status}). Try again in a few minutes. Don't answer from memory instead.`);
    if (answer.status !== 200) throw new Unexpected(`status ${answer.status}`);
    // Another process may have been refused while this one waited
    const isOver = () => (this.memory.refusal()?.until ?? Infinity) <= this.now();
    if (isOver()) this.memory.whole(() => isOver() && this.memory.setRefusal(undefined));
    try {
      return JSON.parse(answer.body);
    } catch {
      throw new Unexpected("not JSON");
    }
  }

  private askedEnough(): boolean {
    const now = Date.now();
    this.asked = this.asked.filter((at) => at > now - 60 * MINUTE);
    return this.asked.length >= MOST_IN_AN_HOUR;
  }

  private again = (): boolean => {
    if (this.askedEnough()) return false;
    this.asked.push(Date.now());
    return true;
  };

  private stopIfRefused(): void {
    const refusal = this.memory.refusal();
    if (refusal && refusal.until > this.now()) throw new Refused(refusal);
  }
}

export class NoKey extends Tell {
  constructor() {
    super("This server has no key for Digitransit yet, so it can't look anything up. Use hsl_settings: it leads to the page where the person gets a free key and puts it in. Never ask for the key in the chat, and don't answer from memory instead.");
  }
}

export class Refused extends Tell {
  constructor(readonly refusal: Refusal) {
    const again = `Nothing more is asked before ${clock(refusal.until)}.`;
    super(
      refusal.status === 401
        ? `Digitransit doesn't accept this server's key. ${again} The person can put in a new one: use hsl_settings. Don't answer from memory instead.`
        : `Digitransit refused to answer (status ${refusal.status}), most likely because of too many requests with this key. ${again} Tell the person so, and don't answer from memory instead.`,
    );
  }
}

/** Where an answer differs from what's known: names of fields, never what's in them */
const kinds = (error: z.ZodError): string => {
  const { path, code } = error.issues[0] ?? {};
  return `${code ?? "odd"} at ${path?.map((p) => (typeof p === "number" ? "#" : String(p))).join(".") || "the top"}`;
};
