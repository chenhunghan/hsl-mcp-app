/**
 * What every page must be: one question, few words, nothing technical, and
 * usable with a screen reader and a password manager (WCAG 2.2 AA). Tests
 * call `seePage` on each page they meet; with PAGES_OUT set it also saves the
 * page, so all of them can be looked at together.
 */
import { appendFileSync } from "node:fs";

const TECHNICAL = /\b(OWNER_\w+|TOKEN_\w+|OAuth|MCP|Workers?|Cloudflare|secrets?|tokens?|encrypt\w*|deploy\w*|endpoint|session|URL|client|callback|authoriz\w*)\b/i;

export function pageProblems(html: string, o: { technical?: boolean; words?: number } = {}): string[] {
  const problems: string[] = [];
  const body = html.replace(/<head>[\s\S]*?<\/head>|<script>[\s\S]*?<\/script>|<datalist[\s\S]*?<\/datalist>/g, "");
  // An opened answer may be longer, and a <b> or a bubble may quote another app's button or an address
  const shown = body.replace(/<\/summary>[\s\S]*?<\/details>/g, "</summary></details>");
  const words = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&\w+;|&#\d+;/g, "'").split(/\s+/).filter((w) => /\w/.test(w));
  const count = words(shown).length;
  const most = o.words ?? 40;
  if (count > most) problems.push(`${count} words, at most ${most}`);
  const found = TECHNICAL.exec(words(shown.replace(/<b>[\s\S]*?<\/b>|<p class="say">[\s\S]*?<\/p>/g, " ")).join(" "));
  if (found && !o.technical) problems.push(`technical word: ${found[0]}`);
  if ((body.match(/<h1>/g) ?? []).length !== 1) problems.push("needs exactly one heading");
  if ((body.match(/class="go"/g) ?? []).length > 1) problems.push("more than one main button");
  if ((shown.match(/<input (?![^>]*(?:type="hidden"|aria-hidden))/g) ?? []).length > 2) problems.push("more than two fields");
  if (/type="checkbox"|type="radio"|<select/.test(body)) problems.push("a tick box or list: ask it as its own question");
  for (const form of body.match(/<form[\s\S]*?<\/form>/g) ?? []) {
    const inputs = (form.match(/<input [^>]*>/g) ?? []).filter((i) => !/type="hidden"/.test(i));
    const secret = inputs.some((i) => /type="password"/.test(i));
    for (const i of inputs) {
      const id = / id="([^"]+)"/.exec(i)?.[1];
      if (!/aria-hidden/.test(i) && !(id && form.includes(`<label for="${id}">`))) problems.push(`a field without a label: ${i}`);
      if (!/autocomplete="[^"]+"/.test(i) && !/type="file"/.test(i)) problems.push(`a field that doesn't say what it is (autocomplete): ${i}`);
      if (/type="password"/.test(i) && /autocomplete="off"|1p-ignore|op-ignore|lpignore/.test(i)) problems.push("a password field that keeps password managers out");
      if (/autofocus/.test(i) && !/aria-invalid/.test(i)) problems.push("autofocus skips the question for a screen reader, except on a wrong field");
    }
    if (secret && !/autocomplete="username"/.test(form)) problems.push("a password without its user name: use whose()");
    // Password managers press a button by themselves after filling in: there must be only one, and it can't be the wrong one
    if (secret && (form.match(/<button/g) ?? []).length !== 1) problems.push("a form with a password needs exactly one button");
    if (secret && !/method="post"/.test(form)) problems.push("a form with a password must post");
  }
  if (/http-equiv="refresh" content="(?!0;)/.test(html)) problems.push("a page that moves on after a wait");
  if (/class="error"/.test(body) && !/role="alert"/.test(body)) problems.push("an error that isn't read out: use page({ error })");
  return problems;
}

/** `flow` and `step` name the page in the review: "Connect", "1 PIN". */
export async function seePage(res: Response, flow: string, step: string, o: { technical?: boolean; words?: number } = {}): Promise<string> {
  const html = await res.clone().text();
  if (process.env.PAGES_OUT) appendFileSync(process.env.PAGES_OUT, `${JSON.stringify({ flow, step, status: res.status, html })}\n`);
  const problems = pageProblems(html, o);
  if (problems.length) throw new Error(`"${flow}: ${step}" ${problems.join("; ")}`);
  return html;
}

const plain = (html: string) => html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>|<[^>]+>/g, " ");
const heading = (html: string): string => (/<h1>([^<]*)<\/h1>/.exec(html)?.[1] ?? "").replaceAll("&#39;", "'");

/** Sees one page: its heading, its status, and that it's all in one language. */
export function seer(flow: string, language: "en" | "fi") {
  const other = language === "fi" ? /\b(the|your|you|and|sign|this)\b/i : /[äö]/i;
  return async (asked: Response | Promise<Response>, title: string, options: Parameters<typeof seePage>[3] = {}, status = 200): Promise<string> => {
    const res = await asked;
    const html = await seePage(res, `${flow} ${language}`, title, options);
    if (heading(html) !== title || res.status !== status) throw new Error(`Expected "${title}" (${status}), and it was "${heading(html)}" (${res.status})`);
    if (!res.headers.get("Content-Security-Policy")?.includes("default-src 'none'")) throw new Error(`"${title}" may load things from elsewhere`);
    // Other apps' own buttons and names stay in English
    const found = other.exec(plain(html.replace(/<b>[\s\S]*?<\/b>|<p class="say">[\s\S]*?<\/p>/g, "")));
    if (found) throw new Error(`"${title}" has a word in the other language: ${found[0]}`);
    return html;
  };
}
