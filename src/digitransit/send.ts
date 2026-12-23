/** One request to Digitransit. How it's sent is what differs between a person's computer (http.ts) and Cloudflare (worker/fetch-once.ts). */
export type Send = (method: "GET" | "POST", url: URL, headers: Record<string, string>, body?: string) => Promise<Answer>;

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

export const ANSWER_MS = 20_000;
export const MOST_BYTES = 8 * 1024 * 1024;
