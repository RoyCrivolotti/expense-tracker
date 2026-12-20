# The public pages

For a contributor changing the privacy policy, the terms or the support page, and for the operator who sends people to them.

`/privacy`, `/terms` and `/support` are `public/privacy.html`, `public/terms.html` and `public/support.html`, with their
stylesheet and font in `public/pages/`. The iPhone app, its App Store page and Google's sign-in settings link to them, so
they open for someone who has never signed in and with scripts off. Cloudflare Pages answers `/privacy` with
`privacy.html`, and any path it has no file for with the app.

## Rules

- **No page promises what the app does not do.** A change to what Keel keeps, for how long, or who receives it changes the
  privacy policy in the same pull request.
- **What is not settled or not built is marked**, with `<mark>`: `[To fill in: ...]`, `[Not true yet: ...]` or, for a setting
  only the live account shows, `[To confirm in the Cloudflare account: ...]`. `scripts/publicPages.test.ts` lists every mark,
  so one goes from the page and from the test together. A merge publishes the pages, marks included. **None may be left when a
  host goes into `SESSION_HOSTS`**, or when a link to them goes to Apple or Google.
- **No script, no `<style>`, nothing from another site**, as the [Content-Security-Policy](./CONTENT-POLICY.md) asks. Links out
  are fine.
- **Nothing of the app's bundle.** Colours are copied from the app's and the font is a copy under a fixed name, and the test
  holds both to the originals. Light or dark is the device's, since only a script can read the choice saved in the app.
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

`npm run verify:public-pages` opens them in Chromium and WebKit ([TESTING.md](./TESTING.md)).
