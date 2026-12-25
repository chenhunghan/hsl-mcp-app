# hsl-mcp-app: an MCP server for public transport in Helsinki (HSL)

Ask Claude, ChatGPT, Muse or another AI assistant how to get around in the Helsinki region, and get the answer that HSL's Journey Planner would give. For example:

- How do I get to the airport by half past eight tomorrow?
- When does the next 550 leave from Itäkeskus?
- What's the way home, with a pram?
- Is anything wrong with the metro?

Assistants often answer such questions from memory. They name lines that have changed, a stop with a similar name, or yesterday's timetable. This program gives them one place to ask, each time: the same open route planner that HSL's own Journey Planner uses. Your assistant gets a few journeys with lines, directions, stops, times, tickets and disruptions, and a link that opens the same search in HSL's Journey Planner, so that you can check it.

> **Unofficial.** It isn't made by, connected to or approved by HSL (Helsinki Region Transport) or Digitransit. It uses the open data that [Digitransit](https://digitransit.fi/en/developers/) offers to everyone.

**Suomeksi:** Kysy tekoälyavustajaltasi, kuten ChatGPT:ltä tai Claudelta, miten pääset perille Helsingin seudulla, milloin seuraava bussi, juna tai ratikka lähtee ja onko liikenteessä häiriöitä. Reitit tulevat samasta avoimesta palvelusta, jota HSL:n Reittiopas käyttää, ja tarvitset siihen oman maksuttoman avaimen. Palvelin on maksuton, ja otat sen itse käyttöön omalla Cloudflare-tililläsi tai tietokoneellasi. Epävirallinen: se ei ole HSL:n eikä Digitransitin tekemä tai hyväksymä. Se on uusi, eikä kaikkea ole vielä kokeiltu. Ohjeet ovat englanniksi.

It works for Helsinki, Espoo, Vantaa, Kauniainen, Kerava, Kirkkonummi, Siuntio, Sipoo and Tuusula. When a place is outside, it says so.

## What may not work yet

