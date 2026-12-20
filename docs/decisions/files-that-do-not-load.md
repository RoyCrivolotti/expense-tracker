# A file that does not load is told to the person, with a way on

For an engineer adding a part that loads later, or changing how the app starts. The check is
`npm run verify:load-failures` ([TESTING.md](../TESTING.md)).

**Context.** The app starts with a few files and fetches the rest when they are needed. One can be missing: a connection
drops on a first visit, before the service worker has them all, or a page is left open across a deploy and asks for a file
the server no longer has. Cloudflare Pages answers that with the app's page and status 200. Three things about browsers
shape the answer:

- A module that failed to load stays failed for as long as the page is open. The same file at another address is a new
  one, but the files it imports keep theirs, so a page can repair one missing file and not a missing dependency.
- WebKit keeps the answer it got for a preloaded file across reloads, a failed one or the app's page included, and then
  does not ask the server again. Only a request that goes past its cache replaces what it kept.
- While a file of the start is on its way, WebKit paints nothing until the page holds about 200 letters or a drawing. A
  short message put there is in the page and not on the screen.
- WebKit runs the app without waiting for its stylesheets, and Chromium does once the first ask for one has failed. The
  failure can then come after the app is drawn. While a stylesheet is on its way neither paints anything, WebKit not even
  during a second ask.
- React unmounts the whole app when a part throws and nothing catches it, which is a blank page.

**Decision.**
- Everything loaded later goes through `loadPart` (`src/boot/loadPart.ts`), or `chunked` for a component. It asks for the
  file, and its stylesheet, once more at a fresh address, and then fails for real. Lint refuses a bare `import()`.
- A component loaded later is drawn inside a `ChunkBoundary`, which says what did not load and gives a button. The button
  asks in the page first, which loses nothing, and then reloads. After 15 seconds with no answer it says the same, and
  the part still opens if it comes.
- The page reloads itself at most once per build in a tab (`reloadOnce`), and only for a part somebody is waiting for.
  The start and the app share that one, kept in `sessionStorage`; without storage there is none. The tab remembers every
  build that has used its reload, since a server can hand out two in turn while a deploy spreads.
- No reload, by itself or by the button, happens unless the server answers, with something other than an error of its own,
  or with no answer a service worker holds the page. Before it, every file the page named is asked for past the cache, for
  WebKit's sake (`reloadWouldHelp`).
- Those answers can take many seconds, and the app is in use meanwhile. So what is open is looked at when they are in, not
  at the press: neither kind of reload goes over an open dialog, a form in the page or a field being typed in
  (`updateReloadHold.ts`). The message stays, to be pressed again. Unsaved edits in Goals stop the automatic one, and the
  button asks about them. From then until the new page comes the old one takes no input (`reloadPage`), and if none comes
  in 10 seconds the reload is called off. At the start the message is there then, with its button.
- The sheet that signs in again (`SignInAgain.tsx`) is the one part whose message has no button to reload: it is asked for
  over a form that could not be saved. A toast says it, and the notice that opened the sheet is back with its own button.
- The 15 seconds are for a file. The up to 10 that the app waits when a sign-in was left unfinished in another tab
  ([SIGN-IN-BROWSER.md](../SIGN-IN-BROWSER.md)) are a wait for the server with the mark on the screen, and no message comes
  over it.
- A script written into `index.html` (`src/boot/startGuard.ts`, put there by `vite.startGuard.ts`) does the same when the
  app's first files are what is missing. It minds only the app's own files: a browser extension's script or stylesheet, or
  one the host adds, may fail or never come.
- The start is over when the app is drawn and has its stylesheets, so one that fails or never answers is told also once the
  app is drawn. The message covers the app until they are there, and the pending ones are made `print` meanwhile, which
  lets it be painted. If the person has pressed or typed anything in the app without its styles, it does not reload by
  itself. A press on the button gets the stylesheets in the page first, which loses nothing: it asks again for one that has
  failed, leaves one that is on its way to come, and reloads if they are not there after 20 seconds.
- A form is opened only once every part it can come to need is there (`useSeedParts`), so no file can fail under
  something half typed.

**Consequences.**
- After a reload the app opens on the Dashboard, whichever screen asked for the file.
- An update of the app also waits while Goals holds unsaved edits, as it does for an open form. A new form drawn in the
  page, not in a dialog, has to hold it back itself (`useHoldUpdateReload`).
- A part that adds to a screen and is not one (the marks on the recurring card) may be missing without a word.

**Not chosen.**
- Fetching every file before importing it, so that no failure is ever remembered: it doubles the requests of every normal
  visit.
- More automatic reloads: a file that is gone for good would reload the page for as long as they last, and a second one
  has not brought what the first did not.
- Putting a failed sign-in's hand-over back in the address for the reload: it would be in the history.
