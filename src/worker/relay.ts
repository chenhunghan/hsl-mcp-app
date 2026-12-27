/**
 * Where requests to Digitransit leave from. Cloudflare runs the Worker's `fetch`
 * handler in Finland (`placement` in wrangler.jsonc), but not the object, which
 * stays where it was made. So the object still decides what's asked and when,
 * and has the handler that called it send each request.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { type RpcStub, waitUntil } from "cloudflare:workers";
import { type Answer, ANSWER_MS, NoAnswer, type Send } from "../digitransit/send.js";
import { type Env, mine } from "./env.js";
import { fetchOnce } from "./fetch-once.js";

/** Nothing when Digitransit gave no answer: an error would lose its class on the way. It throws only when the handler is gone. */
export type Relay = (method: "GET" | "POST", url: string, headers: Record<string, string>, body?: string) => Promise<Answer | undefined>;

/** In the handler: a call to the object that may ask Digitransit. */
export function visit<T>(env: Env, call: (object: ReturnType<typeof mine>, relay: Relay) => T): T {
  let letGo = (): void => undefined;
  // An assistant that gives up doesn't cut it off: Cloudflare keeps the handler for up to 30 more seconds
  waitUntil(new Promise<void>((resolve) => (letGo = resolve)));
  const relay: Relay = (method, url, headers, body) => fetchOnce(method, new URL(url), headers, body, () => false).catch(() => undefined);
  return call(mine(env), Object.assign(relay, { [Symbol.dispose]: letGo }));
}

/** A bit less than the 30 seconds that Cloudflare keeps a handler whose assistant has left */
const LEFT_MS = 25_000;

/** One caller's handler, as the object sees it: kept until the answer has ended and nothing is on its way any more. */
class Way {
  private stub: RpcStub<Relay> | undefined;
  private going = 0;
  private ended = false;
  /** It didn't answer, so it isn't asked again */
  lost = false;

  constructor(relay: Relay | undefined) {
    if (!relay) return;
    // Cloudflare takes the function back when the call returns, and a streamed answer has only begun then, so
    // this has one of its own. The one that was given has to go too, or the runtime may complain in the log
    const given = relay as RpcStub<Relay>;
    this.stub = given.dup();
    given[Symbol.dispose]();
  }

  /** Undefined when there's no handler any more. After each request that began, `arrived` */
  begin(): Relay | undefined {
    if (!this.stub || this.lost) return undefined;
    this.going++;
    return this.stub as unknown as Relay;
  }
  arrived(): void {
    this.going--;
    this.letGo();
  }
  end(): void {
    this.ended = true;
    this.letGo();
  }
  /** What was asked goes on without its assistant, and the rest of its requests leave from the handler too */
  left(): void {
    setTimeout(() => this.end(), LEFT_MS);
  }
  /** Without the function, the handler ends. An answer on its way would break off, and be asked for twice */
  private letGo(): void {
    if (!this.ended || this.going) return;
    this.stub?.[Symbol.dispose]();
    this.stub = undefined;
  }
}

const current = new AsyncLocalStorage<Way>();

/** In the object: what `run` asks of Digitransit goes through `relay`, also when it has to wait for its turn. Without one it's a page of the version before an update. */
export async function through<T>(relay: Relay | undefined, run: () => Promise<T>): Promise<T> {
  const way = new Way(relay);
  try {
    return await current.run(way, run);
  } finally {
    way.end();
  }
}

/** The same for an answer that may be streamed. */
export async function throughStream(relay: Relay, run: () => Promise<Response>): Promise<Response> {
  const way = new Way(relay);
  try {
    const answer = await current.run(way, run);
    if (answer.body) return new Response(watched(answer.body, way), answer);
    way.end();
    return answer;
  } catch (err) {
    way.end();
    throw err;
  }
}

/** The same stream, which tells `way` when it has ended, or its reader has left before that */
function watched(stream: ReadableStream<Uint8Array>, way: Way): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  let left = false;
  // Leaving ends a read that waits, too
  const ended = () => left || way.end();
  return new ReadableStream({
    async pull(to) {
      try {
        const { done, value } = await reader.read();
        if (!done) return to.enqueue(value);
        ended();
        to.close();
      } catch (err) {
        ended();
        throw err;
      }
    },
    cancel(why) {
      left = true;
      way.left();
      return reader.cancel(why);
    },
  });
}

/** Beyond the handler's own limit. Without one here, a handler that's lost could keep everyone behind it waiting */
const MARGIN_MS = 5_000;

/**
 * From the object itself when there's no handler: for a page of the version
 * before an update, and once the handler is gone, long after its assistant. A
 * request that was with it then is sent again, once, and counts again: all of
 * them only read.
 */
export const relayed: Send = async (method, url, headers, body, again) => {
  const way = current.getStore();
  const relay = way?.begin();
  if (!way || !relay) return fetchOnce(method, url, headers, body, again);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lost = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      way.lost = true;
      resolve(undefined);
    }, ANSWER_MS + MARGIN_MS);
  });
  let answer: Answer | undefined;
  try {
    answer = await Promise.race([relay(method, url.href, headers, body), lost]);
  } catch {
    way.lost = true;
    if (!again()) throw new NoAnswer();
    return fetchOnce(method, url, headers, body, again);
  } finally {
    clearTimeout(timer);
    way.arrived();
  }
  if (!answer) throw new NoAnswer();
  return answer;
};