This is new. What the real service answers was looked at once, on 23 December 2026, and one journey was compared with HSL's own page: the same five journeys, in the same order. **Not tried yet:** the whole program with a real assistant, on Cloudflare and on a computer. If an answer looks wrong, trust HSL's Journey Planner, and [tell us](https://github.com/chenhunghan/hsl-mcp-app/issues), without your own addresses.

## Two ways to run it

Both do the same, and are free.

| | [On Cloudflare](#on-cloudflare) | [On your own computer](#on-your-own-computer) |
| --- | --- | --- |
| Works with | any assistant, also on your phone and the web | assistants on that computer |
| Works while | always | the computer is on |
| Your key and places are kept | in your own Cloudflare account | on your computer only |
| You need | a Cloudflare and a GitHub account | [Node.js](https://nodejs.org) 22.19 or newer |

Either way you need **a key from Digitransit**. It's free, it's your own, and getting it takes about five minutes. Your server's page shows how, step by step:

1. Make an account at [portal-api.digitransit.fi](https://portal-api.digitransit.fi/), with your e-mail address.
2. Choose a second step for signing in. A code by e-mail is the easiest.
3. Open **Products**, choose the product there, press **Subscribe**, and answer the few questions.
4. Open **Profile**, press **Show** beside the key, and copy it.

You put it in on your server's own page. Never type your key or your PIN into a chat.

## On Cloudflare

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account. Cloudflare puts your own copy of this program on GitHub, and runs your server from it.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/hsl-mcp-app)

1. Press **Deploy to Cloudflare**, log in, and connect GitHub when it asks. Tick **Create private Git repository**.
2. Enter **OWNER_PIN**: a new PIN that only you know, at least 4 characters. Leave everything else as it is, and press **Deploy**.
3. Open your server's address: `https://hsl-mcp-app.<you>.workers.dev`. It asks for your PIN, helps you to get your key and to save your home, and then shows how to add your server to your assistant.
4. Turn on updates: open the same address again, then **Settings** and **Updates**, and follow the steps.

That address is all you need to remember. It always leads to what comes next.

### Updates

Your copy looks for a new version every day, and Cloudflare then updates your server. Your PIN, key, places and assistants stay. To update at once: your copy on GitHub, then *Actions* → **Update hsl-mcp-app** → *Run workflow*.

Whoever controls this repository can then change what your server does. Turn updates on only if you trust that. Without them your server stays as it is, also when Digitransit changes something and it stops working.

### Removing it

On your server's page: **Settings** → **Digitransit key** → **Delete everything**. Then delete the Worker in Cloudflare, and your copy on GitHub.

## On your own computer

For assistants that run on that computer, such as Claude Code and Claude Desktop. It isn't on npm, so you build it yourself, with [Git](https://git-scm.com) and Node.js:

```sh
git clone https://github.com/chenhunghan/hsl-mcp-app.git
cd hsl-mcp-app
npm ci && npm run build:local
node dist/index.js settings
```

The last line opens a page in your browser, for your key and your places. For Claude Code, then run this in the same folder:

```sh
claude mcp add --scope user hsl -- node "$PWD/dist/index.js"
```

For another assistant, add a local (stdio) MCP server there, with the command `node` and the full path of `dist/index.js`.

**To update,** run `git pull && npm ci && npm run build:local` in the folder, and restart your assistant.

**To delete it,** run `node dist/index.js reset` in the folder. Then remove the server from your assistant, and delete the folder and `.hsl-mcp-app` in your home folder.

## What it can do

It only reads. It can't buy tickets.

| You ask about | It uses |
| --- | --- |
| A way from one place to another, now, later, or to be there in time. With fewer changes, less walking, or without steps | `hsl_plan_journey` |
| What leaves next from a stop or station | `hsl_departures` |
| Disruptions, for the whole region or one line | `hsl_disruptions` |
| A stop, address or place, and the names of your saved places | `hsl_places` |
| Your key and your places: it leads you to the page | `hsl_settings` |

- **Places** can be addresses, stations, stops by name or code, well-known places in Finnish, Swedish or English, or coordinates. When several fit, your assistant gets the choices instead of a guess.
- **Your own places:** save your home, work or school once, and just ask for the way home.
- **Live or timetable:** each departure says whether its time is live, or only the plan.

## What's private

- Your key and the addresses you save are entered only on your server's own page. On Cloudflare they're encrypted, and stored and used inside the EU. Nothing is logged.
- Your server asks Digitransit nothing by itself: only when an assistant uses it, also in a routine you've set up, or when you enter a key or look for a place on its page.
- Digitransit gets the places you search and the journeys you ask for, with your key.
- Your assistant, and the company behind it, gets what you ask and what it's told. For a saved place that's its name, the stops nearby, and the link to HSL's Journey Planner, **which holds the location**. It isn't told the address.

Details: [SECURITY.md](SECURITY.md).

## When something is wrong

- **"No key" or "doesn't accept this server's key"**: open the settings and put in a key. A new one may need a few minutes before it works.
- **"Digitransit refused to answer"**: too much was asked with your key. The program waits by itself, and says until when.
- **The assistant answers without looking anything up**: ask it to use the HSL tools.
- **You forgot your PIN**: in Cloudflare, open your Worker, then *Settings* → *Variables and Secrets*, and change `OWNER_PIN`.

Never put your key in a public issue.

## Questions and answers

### Is there an MCP server for HSL?

This is one, unofficial. It asks the open route planner that HSL's Journey Planner uses, with [your own free key from Digitransit](#two-ways-to-run-it).

### How do I ask Claude or ChatGPT for a route in Helsinki?

Set this server up, add it to your assistant, and ask *"How do I get to the airport by half past eight tomorrow?"*. Claude Desktop and Claude Code can use it [on your own computer](#on-your-own-computer). ChatGPT, Muse, and Claude on the web or your phone need it [on Cloudflare](#on-cloudflare).

### What does it cost?

The server is free and open source, the key is free, and Cloudflare's free plan is enough. Whether your assistant's plan lets you add your own MCP server is up to the company behind it.

## Development

```sh
npm ci
npx playwright install chromium
npm run check && npm test
npm run probe                  # asks the real service, with your key: shows how it answers, keeps nothing
npm run dev                    # the Worker on this computer; put OWNER_PIN in .dev.vars first
```

The tests never reach Digitransit: [test/emulator](test/emulator) imitates it. [AGENTS.md](AGENTS.md) says how the program is built, and what's known about the service.

## Licence and credits

MIT, for this program. What isn't its own:

- Journeys, timetables and disruptions: © [Digitransit](https://digitransit.fi/en/developers/apis/7-terms-of-use/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Every answer names it, with the time the data was received.
- Places: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, [ODbL](https://opendatacommons.org/licenses/odbl/), and others that Digitransit names.
- For the tests only: the route planner's published schema, from [OpenTripPlanner](https://github.com/opentripplanner/OpenTripPlanner) (LGPL, see [its folder](test/emulator/opentripplanner/README.md)).

HSL and Digitransit are names of their owners.
