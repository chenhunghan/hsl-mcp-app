/** One request from a person's own computer. Not fetch(): that would follow an answer elsewhere and take the key along, or send a request again by itself. */
import { request } from "node:https";
import { ANSWER_MS, MOST_BYTES, NoAnswer, PAUSE, type Send } from "./send.js";

export const send: Send = (method, url, headers, body) =>
  new Promise((resolve, reject) => {
    const fail = () => reject(new NoAnswer());
    let brokeOff = fail;
    const req = request(url.href, {
      method,
      headers: { ...headers, ...(body !== undefined && { "Content-Length": String(Buffer.byteLength(body)) }) },
      signal: AbortSignal.timeout(ANSWER_MS),
      // One connection for each request: nothing is kept open between them
      agent: false,
    });
    req.once("response", (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const done = () => resolve({ status: res.statusCode ?? 0, retryAfter: res.headers["retry-after"], body: Buffer.concat(chunks).toString("utf8") });
      if (res.statusCode! in PAUSE) brokeOff = done;
      res.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        if ((size += chunk.length) <= MOST_BYTES) return;
        // In this order: destroy() doesn't stop "end", which would pass off a part as the whole
        fail();
        req.destroy();
      });
      res.once("end", done);
      // An answer that breaks off ends with "close" only
      res.once("close", brokeOff).once("error", brokeOff);
    });
    // Without "close", an answer that is neither would be waited for forever (101)
    req.once("error", () => brokeOff()).once("close", () => brokeOff());
    req.end(body);
  });
