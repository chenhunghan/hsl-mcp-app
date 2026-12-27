# Changelog

## [0.4.3](https://github.com/chenhunghan/hsl-mcp-app/compare/hsl-mcp-app-v0.4.2...hsl-mcp-app-v0.4.3) (2026-12-27)


### Bug Fixes

* the function that sends requests is given back when an answer ends ([#17](https://github.com/chenhunghan/hsl-mcp-app/issues/17)) ([cb1e51f](https://github.com/chenhunghan/hsl-mcp-app/commit/cb1e51ff1d54d9c8427870258e4d494c99633530))

## [0.4.2](https://github.com/chenhunghan/hsl-mcp-app/compare/hsl-mcp-app-v0.4.1...hsl-mcp-app-v0.4.2) (2026-12-26)


### Bug Fixes

* **muse:** leave the list of tools to the server ([#15](https://github.com/chenhunghan/hsl-mcp-app/issues/15)) ([3e8aae1](https://github.com/chenhunghan/hsl-mcp-app/commit/3e8aae1b325b11e2b47a87990f773dfec428a85f))

## [0.4.1](https://github.com/chenhunghan/hsl-mcp-app/compare/hsl-mcp-app-v0.4.0...hsl-mcp-app-v0.4.1) (2026-12-25)


### Bug Fixes

* a refusal counts as soon as it begins, also when the rest is lost ([#13](https://github.com/chenhunghan/hsl-mcp-app/issues/13)) ([ad5712b](https://github.com/chenhunghan/hsl-mcp-app/commit/ad5712ba977ebbad002bf588be4bed25cc686b10))

## [0.4.0](https://github.com/chenhunghan/hsl-mcp-app/compare/hsl-mcp-app-v0.3.1...hsl-mcp-app-v0.4.0) (2026-12-25)


### Features

* ask Digitransit from Finland ([#11](https://github.com/chenhunghan/hsl-mcp-app/issues/11)) ([77fe4f1](https://github.com/chenhunghan/hsl-mcp-app/commit/77fe4f1e3cbe90d4cd6405bb77e870fb0b2b86ab))

## [0.3.1](https://github.com/chenhunghan/hsl-mcp-app/compare/hsl-mcp-app-v0.3.0...hsl-mcp-app-v0.3.1) (2026-12-25)


### Bug Fixes

* a page that's closed while the server starts no longer breaks the next one ([3f23d5b](https://github.com/chenhunghan/hsl-mcp-app/commit/3f23d5bf258db729a8527b7e62c9e357b697d8a0))
* an address with the town first is no longer said to lack its house number ([3f23d5b](https://github.com/chenhunghan/hsl-mcp-app/commit/3f23d5bf258db729a8527b7e62c9e357b697d8a0))
* asked about a line, tell of its closed stops too ([3f23d5b](https://github.com/chenhunghan/hsl-mcp-app/commit/3f23d5bf258db729a8527b7e62c9e357b697d8a0))
* asked about a line, tell of notices for one stop of it ([3f23d5b](https://github.com/chenhunghan/hsl-mcp-app/commit/3f23d5bf258db729a8527b7e62c9e357b697d8a0))
* just after midnight, a time from a few minutes ago is now, not a day or a week later ([3f23d5b](https://github.com/chenhunghan/hsl-mcp-app/commit/3f23d5bf258db729a8527b7e62c9e357b697d8a0))
* say on the page when an address has no house number, before it's saved ([3f23d5b](https://github.com/chenhunghan/hsl-mcp-app/commit/3f23d5bf258db729a8527b7e62c9e357b697d8a0))
* tell every time that a notice is for, not only the first ([3f23d5b](https://github.com/chenhunghan/hsl-mcp-app/commit/3f23d5bf258db729a8527b7e62c9e357b697d8a0))
* with a stop's departures, tell what's wrong with a line at that stop ([3f23d5b](https://github.com/chenhunghan/hsl-mcp-app/commit/3f23d5bf258db729a8527b7e62c9e357b697d8a0))

## [0.3.0](https://github.com/chenhunghan/hsl-mcp-app/compare/hsl-mcp-app-v0.2.0...hsl-mcp-app-v0.3.0) (2026-12-25)


### Features

* assistants may use this in routines, and are told to be proactive ([#8](https://github.com/chenhunghan/hsl-mcp-app/issues/8)) ([c3aa8ba](https://github.com/chenhunghan/hsl-mcp-app/commit/c3aa8baf743ea7cdae6309b815d2f404d1b1eb54))


### Bug Fixes

* ask which of two shops near each other is meant ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* call a walk better than any ride only when it is ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* delete only the place that the page names ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* don't call a new key refused, or end a pause, because of a late answer ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* find a saved place by the name you gave it ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* keep no key after everything was deleted, also when it was still being checked ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* keep two places apart whose names are signs, such as 🏠 and ❤️ ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* know "Central Station, Helsinki" as well as "Helsinki Central Station" ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* leave out journeys that have already left when you want to arrive by a time ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* list one line's departures without a hole ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* never say that there are no disruptions or departures when that couldn't be found out ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* plan for the time you asked for when the assistant leaves the other one empty ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* say it when a place has another postcode than the one you gave ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* say with a stop's departures that there's a strike or that a line stands still ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* take a time that has just passed as now, and say it when another day is taken ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* tell of a strike or a stopped metro when asked about one line ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))
* understand lines in more words, such as "the M1", "ferry 19" and "the metro" ([6184fd9](https://github.com/chenhunghan/hsl-mcp-app/commit/6184fd986c0d23a74d1b62b9cc8e10ef55d80b2b))

## [0.2.0](https://github.com/chenhunghan/hsl-mcp-app/compare/hsl-mcp-app-v0.1.1...hsl-mcp-app-v0.2.0) (2026-12-23)


### Features

* show at once that a pressed button's answer is on its way ([#4](https://github.com/chenhunghan/hsl-mcp-app/issues/4)) ([5e9be6a](https://github.com/chenhunghan/hsl-mcp-app/commit/5e9be6ac7a4ce3419fa4cb2eb73974c51141ee69))


### Bug Fixes

* let assistants use the newest protocol on Cloudflare too ([5e9be6a](https://github.com/chenhunghan/hsl-mcp-app/commit/5e9be6ac7a4ce3419fa4cb2eb73974c51141ee69))
* tell Muse that access is renewed at the token address too ([5e9be6a](https://github.com/chenhunghan/hsl-mcp-app/commit/5e9be6ac7a4ce3419fa4cb2eb73974c51141ee69))

## [0.1.1](https://github.com/chenhunghan/hsl-mcp-app/compare/hsl-mcp-app-v0.1.0...hsl-mcp-app-v0.1.1) (2026-12-23)


### Documentation

* make the project easier to find, and list releases in the MCP registry ([#2](https://github.com/chenhunghan/hsl-mcp-app/issues/2)) ([b1c0f80](https://github.com/chenhunghan/hsl-mcp-app/commit/b1c0f80ada137e33e591a149129455d696ffb3f5))

## 0.1.0 (2026-12-23)


### Features

* a probe that shows how Digitransit really answers ([a847821](https://github.com/chenhunghan/hsl-mcp-app/commit/a84782174c6b3febba61d6e867d16b6593453a8d))
* journeys, departures, disruptions and places as HSL's page has them ([294dba6](https://github.com/chenhunghan/hsl-mcp-app/commit/294dba6ade4691c4984ffb1e484c217f58d08f81))
* the server on a person's own computer and in their own Cloudflare account ([36c856e](https://github.com/chenhunghan/hsl-mcp-app/commit/36c856ebe34a0e38c6e55cc9b992c9fafaacd143))
