# Checking the Access sign-in — expense-tracker

For an operator of the app: it checks the signed token Cloudflare Access adds to every request, and answers a 503 on
every route until it can.

## What is checked

A request that passed the Access login carries the person's email twice: in `Cf-Access-Authenticated-User-Email`, which
is plain text, and in `Cf-Access-Jwt-Assertion`, a token Access signs. The header is not proof of anything: a request
that reaches the app without passing Access can carry any value in it. Cloudflare's own advice is to validate the token
for that reason, so the app believes the header only after the token is checked. A request is a 401 unless its token is
RS256, signed by a key the team publishes, issued by the team, for this application, not expired, and names the same
address as the header. The answer never says which of these failed; the log does, without the token.

Access admits any Google account by design: the sign-in is authentication only, and a stranger who signs in is then
asked to request access, which the owner approves by hand. The allow-list in D1 (`allowed_users`) is the authorisation,
not Access.

## The settings

Two variables on the Pages project:

- `ACCESS_TEAM_DOMAIN`: `<team>.cloudflareaccess.com`. In the Zero Trust dashboard: Settings, General, Team domain.
- `ACCESS_AUD`: the application's Audience tag. In the Zero Trust dashboard: Access, Applications, the application's
  configuration, the Application Audience (AUD) tag. The dashboard moves it between releases, so look for that name.

The team domain is read as a hostname with at least one dot, in any case, with an optional `https://`, trailing slashes
and surrounding spaces, so a real `<team>.cloudflareaccess.com` is never refused. The name alone, a path, a port or
`http://` are not hostnames.

Both are required. With either missing, blank, or a team domain that is not a hostname, every request is a 503 with a
generic message, and the log names the setting that is wrong without printing a value. The names must be spelled
exactly: a misspelled name, or a pair saved in Preview instead of Production, reads as not set, and the deployment then
refuses everything instead of trusting the header.

