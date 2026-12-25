# Instructions for agents

An MCP server for journeys in the Helsinki region, on HSL's route planner through Digitransit. It runs on the person's own computer, or in their own Cloudflare account, with the same tools and answers. **The goal: any assistant gives the journey that HSL's Journey Planner would give, and says it correctly.** Judge every change by that. Ask the maintainer before changing a rule.

## Never

- Contact Digitransit or HSL with a key, register for one, or ask anyone for theirs. Only a person does that, with `npm run probe`. Their public documentation and repositories are fine to read.
- Put a real key, or an address that's somebody's own, in code, tests, issues, commit messages or logs. Examples use well-known public places.
- Pass for a browser or for HSL's app, ask faster or go around a refusal.
- Serve several people from one server, or let the version for a computer be reached from another one.
- Guess: not a place, a time, a price or a live position. Say what isn't known.
- Copy code from HSL's page (digitransit-ui, AGPL and EUPL). Facts are fine, such as the settings it asks the planner with.
- Claim that HSL or Digitransit approves this, use their logos, or make a page look like theirs.
- Tell anyone to run `npx hsl-mcp-app`: the name on npm isn't ours yet.

## How it's built

Both versions share everything that isn't about where they run:

- `src/server.ts`: the tools and what assistants are told. `src/journey.ts`, `departures.ts`, `disruptions.ts`: the texts of the answers. `src/words.ts`: what they have in common.
- `src/places.ts`: which place was meant. `src/hubs.ts`: the few with an English name that HSL's search doesn't know. `src/region.ts`: where HSL's journeys are.
- `src/time.ts`: Helsinki's clock, and what "tomorrow 08:30" is.
- `src/digitransit/client.ts`: the only code that asks Digitransit for something. One request at a time, the hourly limit, and the pause after a refusal. `queries.ts` has the questions and what an answer must look like, `planner.ts` HSL's own settings and the order of its page, `geocoding.ts` the place search.
- `src/store.ts`: the key, the places and a refusal, in SQLite, behind the small interface in `src/database.ts`.
- `src/pages.ts`, `page-words.ts`, `keeping.ts`: the pages for the key and the places, and what they do. `src/html.ts`: how any page looks.
- `src/probe.ts`: shows how the real service answers, beside what we assume.

On a computer: `src/index.ts` (the command), `files.ts` (the folder), `local.ts` and `web.ts` (the page's address), `digitransit/http.ts` (a request).

On Cloudflare (`src/worker`):

- `index.ts`: OAuth, limits, and which page. It passes an assistant's request on to one Durable Object, `object.ts`, which does everything else. `fetch-once.ts`: a request.
- `relay.ts`: where requests to Digitransit leave from: the Worker's `fetch` handler, which `placement` runs in Finland. It doesn't apply to Durable Objects, so the object decides what's asked and when, and has the handler send it. Every call that may ask Digitransit goes through `visit()`. What was on its way when the handler was lost is sent once more, which counts against the limit. An assistant that hangs up doesn't end the handler before that's there. It's not a way around a refusal: that still stops everything for a while, and is one as soon as it begins, also when its page is lost.
- `vault.ts`: wrong PINs, limits, disconnected assistants. `keys.ts`: sealing and signing.
- `landing.ts`, `authorize.ts`, `settings.ts`: the pages that only this version has, with their texts in `words.ts`. `muse.ts`: the guide that Muse follows.
- `wrangler.jsonc`: people's copies get resource ids written into it. Never rename a binding, the class or the objects "owner" and "keyring", and only add migrations.
- `docs/update-hsl-mcp-app.yml` is the update workflow for people's copies, which don't get `.github/`. The one in `.github/workflows` is the same file. A copy's workflow can't update itself, so its logic is in `scripts/merge-wrangler.mjs`.
- No script named `build`: Cloudflare would run it before each deploy.

## What's known about the service

Seen on the real one on 23 December 2026 ([what the probe printed](test/emulator/observed-2026-12-23.txt)):

- The planner's order isn't the page's. HSL's page sorts by arrival: the earliest first, and with "arrive by" the latest first. Journeys that tie keep the planner's order. We sort the same way. One journey, with "arrive by", was compared with the page by a person: the same five, in the same order.
- The place search always answers with something, and is sure of it: its confidence says nothing. It gives a street in Helsinki for "Tampere". So only the names decide (`fit` in `places.ts`), and what merely looks alike becomes a choice.
- It doesn't know the English names of the central station and the airport: that's what `hubs.ts` is for.
- Stops have Finnish and Swedish names only. English gives the Finnish ones.
- A disruption without a text in the wanted language silently comes in another one. We ask for all three, and say which it is.
- Notices for all of HSL's traffic come with every ride. We say them once.
- A wrong key gets a 401.

Read in the code that HSL publishes, on 25 December 2026, and not seen yet:

- A notice for everything, such as a strike, names the agency and mostly no line. One for the metro names its lines, never the metro. A stop's own notices hold neither, so `departures.ts` asks for all of them.
- A notice about a stop doesn't have to name its lines. `ALERTS` asks for them (`Stop.routes`; a whole station has none, but its platforms in `stops` do). One about a line at one stop names both (`StopOnRoute`). Where no line is known, there's no all-clear.
- The planner has no clock. With "arrive by" it gives the latest arrivals, also of journeys that have left already: `journey.ts` leaves those out.

Still a guess, until the probe has asked: the places in `hubs.ts` other than those two, "leave now" compared with the page, and what a 403 or 429 looks like.

After a new run of the probe, keep what it printed in `test/emulator` (it holds no key), correct the imitation until it answers the same, and only then the program.

## To be found

- `server.json` is the entry in the official MCP registry, which other lists copy. The job `registry` in the release workflow sends it at each release (GitHub's sign-in, no token). It leads only to the README: the program isn't on npm, and an address in it would look like a hosted server.
- `glama.json` lets the owner claim the Glama listing. The README's first lines and questions use the words people search for. Claim nothing there that isn't true.

## Work

- `npm run check`, `npm test`, `npm run build:local`, `npm run build:check` (the Worker's bundle and its size). `npx playwright install chromium` once.
- `PAGES_OUT=file` saves the pages that the tests see.
- Whatever a tool says must be the same in both versions: `test/worker/assistants.test.ts` asks both. The same goes for the pages: `test/support/our-pages.ts`.
- Every question is checked against the planner's published schema (`test/emulator/opentripplanner`), and the imitation refuses what the schema doesn't allow.
- Times with their date and in Helsinki, always. Midnight in timetables is noon minus 12 hours.
- The server has no schedule and no background work of its own. A call from an assistant, also from a routine, is a person's use: never tell assistants to keep from routines.
- Answers are short and can be passed on as they are. The tests measure them.
- Tests stay on this computer (`test/support/offline.mjs` for Node.js, `--host-resolver-rules` for the browser, whose routes don't stop redirects), and wait for a result, not for a time.
- Each rule has a test that fails without it.
- Pages: one question, few words, Finnish and English, WCAG 2.2 AA.
- A pressed button says that its answer is on its way (`BUSY_SCRIPT` in `src/html.ts`, on every page with a form). One that waits for Digitransit has words of its own: `takesLong`. Every form must work without the script.
- Exact versions in package.json, the newest MCP SDK.
- Comments only for a why that isn't obvious. Conventional commits: release-please makes the releases from them.
