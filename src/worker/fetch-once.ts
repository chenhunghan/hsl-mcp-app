/**
 * One request to Digitransit from Cloudflare. With "manual", fetch() doesn't
 * follow an answer elsewhere, which would take the key along. When a connection
 * that was used before breaks off, it may send a request without a body again.
 * All of them only read, so that does no harm.
 */
import { ANSWER_MS, MOST_BYTES, NoAnswer, type Send } from "../digitransit/send.js";

export const fetchOnce: Send = async (method, url, headers, body) => {
  // Not AbortSignal.timeout(): that would keep the object awake for all this time, also after the answer
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), ANSWER_MS);
  try {
    const res = await fetch(url, { method, headers, ...(body !== undefined && { body }), redirect: "manual", signal: late.signal });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      // Leaves without an answer: a part must never pass for the whole
      if ((size += chunk.length) > MOST_BYTES) throw new NoAnswer();
      chunks.push(chunk);
    }
    return { status: res.status, retryAfter: res.headers.get("Retry-After") ?? undefined, body: Buffer.concat(chunks).toString("utf8") };
  } catch {
    throw new NoAnswer();
  } finally {
    clearTimeout(timer);
  }
};
