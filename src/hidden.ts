/** Asks for something in the terminal without showing what's typed. */
import type { ReadStream, WriteStream } from "node:tty";
import { Tell } from "./tell.js";

export function askHidden(question: string, input: ReadStream = process.stdin, output: Pick<WriteStream, "write"> = process.stdout): Promise<string> {
  if (!input.isTTY) throw new Tell("Run this in a terminal of your own: it asks for the key there, without showing it. The key can't be given in any other way.");
  return new Promise((resolve, reject) => {
    let typed = "";
    const end = (then: () => void) => {
      input.off("data", read);
      input.setRawMode(false);
      input.pause();
      output.write("\n");
      then();
    };
    const read = (chunk: Buffer | string) => {
      // Some terminals put marks around what's pasted
      for (const sign of String(chunk).replace(/\x1b\[20[01]~/g, "")) {
        if (sign === "\r" || sign === "\n") return end(() => resolve(typed));
        if (sign === "\x03" || sign === "\x04") return end(() => reject(new Tell("Stopped. Nothing was asked.")));
        if (sign === "\x7f" || sign === "\b") typed = typed.slice(0, -1);
        else if (sign > " " && sign <= "~") typed += sign;
      }
    };
    output.write(question);
    input.setRawMode(true);
    input.on("data", read);
    input.resume();
  });
}
