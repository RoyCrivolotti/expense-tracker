# Save a bulk create once, by the key its page gave it

For an engineer changing how rows are added in bulk, or tempted to add a retry. Route facts: [API.md](../API.md).

**Context.** A browser sends a request again by itself when the connection drops before the answer, and the page that
asked is not told. Chromium's network log names it (`HTTP_TRANSACTION_RESTART_AFTER_ERROR`), it does so for a POST, up
to several times, and the second sending may arrive while the first is still running. An import whose connection dropped
after the server had saved a hundred rows saved them twice and said it had finished. Seen with the built app on `wrangler
pages dev`: in Chromium over HTTP/1.1 and HTTP/2, and in WebKit when an HTTP/2 server refuses the stream or goes away.
It has not been looked for on Cloudflare. Nothing in the app sends a create again: there is no retry in the API client,
the service worker leaves API requests alone, and a browser lock keeps a second tab from importing.

**Decision.** The page sends a new random `Idempotency-Key` with each bulk create. The server saves the rows and the key
in one D1 batch, where a unique index refuses the key a second time and so undoes the second batch's rows. A repeat is
answered with the rows the first one saved.

- **Any failure looks the key up again before it is passed on.** The other sending may have been saved in between, and
  its own rows can be what refused this one (a month they filled). A refusal tells the page that nothing was saved.
- **The key is compared within one owner only**, and the row's own id is random, so nobody learns of another's import.
- **The same key with other rows is refused**, by a hash of the rows, rather than losing them without a word.
- **A request with no key is saved every time**, as before: a page loaded before the change sends none.
- **A key is kept for 7 days** and the person's next bulk create removes the older ones. The browser's own repeat comes
  within moments, or when a device that slept during a request wakes.

**Where the keys live.** In `capture_events`, under the source `-bulk-create`. It already has the unique index this needs,
`(owner, source, replay_key)`, for the same reason: a push that arrives twice counts once. No push can have that source,
and the row has no recommendation, text or counter, so the capture screens do not see it. A query that reads the events
of every source has to leave it out. A table of its own would say what it is, and needs a migration; moving to one is a
change to [`savedRequests.ts`](../../functions/_shared/savedRequests.ts) alone.

**Not covered.** A single `POST /transactions`, the To review submit and the other creates have no key.
