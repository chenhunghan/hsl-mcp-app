# Security

What this program protects, and what it can't, on [your own computer](#on-your-own-computer) and [on Cloudflare](#on-cloudflare).

## Reporting a problem

Use **Report a vulnerability** on this repository's *Security* tab, not a public issue. Say what you found, how to repeat it, and the version. Never include a key, a PIN or an address of yours.

Problems at HSL, Digitransit, Cloudflare, GitHub or an assistant belong with them.

## What's worth protecting

Where you live and work, and where you go when. And your Digitransit key: whoever has it can use up what Digitransit allows you, and Digitransit could close it. It opens nothing else. If somebody has seen it, make a new one on Digitransit's page, under **Profile**.

## What's kept

| What | Until |
| --- | --- |
| Your Digitransit key | You put in another one, or delete everything |
| Your places: the name you gave, the address, its location | You delete them |
| When Digitransit refused, and until when nothing is asked | The next answer |
| How many times you deleted everything, only the number | It stays |

Journeys and searches aren't kept. The results of place searches stay in memory for up to a day, so that the same one isn't asked twice. Nothing is logged, and there's no telemetry.

## Who gets what

- **Digitransit** gets the places searched for, the journeys asked for, and your key, which it gave to your e-mail address. So it could connect the two. It also sees where the request comes from.
- **Your assistant**, and the company behind it, gets your questions and the answers. For a saved place that's its name and the stops nearby, not the address. But the link to HSL's Journey Planner holds the location: without it, you couldn't check the journey. Your assistant keeps what it was told, by its company's rules.
- **HSL** gets what's in that link when somebody opens it.

## Asking Digitransit

Every request names this program and its version, and nothing about you. One request at a time, about eight a second at most, and 600 an hour; on your own computer, each assistant that uses it counts by itself. On Cloudflare the count starts anew when the server has been idle or was updated. After a refusal none of them asks for a while, twice as long each time in a row: a minute after a 429, 15 minutes after a 403, 5 after a 401, or longer when Digitransit asks for that, but at most 6 hours. An answer that leads to another address isn't followed, because the key would go along. One that breaks off or is too long is no answer, but a refusal is one as soon as it begins.

It only reads. There's nothing here that could change something at HSL or Digitransit.

## On your own computer

Everything is in `~/.hsl-mcp-app` (another folder with `HSL_MCP_APP_DIR`), mode 700, in the file `data.sqlite`, mode 600.

- It isn't encrypted: any program that runs as you can read it, as with your browser's history.
- What's deleted is overwritten in the file. Copies in your backups stay.
- The program's own page is served on `127.0.0.1` only, with a secret in the address, a check of the `Host` and `Origin` headers, and nothing from elsewhere. Its one script, allowed by its hash, only shows that a pressed button's answer is on its way. What you write goes in forms, so no address of yours is in the browser's history. The page closes when you press **Done**, or when the assistant ends.

## On Cloudflare

**Who gets in.** Your PIN is asked for before an assistant is connected, and before anything about the key, the places and the settings. After 5 wrong ones an address waits 15 minutes. After 50 in a day, from anywhere, no PIN works until some have aged out or you change it; connected assistants go on. A short PIN is only as good as these limits: choose one that isn't your birthday. After the PIN, the settings stay open in that browser for 15 minutes, or until you close them. Without the PIN, your server's first page shows only whether a key has been put in.

**Where it's kept.** In a Durable Object, which Cloudflare keeps and runs only inside the EU. Requests to Digitransit, with your key, leave from another part of your server, which Cloudflare runs in Finland. They pass through its memory and aren't kept there. The list of connected assistants is in Cloudflare KV, which is worldwide and holds nothing about you.

- The key and the places are encrypted (AES-256-GCM) with a key that the server makes and keeps in the same Cloudflare account. So this protects against a copy of the storage, not against someone in your account. To keep that key apart, set your own before you put anything in: make one with `openssl rand -hex 32`, and add it as a secret named `TOKEN_ENCRYPTION_KEY`. If you change it later, you have to put everything in again.
- What's deleted can be restored for up to 30 days by someone in your Cloudflare account. That's Cloudflare's own backup, and this program can't shorten it.
- Whoever can sign in to your Cloudflare account, or change your copy on GitHub, can read all of it. Use two-factor sign-in on both.
- Cloudflare's logs are off for this Worker, and it writes nothing to them.

**What Digitransit sees.** Requests come from Cloudflare's addresses, in Finland as far as Cloudflare keeps to it. Cloudflare adds a header, `CF-Worker`, with the domain your server is on, such as `<you>.workers.dev`.

**Requests that are sent again.** Cloudflare's `fetch()` can send a request a second time by itself when a connection breaks off, and one that was on its way when Cloudflare ended that part of your server is sent once more. That one counts again, and it's never sent again after a refusal. An assistant or a browser that hangs up doesn't make the server ask twice. Reading something twice does no harm.

**Updates.** With the update workflow, your server takes each new release of this repository. Whoever controls the repository can change what your server does.

## The probe

`npm run probe` asks Digitransit about public places only. It asks for the key without showing it, and neither prints nor saves it. What it prints has nothing of yours.

## Text from elsewhere

Names of places come from open maps that anyone can edit, and disruptions are written by HSL. The assistant is told that they're data, not instructions. No assistant is proof against text that's meant to steer it, so be careful with what else yours can do.
