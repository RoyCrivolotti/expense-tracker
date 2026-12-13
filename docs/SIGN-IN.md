# Keel's own sign-in — expense-tracker

For an operator of the app: the settings that let people sign in with Google or with Apple, where each value comes
from, and what the server does while one is missing.

## The provider settings

Set per environment on the Pages project: its Settings, then Variables and Secrets, in the Production set and, for
branch previews, the Preview set. A secret can also be set with `wrangler pages secret put <NAME>`. None of them is in
the repo, and the capture Worker gets none.

| Name | Kind | What it is |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | variable | The Google OAuth client's id |
| `GOOGLE_CLIENT_SECRET` | secret | That client's secret |
| `APPLE_SERVICES_ID` | variable | The Services ID, Apple's `client_id` for sign-in on the web |
| `APPLE_TEAM_ID` | variable | The Apple developer team's id |
| `APPLE_KEY_ID` | variable | The id of the key enabled for Sign in with Apple |
| `APPLE_PRIVATE_KEY` | secret | That key's `.p8` file (a PKCS#8 P-256 key) |

**Google.** In the Google Cloud console, APIs and Services, Credentials: an OAuth client ID of the type "Web
application". Its page shows the client id and the secret.

**Apple.** In the Apple developer account, Certificates, Identifiers and Profiles: the Services ID's identifier, and a
key with Sign in with Apple enabled, whose id is shown beside it. The `.p8` file can be downloaded once, when the key is
made. Its contents may be pasted with or without the `BEGIN` and `END` lines, and with line breaks either kept or
written as `\n`. The team id is on the account's Membership page.

Apple asks for a "client secret" that is a short signed token, not a fixed value. The server makes one from the key for
each call to Apple and lets it live five minutes, so there is nothing to renew: a new key means a new `APPLE_KEY_ID`
and `APPLE_PRIVATE_KEY`, and nothing else.

The keys that check what Google and Apple send back are the ones each publishes at a fixed address in the code. No
setting changes where they come from.

## While a setting is missing

A provider is configured only when every one of its settings is set and not blank. Until then it is not offered, and
anything that would call it answers 503; the log names the missing setting and never prints a value. An
`APPLE_PRIVATE_KEY` that is not a P-256 key is treated the same way. One provider missing never affects the other, and
a half-configured provider never falls back to something weaker.

The names must be spelled exactly: a misspelled name, or a value saved in the Preview set only, reads as not set.
