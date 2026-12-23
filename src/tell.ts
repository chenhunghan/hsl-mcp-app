/** Something the person should hear; the message is written for their assistant. Any other error's text could hold where they're going. */
export class Tell extends Error {}

/** Nothing has the name, code or id that was given */
export class NotFound extends Tell {}
/** It exists, but not in HSL's region */
export class Outside extends Tell {}

/** Digitransit's answer wasn't what this program knows. `got` holds only kinds of things, never what they say. */
export class Unexpected extends Tell {
  constructor(readonly got: string) {
    super(`Digitransit answered in a way this program doesn't understand (${got}). Its interface may have changed. Nothing was guessed. Don't try the same again right away.`);
  }
}
