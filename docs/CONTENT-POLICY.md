# The page's Content-Security-Policy

For contributors: what the browser is told a page of Keel may load and contact, why each part is as narrow as it is, and how to change it.

The policy is one line in `public/_headers`, which Cloudflare Pages sends with every static file. A script that somebody managed to put in the page does not run, and the page's requests, pictures and forms reach nobody but Keel. With the app's own sign-in that matters more than behind Cloudflare Access: the iPhone app and the proof for changing a sign-in both trust code in the page ([SIGN-IN-CHANGES.md](./SIGN-IN-CHANGES.md)).

| Part | Allows | For |
| --- | --- | --- |
| `default-src 'none'` | nothing | Whatever the rest does not name: frames, plug-ins, sound and video |
| `script-src 'self'` and one hash | the app's files, and one script written in the page | The start guard (`src/boot/startGuard.ts`) has to run when no file of the app loads, so it cannot be a file |
| `style-src 'self'` | the app's stylesheets | No `<style>` and no `style="..."` in markup. React's `style` prop, `element.style` and `adoptedStyleSheets` set styles from code, which a policy does not cover |
| `img-src 'self' blob:` | the app's pictures, receipts, and files the person has just chosen | A receipt not yet sent is shown from memory, at a `blob:` address. Receipts come through `/api`, never from R2 itself |
| `font-src`, `manifest-src`, `worker-src` `'self'` | the font, the manifest, the service worker | |
| `connect-src 'self'` | Keel's own API | Also holds the service worker's own requests, since `/sw.js` is sent with the same header |
| `form-action 'none'` | no form is sent by the browser | Every form in the app is handled in code |
| `base-uri 'none'`, `frame-ancestors 'none'` | | Nobody can move the page's addresses elsewhere or show the app in a frame |

**What it does not cover.** Going to another page: Cloudflare Access, Google, Apple and a link out are all navigations, which no part of a policy stops, so a script that did run could still leave with what it knows in an address. Nor does it stop WebRTC, the browser's calls between two people, which such a script could send something through. Google's and Apple's pages have their own policies, and Apple's answer is a form its page sends, so `form-action` here does not apply to it. The API's answers do not carry the policy: they are JSON, or files with a stricter one of their own (`serveHeaders`).

## Where it comes from

- **The hash changes with every build**, since the start guard holds the build's id. `public/_headers` says `'{start-guard}'` and the build puts the hash there (`vite.startGuard.ts`). A script added in any other way stays refused.
- **Offline too.** The service worker keeps `index.html` with the headers it came with, so the saved page has the policy of its own build, and the hash always fits the script beside it.
- **Not on `npm run dev`**, which writes scripts and styles into the page as part of how it works. Something that breaks under the policy works there.
- **Small pictures stay files** (`assetsInlineLimit: 0`), where Vite would put them in the code as `data:` addresses.

## When something is refused

The browser says so in its console, naming the part of the policy. Two to expect:

- A receipt not yet sent, opened in a tab of its own, is shown at the top left and not in the middle: the page around it is the browser's, styled inline, and takes the policy of the page it was opened from.
- A script that a browser extension or Cloudflare adds to the page is refused, and the app starts without it. Switching on one of Cloudflare's features that work by adding a script (Web Analytics, Rocket Loader, JavaScript detections) does nothing here until the policy names it.

## If it breaks the live app

If the app's own files or requests were refused, people would see "Can't reach Keel" or "Can't reach the server" with a button that does not help, and the browser's console would name the policy.

1. Roll back first: Cloudflare dashboard, Workers & Pages, `expense-tracker`, Deployments, the last good one, Rollback. Nothing is built, and a person who presses Try again has the app back. The next merge to `main` deploys the policy again.
2. Then correct the policy as below, or take all of it out by reverting the merge that brought it in: `git log --first-parent --oneline -- public/_headers` names that merge, and `git revert -m 1 <merge>` undoes it. Deleting the line from `public/_headers` is not enough, since the build, `npm run verify` and the check after a deploy all insist on it.

## Changing it

`npm run verify` compares the built policy with the one written out in `scripts/contentPolicyGuard.mjs`, and fails when anything is added, missing or only reported; when a page has another script, a `<style>` or a handler in an attribute; and when the app's files use `eval`, a picture in a `data:` address or a file from another site. So a change is made in both places and in the table above. After each deploy `scripts/probe-policy.mjs` asks production and staging for the page and holds its policy to the same list, since Pages says nothing about a header it drops. Prefer changing the code that needs it: nothing has yet needed `'unsafe-inline'`, `'unsafe-eval'`, `data:` or another site.

`npm run verify:content-policy` then tries it in Chromium and WebKit: fifteen ways to get in, from the network and offline, and every screen, receipt and export with nothing refused. The server it and the other checks of the built app use (`scripts/offlineStart/site.mjs`) sends the build's own headers and is told by the browser of everything refused, and any of them fails for a refusal it did not expect.
