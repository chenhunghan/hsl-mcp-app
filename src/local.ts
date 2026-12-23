/** The pages on a person's own computer. The secret in their address keeps other programs' and other users' browsers out. */
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { languageOf, page } from "./html.js";
import type { Keeper } from "./keeping.js";
import { WORDS as SHARED } from "./page-words.js";
import { lines, ourPage, type Setting, whoMade } from "./pages.js";
import type { WayToSettings } from "./server.js";
import { type Ask, serve } from "./web.js";

/** Shows an address in the person's usual browser. */
export function openInBrowser(url: string): void {
  const [command = "", ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : ["xdg-open", url];
  spawn(command, args, { stdio: "ignore", detached: true })
    // The answer names the address too, for when this doesn't work
    .once("error", () => undefined)
    .unref();
}

const WORDS = {
  en: { done: "Done", closed: "All set", close: "Go back to your assistant and ask, for example: “How do I get home?” You can close this page.", old: "This page has closed", oldMore: "Ask your assistant to open the settings again." },
  fi: { done: "Valmis", closed: "Kaikki on valmista", close: "Palaa avustajaasi ja kysy esimerkiksi: ”Miten pääsen kotiin?” Voit sulkea tämän sivun.", old: "Tämä sivu on suljettu", oldMore: "Pyydä avustajaasi avaamaan asetukset uudelleen." },
};

export class LocalPages implements WayToSettings {
  readonly does = "Opens a page in the browser on this computer, where the person puts in their free Digitransit key and saves places.";
  private web: Promise<{ origin: string; close: () => void }> | undefined;
  private secret = "";
  private closing: (() => void) | undefined;

  constructor(
    private keeper: Keeper,
    private open: (url: string) => void = openInBrowser,
  ) {}

  async tell(show: "key" | "places"): Promise<string> {
    return `A page has opened in the person's browser${show === "key" ? ", which explains how to get the free key and takes it" : ", where they save and delete places"}. Then ask again. If no page opened, they can open this address on this computer: ${await this.start(show)}`;
  }

  /** Opens the page and says its address. Doesn't wait for the person. */
  async start(show?: "key" | "places"): Promise<string> {
    const { origin } = await (this.web ??= serve((ask) => this.page(ask)));
    this.secret ||= randomBytes(16).toString("base64url");
    const url = `${origin}${this.to(show && { show })}`;
    this.open(url);
    return url;
  }

  /** Waits until the person has pressed "Done". */
  async ended(): Promise<void> {
    await new Promise<void>((done) => (this.closing = done));
    // The last page must have loaded before the program ends
    await new Promise((done) => setTimeout(done, 500));
  }
  async close(): Promise<void> {
    (await this.web)?.close();
  }

  private to = (query: Record<string, string> = {}): string => `/settings?${new URLSearchParams({ t: this.secret, ...query })}`;

  private async page({ method, url, language: accepted, ours, form }: Ask): Promise<Response> {
    const language = languageOf(accepted);
    const w = WORDS[language];
    const [given, secret] = [url.searchParams.get("t") ?? "", this.secret].map((s) => Buffer.from(s)) as [Buffer, Buffer];
    const isIn = secret.length > 0 && given.length === secret.length && timingSafeEqual(given, secret);
    if (url.pathname !== "/settings" || !isIn || (method !== "GET" && !(method === "POST" && ours))) return page({ language, title: w.old, status: 403, body: `<p>${w.oldMore}</p>` });
    if (method === "POST" && form.get("action") === "close") {
      this.secret = "";
      this.closing?.();
      return page({ language, title: w.closed, body: `<p>${w.close}</p>` });
    }
    const setting: Setting = { language, keeper: this.keeper, to: this.to, onwards: { form: "close", label: w.done } };
    const found = await ourPage(setting, url.searchParams, method === "POST" ? form : undefined);
    return found ?? page({ language, title: SHARED[language].settings, body: `<div class="fields">${await lines(setting)}</div><div class="end"><form method="post" action="${this.to()}"><input type="hidden" name="action" value="close"><button class="go">${w.done}</button></form>${whoMade(language)}</div>` });
  }
}
