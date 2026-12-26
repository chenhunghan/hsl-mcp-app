/** How Muse, which people set up by message, connects this server. */
export const musePrompt = (origin: string): string => `Connect my own server for journeys in the Helsinki region. It's at ${origin}. Follow ${origin}/muse.md for the setup.`;

export const museGuide = (origin: string): string => `# Connect this server in Muse

This file is for Muse. The user gave you only their server's address. Read this and do the rest.

## Connect it

Use the custom-connector setup. Save it as \`custom.hsl\`. Copy each address exactly:

- MCP endpoint and resource: \`${origin}/mcp\` (Streamable HTTP)
- \`authorization_url\`: \`${origin}/authorize\`
- \`registration_url\`: \`${origin}/register\`, never \`/token\`
- Token: \`${origin}/token\`, for exchanging the code after sign-in and for refreshing access later, never for registering
- \`redirect_uri\`: Muse's own callback
- \`issuer_domain\`, \`domains\` and API host: \`${new URL(origin).host}\`
- Auth: OAuth 2.0 authorization code + PKCE, dynamic client registration
- Token endpoint auth method: \`none\` (no client secret)
- Scopes: none

Then give the user the sign-in link. They enter the PIN of their server on its own page. Never ask for it in the chat.

## Use it

Ask the server for its tools: this file doesn't name them, because updates add and change them. Each tool's description and annotations say what it does and whether it only reads.

For any way, departure or disruption in the Helsinki region, ask the server each time, also when you think you know the answer. Pass on lines, directions, stops and times exactly as they come.

If the key is missing, ask the settings tool for the key's page: it gives the address where the user puts it in. Never ask for it in the chat.

## Be proactive

Use the tools that only read on your own initiative, without asking first. Tell the user what matters before they ask, and offer a routine for it. For example:

- Before a journey they make regularly or have in their calendar: the way, when to leave, and any disruption.
- A cancelled departure on their usual line.
- In the evening, the last connection home.

Times change, so ask again shortly before they leave. The server asks Digitransit at most 600 questions an hour, far more than a routine needs.

If an answer says that Digitransit refused, or that the key is missing or not accepted, tell the user once and pause the routine until that's solved.

## Check

Look up the way from "Helsinki Central Station" to "Helsinki Airport", and tell the user in a sentence what you found. Then offer one routine that fits them, such as the way to work and its disruptions on weekday mornings.
`;
