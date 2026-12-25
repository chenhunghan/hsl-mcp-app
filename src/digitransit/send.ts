/** One request to Digitransit. How it's sent is what differs between a person's computer (http.ts) and Cloudflare (worker/fetch-once.ts). */
export type Send = (method: "GET" | "POST", url: URL, headers: Record<string, string>, body: string | undefined, again: Again) => Promise<Answer>;
/** Counts one more request, for when the same has to be sent twice. False when there have been enough */
export type Again = () => boolean;

export interface Answer {
  status: number;
  retryAfter: string | undefined;
  body: string;
}

/** No answer, or one that broke off */
export class NoAnswer extends Error {
  constructor() {
    super("Digitransit didn't answer");
  }
}

const MINUTE = 60_000;
/** How long nothing is asked after a refusal, by its status. It's one as soon as it begins, also when its page is lost on the way */
export const PAUSE = { 401: 5 * MINUTE, 403: 15 * MINUTE, 429: MINUTE } as Record<number, number>;

export const ANSWER_MS = 20_000;
export const MOST_BYTES = 8 * 1024 * 1024;