The one exception is a request to `localhost`, `127.0.0.1` or `[::1]`, where Access does not run: with the settings
unset it is identified by the header alone, so the tests and `npm run dev:local` need no settings (there, `localhost` is
a host of the app's own sign-in, and the header counts on `127.0.0.1`). A deployed request
reaches the app only through a hostname Cloudflare routes to the project, so it never arrives with one of those hosts.

Every environment that serves the app needs the pair: the Production and the Preview variable sets of each Pages
project. A Preview deployment of a project whose Access application does not cover it has no token to offer, so it
answers 503, which is the intended state.

## Turning it on

1. Set both on the staging project first, in the **Production** variable set (the project's Settings, then Variables
   and Secrets) and, so that branch previews work, in the **Preview** set.
2. Deploy again. A variable change applies from the next deployment and not to the one already live. Use the repo's own
   routes: `npm run deploy:dev` for staging and `npm run deploy` for production, each from the `main` branch (from any
   other, wrangler makes a Preview deployment, which reads the Preview variables), or a merge to `main`, which deploys
   both.
3. Check it took:
   - The deploy workflow probes for missing settings itself (see "The check after a deploy" below).
   - Signing in on the real hostname still loads the data. Only this catches a wrong value.
4. Then do the same for the production project.

A hostname Access does not protect carries no token, so every request there is a 401. That is the point on an address
people should not reach, and the reason not to set the variables for an environment that is used on one. The installed
phone app must be installed from the custom domain: one installed from a `*.pages.dev` address stops loading data.
Each Access application has its own tag, so a project that serves hostnames of two applications cannot use one.
`npm run dev:local` has no Access; leave them unset there.

## The check after a deploy

`deploy.yml` ends with a probe of each project's bare `pages.dev` host after it deploys: one request with a made-up
address in `Cf-Access-Authenticated-User-Email` and no token. It passes only on a 401, retrying a timeout or a transient
error first. Anything else fails the job with a one-line message and no response body: a 503 means the settings are
missing for that deployment, a 200 or 403 means the token is not being checked. The address is on no allow-list, so even
a failing probe cannot read data. The probe checks the project's production deployment only, not each preview.

The probe sends no token, so a wrong `ACCESS_AUD` or team domain still answers 401 and passes. It catches missing or
unusable settings and a deployment that believes the header, not a wrong value. Signing in on the real staging site,
and seeing the data load, is the check for that.

## Reading the log

`npx wrangler pages deployment tail --project-name <project>`, run from the repo with the same Cloudflare login the
deploy scripts use, streams the project's function logs. The lines this check writes start with `access:` and name the
problem (which setting is wrong, that a token was missing, expired or for another application). They never print the
token or the value of a setting.

## With no network

This is how it is at the old address. On a host of the app's own sign-in the saved copy opens the same way, and what
takes it off the device is in [SIGN-IN-BROWSER.md](./SIGN-IN-BROWSER.md).

The app asks for the person's access before anything else, and with no network nothing can answer. A device that holds a
saved copy of someone's data then opens the app on it, for the person the copy names, read-only, with a line that says
when it was saved and that nothing can be changed until there is a connection. A network that takes the request and
never answers (a train, a Wi-Fi that wants a sign-in first) is treated the same once the server has had four seconds:
the page cannot read who is signed in, so it shows no copy before the server has said or has had that time. The app
asks again when the person refreshes, and an answer that comes late still counts. If it names the same person, the app
reads their data where it is; if it names someone else, or refuses, the copy leaves the screen. Offline nothing can confirm who is
holding the phone, so whoever can open the installed app on an unlocked device reads the last person's figures there.
The device's own lock is what protects them, and turning this check on does not change that. A device with no copy says
the person is offline and offers Try again only. A ledger copy of a large ledger holds the rows of the months last
read and the totals of the rest, and the app says which months it has rows for.

A copy opens only for the person it names, and copies that name two people open for neither. The copy that older
builds kept of the whole dataset (`latest`) does not count: the app cannot open it, so a device that holds only that
one gets the connection screen, and the next ledger saved there removes it.

The access check removes every copy on the device when it refuses the person: a 401 or 403, an answer that they are
not allowed, or one that lets them in without the Expenses group (the owner always has it). Signing out removes them
all as well. Loading the data does the same for the signed-in person: a 401 or 403 to a read of the ledger, when it
opens or on a refresh, removes their copy, takes the data off the screen and asks for their access again. Opening the
app for one person removes a copy that names another. A 503 is the server failing and says nothing about the person,
so it leaves the copy and shows the "Couldn't check access" screen. A session that has ended leaves the copy too:
Access answers the app's request with a redirect to its sign-in page, which is no refusal of the person. The access
check does not follow redirects (`fetchAccessStatus`), so it can tell Access asking for a sign-in from a network that
does not answer. The copy opens read-only, and a notice that floats over the foot of the page says "Your sign-in has
ended" with a "Sign in again" button (`signInEnded.ts`). The button asks the network for the page the person is on,
marked as a navigation made to sign in (`signInAddress.ts`). The service worker gives that navigation no time limit,
since the shell would open the app on the same copy with the same button, so Access answers it with its sign-in page
however slow the connection is, and then sends the person back, where the app takes the mark off the address. The app
never goes there by itself: a Wi-Fi that wants a sign-in of its own cannot be told apart for certain, and its page may
not load. The notice goes when the server names the person. It gives way to the usual "Showing saved data" banner when
a later request fails or gets no answer, and to the offline banner when the browser says the network is gone. While the
server has not said who the person is, the app asks it once more when the browser reports the connection back (its
`online` event, not a timer), so an app opened with no network shows the notice, or comes up to date, with no refresh.
With no copy, the screen says the session may have expired and offers "Sign in", which is the same marked navigation.
Every other request follows redirects, so one made after a session has ended fails as it does with no network. If the device's store has not answered after three seconds, the lookup gives up and the screen says the person
is offline. With a server that answers, the copy is what the app shows first, read-only, for the moment its data takes to
arrive. With the network back, refreshing asks for the person's access and reads the data again.

## Going back

There is no setting that turns the check off. If everyone sees "Couldn't check access", or the app cannot load, put
back the last pair that worked, or correct the one that is wrong (a recreated Access application has a new tag), and
deploy again the same way. Deleting the variables does not help: the app then answers 503 everywhere but on localhost.

To restore service before the next deploy, use Pages' rollback to an earlier production deployment whose variables were
right; a deployment keeps the variables it was built with. Server data is untouched either way. A device refused with a
401 or 403 drops the offline copy it kept and loads it again once access works; a 503 leaves the copy where it is.

## Keys

The team's public keys come from `https://<team>/cdn-cgi/access/certs`. They are kept in memory for an hour, and fetched
again, at most once a minute, when a token names a key that is not held, so a key rotation is picked up. If the fetch
fails, keys already held go on being used; with none held a request is a 503, since an identity that cannot be checked
is not let through.
