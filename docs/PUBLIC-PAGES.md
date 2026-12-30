# The public pages

For a contributor changing the privacy policy, the terms or the support page, and for the operator who sends people to them.

`/privacy`, `/terms` and `/support` are `public/privacy.html`, `public/terms.html` and `public/support.html`, with their
stylesheet and font in `public/pages/`. `config/public-pages.json` is the list of them, which the build, the service
worker and the checks read; a test fails for a page that is not on it. The iPhone app, its App Store page and Google's
sign-in settings link to them, so they open for someone who has never signed in and with scripts off. Cloudflare Pages
answers `/privacy` with `privacy.html`, and any path it has no file for with the app.

## Rules

- **No page promises what the app does not do.** A change to what Keel keeps, for how long, or who receives it changes the
  privacy policy in the same pull request.
- **What is not settled or not built is marked**, with `<mark>`: `[To fill in: ...]`, `[Not true yet: ...]` or, for a setting
  only the live account shows, `[To confirm in the Cloudflare account: ...]`. `scripts/publicPages.test.ts` lists every mark,
  so one goes from the page and from the test together. A merge publishes the pages, marks included. **None may be left on
  a page once production has a host in `SESSION_HOSTS`** ([below](#going-live)), or when a link to them goes to Apple or
  Google. No page has another use for a square bracket: the checks take one for a mark whose `<mark>` was lost.
- **The date on the terms page is the version people accept** ([SIGN-IN-NEW-LEDGER.md](./SIGN-IN-NEW-LEDGER.md)), so a new one
  changes `TERMS_VERSION` in the same pull request.
- **No script, no `<style>`, nothing from another site**, as the [Content-Security-Policy](./CONTENT-POLICY.md) asks. Links out
  are fine.
- **Nothing of the app's bundle.** Colours are copied from the app's and the font is a copy under a fixed name, and the test
  holds both to the originals. The dark page's colour is the app's, written by `npm run theme:dark-page`. Light or dark is the device's, since only a script can read the choice saved in the app.
- **The contact address stays between the `email_off` comments.** Cloudflare can replace an address in a page by a script that
  writes it back, and with scripts off nobody could read it. In the iPhone app an address cannot be tapped (`mailto:` is
  [refused](./IOS-APP.md)), so it has to be written out as text.
- **Something stays in `#root`.** The iPhone app takes a page of Keel's with nothing there for one that failed.
- **The service worker leaves them alone** (`isShellNavigation`, and `globIgnores` in `vite.config.ts`), so the text is always
  the server's. With no network they do not open.

## Where they can be read

On a host of the app's own sign-in they are open to everyone, since [that check](./SIGN-IN.md) is on the API alone. **Cloudflare
Access must not cover that host**, or they ask for a sign-in like everything behind it. On a host that Access does cover, the
same three paths answer with the pages, after Access has let the person in; until these files existed they answered with the
app, as every missing path does.

## Going live

Two checks keep a page with a mark off a live host. `npm run deploy` stops before the upload while production has a host in
`SESSION_HOSTS` and a page has a mark, or when Cloudflare's answer does not say which hosts there are. After a deploy,
`probe-session-hosts.mjs` asks each host of both projects for the pages; a mark fails it on production and is a warning on
staging, where the sign-in is tried first.

Some marks wait for the address to be public, so the last ones go with the switch, in this order:

1. Have the change that removes the last marks ready to merge, its checks green, and no other deploy running.
2. Set `SESSION_HOSTS` on the production project. Pages gives it to the next deploy, so nothing changes yet.
3. Merge that change at once. Its deploy brings the host and the finished pages together.

Any other merge between 2 and 3 stops at its first upload, and staging, the backup Worker and the capture Workers are not
deployed either. To let one through, clear the variable.

`npm run verify:public-pages` opens them in Chromium and WebKit ([TESTING.md](./TESTING.md)).
