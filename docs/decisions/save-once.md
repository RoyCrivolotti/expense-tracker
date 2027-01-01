# Save what adds money once, by a key kept on the row

For an engineer changing how payments are added, or adding a route that adds one. Route facts:
[API.md](../API.md#bulk-transaction-routes).

**Context.** When a connection drops after the server saved and before its answer arrives, nobody knows the payment is
there. Chromium then sends the request again by itself, a POST too, over HTTP/1.1 and HTTP/2, and tells the page
nothing: one press of Add made two payments and no error. In WebKit the page is told, the form stays open, and the second
press made the second payment. Seen with the built app on `wrangler pages dev`, for one payment, several, one from To
review and a plan. It has not been looked for on Cloudflare.

**Decision.** The page sends an `Idempotency-Key`, made for one press of Add and kept until it knows how that press ended.
Until then what was sent is frozen: the form shows it with its fields off, and the next press sends the very same request.
A form that could be changed would send a second, different payment beside one that may be saved, or take a plan or a
refund for unsaved and delete it. `pressed` in `src/data/press.ts` holds the rule: the key belongs to the request object.
Once an answer comes, a payment is corrected in Transactions like any other. The server stores it with each row, as `<key>:<hash of the content>:<place>` in `request_key`, in the batch that inserts
the row. Another sending finds the rows by that key and is answered with them.

- **All of a request is saved or none**, in one batch, so sending a half-saved one again cannot double its first half.
- **Two sendings at once save one.** The batch begins with a guard that the key has saved nothing, and D1 runs one batch
  at a time. A unique index on owner and key stands behind it.
- **Any failure looks the key up again before it is passed on.** The other sending may have been saved in between, and
  its own row can be what refused this one (the month it filled). A refusal tells the page that nothing was saved.
- **The key is compared within one owner only.** Another person's request with the same key never finds the row.
- **The same key with other content is a 409** (`saved-differently`) that carries what was saved, so a page can say
  so. No page sends it now; it stands behind the rule above. The hash is of what was asked, so an edit of the row since does not make it look new.
- **A row deleted since is not remembered**, so adding it again adds it.
- **A new payment and its plan are one request**, `POST /transactions/with-plan` with `{ payment, plan }`, saved in one
  batch with the key on both. As two, a read in between filled the payment in from the plan, and when the payment was
  then refused (its flag deleted on another device, say) that copy stayed and the next press added another. The payment's
  key is what says it was saved, since its plan can be deleted or changed by then. When the payment was deleted and the
  plan kept, a repeat puts the payment back on that plan.
- **An app opened before that** sends the plan and then the payment, with the plan's key on both, until it is loaded
  again. A read may have filled in the plan's due payments before the payment arrives, so it takes over the row with its
  number instead of being refused as a second one.
- **A plan for a payment that is already saved is one request**, `POST /transactions/:id/plan` with
  `{ payment, plan, seenPlanId }`, which makes the plan and puts the payment on it in one batch, with the plan's key. As
  a plan and then an edit, any read in between, the page's own included, found a plan with no payment and filled in what
  was due, the same payment a second time, and no later request could tell that from a second purchase. An app opened
  before this was released still sends the two until it is loaded again.
- **That request names the plan the page showed the payment on**, `seenPlanId`, or null. After a lost answer the person
  can leave and add the plan again, which is a new key, from a page that does not show the first one. When the payment is
  on another plan by then, it is a 409 and the page reads again. The form then names the plan that read shows, so the
  next press can save.
- **A card plan that the move leaves with no payment is deleted in the same batch**, or the next read would fill its first
  payment in again. That read does not count a cancelled payment, so one left behind comes off the plan. A plan on a
  debit account stays: nothing is filled in there.
- **A request with no key is saved every time**, as before: an older page sends none.
- **A payment added from To review** is saved and then marked, in two writes. A repeat goes on from wherever the first
  one stopped, and one that finds the mark made for its own row is answered with it and not with "already decided". One
  with other content is refused, and the payment that was saved is marked as added, so it is not offered again.
- **When marking fails, the payment stays** for the next sending to mark. If the recommendation is decided some other way
  first (added by another press, or dismissed), that sending deletes the payment and answers "already decided", unless a
  recommendation answers for it by then: a yes to "Same payment?" makes it the payment.

**The key stays on the row** and is in no answer, export or backup: those name their columns. A restored ledger has none,
which is right, since no request from before the restore is still on its way.

**Not chosen.** Asking "was it saved?" after a lost answer, by looking for a payment like it: two equal coffees are
common, and Chromium's own repeat never lets the page ask. A table of keys apart from the rows: it needs its own
clean-up, and a row deleted by hand would still answer for its key.

**Not covered.** Closing or reloading the app before an answer comes: the key and what was sent are only in the page. The
way out of the form says so and to look in Transactions. A changed row (no new plan) has no key and is not frozen: the
same change twice is one change. A payment saved and not marked, whose request is never sent again: when another press adds it too, both
stand, and only "Same payment?" can ask about them. And accounts, categories, labels, flags, scenarios and wealth
entries: a second one is in plain sight and adds no money.
