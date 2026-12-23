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

Allow all its tools: they only read.

For any way, departure or disruption in the Helsinki region, ask \`hsl_plan_journey\`, \`hsl_departures\` or \`hsl_disruptions\` each time, also when you think you know the answer. Pass on lines, directions, stops and times exactly as they come.

If the key is missing, \`hsl_settings\` gives the address of the page where the user puts it in. Never ask for it in the chat.

## Check

Run \`hsl_plan_journey\` from "Helsinki Central Station" to "Helsinki Airport", and tell the user in a sentence what you found.
`;
