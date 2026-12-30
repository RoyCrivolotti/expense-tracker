# Reviewing captured payments

For a contributor changing the Dashboard card that turns recommendations into expenses. It covers what the card shows
for each payment, when one tap may add it, and what keeps the list current. The capture key, the routes and
what is stored are in [CAPTURE.md](CAPTURE.md).

## The card

The Dashboard opens with a "To review" card. Folded, it is one line: "N to review" and what is waiting, money in on a
green chip and money out on a red one, in whole euros. It opens to the newest three payments (five on a wide screen), and
stays the way it was left on that device. It is absent when nothing is waiting, and the Dashboard tab carries the count
(the Settings badge still means pending access requests). A payment the bank announced for a day still to come is listed
but not counted, on the card, the tab or the app icon, until that day comes on the phone's clock; a card that lists only
those shows no number, "To review", as the tab shows none. The server counts by that rule too (`dueCount` beside `openCount` on the list). The app works the number out again at midnight and when it comes back to the screen, from the rows it holds and the day the server counted on, and reads the list again, so the number moves with the day even offline. "See all" opens the rest in a sheet, by day. The card and the
sheet are one lazy chunk with its own line in the bundle budget; the list, the count and the undo window live in the main
bundle, so the badge needs no download. The list is read when the app opens (and kept current, below), for every approved
person; for someone who never made a key it comes back empty and the card's chunk is never fetched.

A row is one line and never opens: the amount with its day under it, the name with one note, and one button. With larger
text or on a 320px phone, where the three cannot share a line, the name takes the line (two at most) and the amount and
button go under it at the right. Tapping the row anywhere else opens the review view, which is the add form. What a row says is decided in
[`reviewRowText.ts`](../src/ui/capture/reviewRowText.ts):

- **The name** is the person's own for the merchant, else the merchant as the bank wrote it, else "Unnamed". The list says whether a text
  is a merchant (`named`), by `merchantKeyOf` ([CAPTURE.md](CAPTURE.md), "What it learns"): text that shows an amount with its
  currency is a whole message, and a bank's sentence is never shown as a name, whatever its wording.
- **Announced payments** still to come sit below the rest, after a divider and a small "Announced" heading (a group
  named by it for a screen reader), soonest day first; the review view's pager walks them last too. Their rows show the
  note after "Announced", which the heading already says. On its day one joins the rest. There is no divider or heading
  without one, and a card of only these shows the group alone. The sheet heads their days "Announced · Sun 18 Oct".
- **The note** is the first that applies of a fixed list, in the order `NOTES` gives: a card's bill, then "Announced" for
  a payment the bank announced, then what must be settled before the payment can be added (an amount, a type,
  an account), then what it is (a monthly payment), then
  what is only missing or new, and its category last. What the person must decide is in amber.
- **The totals** leave out what cannot be added up (not in euros, no amount, a direction not known) and count two that may be
  one payment once, leaving out the one a yes removes. They are hidden while more payments wait than are loaded, when a sum would be short.

What each payment becomes is worked out on the device, never stored ([`reviewFields.ts`](../src/ui/capture/reviewFields.ts)).
It takes the list's `suggestion` (below, "What the list suggests") first: its description, category, type, account and
amount. When the suggestion names no description, description and category come from the typed rows the app holds
([`review.ts`](../src/domain/capture/review.ts)): the person's most common ones for the merchant (digit words dropped unless
every word holds one, case and accents folded) over their last 12 months, else the newest row, ties to the more recent. Either way one tap
needs the description given at least twice and strictly more than any other, else "Description not settled". Budget
month, edge days and whether a category or account is still in use are always worked out here.

| | |
| --- | --- |
| **Add** (on the row) | Only when nothing is in doubt. It sends the transaction shown, exactly |
| **Review** (on the row, or a tap on it) | Everything else. It opens the add form, filled with only what the push said, under the bank's whole message (the list's `message`) and one line saying why the payment needs a look. Arrows beside its title ("2 of 6") move to the payment before or after in the list's order without deciding the one on screen, and what was typed for each is kept until the view closes. "Add and next (N left)" counts every other payment still waiting: a save opens the one after, or at the end of the list the one before. Its buttons are a bar that stays in view while the form scrolls |
| **Don't add** (in the review view only) | Removes only that suggestion and creates nothing. It teaches nothing, so the next payment worded like it appears too |
| **Never recommend…** (at the end of the review view) | Mutes the wording of the payment's notification and removes the payment, below |
| **Yes, same** and **No, different** | The answers to "Same payment?", in the list and in the review view: below |

A payment is reviewed rather than added by one tap when: the bank announced it for a later day than its push came, no merchant text, no amount or an amount of zero, a category not
in use or never typed for this merchant, a card not mapped to an account (a card is mapped by answering the question below, once), a currency other than euros (the push's own marker sets it, so a `$18.20` push arrives in dollars and shows "Not in euros"; the amount is not copied into the euro form),
no suggested type or an investment (the user's own money moved), a refund ("Is it a refund?": what was saved for the wording suggests one, or a monthly refund the payment fits, while a plus sign alone gives income; a purchase added as a refund is wrong by twice its amount, so the review view says to choose Expense if you paid it), a merchant with nothing saved under the bank's name for it ("New name", though a row says "No category" first, since there is none either), one
with a single save or typed row ("Saved once" when its one save is the name shown and the person's rows hold no other row
of the merchant, so a second save brings one tap; "Name not settled" when the person gave it two names; else "Still
learning", as for a shop typed by hand for years and saved from a notification once), a name saved only
under another spelling of the shop ("New spelling"), a name that is a
monthly charge of one fixed price when the payment is at another ("Usually 5,99 €", below), a "Same payment?"
not answered yet, a budget month that could differ, a kind of message the person has never added a payment from ("New wording"), or an
amount the wording taught the app to read differently ("Amount re-read").

That last test is one rule: the budget month (the add form's own rule, so the user's rollover day and a settled statement
count) is worked out for the payment's day and for every day the bank might book it on, which are the day before or after
when the payment is within an hour of midnight, and the day its push reached the server. If any of those gives another
budget month the payment is reviewed, and the add form shows a note under the date with both days and a button to move
between them. The payment's time of day is the phone's own, read from `occurredAt` (the endpoint in [CAPTURE-WORKER.md](CAPTURE-WORKER.md)), so
the device's zone does not matter; a row without it counts as next to an edge on the days either side of midnight.

A payment dated by its bank's words (its `localDate` is another day than `occurredAt`'s) shows that day on the row:
"Charges 24 Nov" under the amount for a charge the bank announced and has not made yet ("Arrives 4 Dec" for money coming
in). An announced one, dated after its push came, has the note "Announced" before its day and after it (the day is
beside it, under the amount; written in the note too it was cut on a phone), and always Review: added by a tap it would count money that may not have moved, and when its
charge is reported the two are asked about as "Same payment?" (that charge's notice, and the entry if the announcement
was already added, [CAPTURE-SAME-PAYMENT.md](CAPTURE-SAME-PAYMENT.md)). No day either side of it is in question, so it raises no budget month edge. The add form opens on that day with a
note saying the date came from the bank's message and when the push arrived, and a button that moves the date to the
arrival day.

A notification tapped on the phone opens the app at `/?review=<id>` and the card opens that payment's form as Review would ([PUSH.md](PUSH.md)). The notification says whether the payment is ready by this same test, as far as the server can make it ([PUSH.md](PUSH.md), "What the notification says").

One tap, "Don't add", "Never recommend…", "Mark paid" and the answers to "Same payment?" are held for ten seconds, each
with its own Undo, and nothing is sent until then. Two are held at once, and a third sends the oldest. Undoing the older
of the two also undoes the newer when they have a payment in common, counting both items of "Same payment?", or pay the
same card statement. Decisions are sent in order, oldest first, each once the one before was answered. The app going out
of sight ends the wait but keeps that order: a held decision waits for the one before it to be answered, so if the
browser kills the hidden page first, the ones still waiting are not sent and their payments stay in the list. A page
that closes gets no answer, so there they are only started in order and the server may see them the other way round: an
answer that arrives after the payment it keeps was dismissed is refused, and the payment it removes stays in the list.
Two decisions of one amount that are adds or answers to "Same payment?", two bills of one card statement, or "Never
recommend…" and then an add of a payment worded like it are never started side by side, since the server's answer to one
depends on the other; if the page closes before the first is answered, the second payment stays waiting. A send that
fails puts its own payments back with the reason, and a later decision is sent all the same, related or not. The add
form saves at once, since it needs the new row's id for receipts, so it has no undo, and opening it sends whatever is
held ([`usePendingAction`](../src/ui/capture/usePendingAction.ts)).

A payment that leaves the list folds away from its place, in the card and the sheet, and unfolds there when it comes back
([`Folds`](../src/ui/components/Folds.tsx)). It is off the list, the count and the totals from the press. Only its drawing
stays, inert, and nothing in the list takes a press until the fold is over, so a double tap never reaches the next row.
The form's save button and a row that opens the form put another save button under the finger, so a second tap in the same place
within half a second is dropped ([`endDoubleTap`](../src/ui/capture/doubleTap.ts)): it would save a payment nobody looked at.

A payment from a card with no linked account opens with the Account field empty ("Pick an account") and a question under
the date: which account is the number ending in those digits, with "Remember this number" on. Saving is refused until it is
answered, with the message beside the question. The card is remembered after the payment is saved, against the account
the payment was saved with, so if the person changes the form's Account after answering, the card follows the final
account.

Without write access (the offline saved copy, a read-only source) the card says it is a saved copy and shows the rows with no buttons. The phone's
own merchant history reads the rows the app holds, which in the paged ledger mode are the months in view, so without a
suggestion a merchant typed only earlier counts as new.

## Never recommend a wording

The review view ends with the line "Notifications worded “…”", quoting the wording's masked words from the list's
`wording` with "…" where something varies, and under it the button "Never recommend these"
([`MuteWording.tsx`](../src/ui/capture/MuteWording.tsx)). The quote wraps over as many lines as it needs; the button's label stays on one.
It sends `POST /api/capture-templates/:id/ignore` with the payment's id, which mutes the template and dismisses the
payment in one request, and teaches nothing else. A wording the person has added payments from (`accepts`) takes a second
tap that names how many, and the server refuses to mute it without that tap.

- **Other payments of that wording stay waiting.** The person saw and pressed one.
- **A payment with several notices** names and mutes the wording of the one that made it, whose text the view shows. The
  others are not shown, so they are not muted, and their next notice makes a payment of its own.
- **A wording that has not learned its merchant** still holds the first shop's name, so the quote does too, and only that
  shop's notifications are muted. Another shop's notification teaches the wording where the name sits and un-mutes it.
- There is no such line for a push with no template, for a wording with no words, or for one already muted.

## Same payment?

Two items the server asks about as one payment are shown together down an amber rule: "Same payment?", one line saying what
a yes keeps, the two items, and "Yes, same" and "No, different" under them. One of the two may be an entry already in the
app, shown as added with nothing to press. The review view of a payment asks the same, above its fields. When it is asked,
and what each answer does on the server, is in [CAPTURE-SAME-PAYMENT.md](CAPTURE-SAME-PAYMENT.md). On the screens
([`samePair.ts`](../src/ui/capture/samePair.ts), [`useSameAnswers.ts`](../src/ui/capture/useSameAnswers.ts)):

- Only the server's questions are asked, and only while both items are there. Neither payment has a one-tap Add meanwhile.
- A pair that may be a card's bill is asked about as that instead: "Card bill?" ([CAPTURE-CARD-BILLS.md](CAPTURE-CARD-BILLS.md)).
- The answers are held for the undo window like any decision. A yes hides the payment that goes, and the one that stays
  takes its merchant at once when it has none. A no hides nothing, and the two rows stay where they are.
- The list is read again once the answer is in, which brings the next question. An answer the server refuses, because one
  of the two changed or may be a card's bill, puts both back and says so.
- Adding a payment waits for an answer just given about it, which a save in the review view sends first.

Adding a payment looks once more, by the same rule, for an entry it may already be: the row being saved, as the person
changed it, with entries typed since the list was read. When there is one nothing is created, the answer is 409
`possible-duplicate` with that entry, and the question about the two is shown. It has to be answered before the payment can
be added, since two entries already in the app are never asked about. A question about another waiting payment does not
hold up an Add: it is asked again, about the new entry.

## Keeping the list current

The list is read by its own hook, apart from the expense dataset, so the dataset's refresh does not reach it. Three
things read it again, all through `reloadRecommendations()` in [`recommendationsApi.ts`](../src/data/recommendationsApi.ts),
the one call anything around the app (a native shell, say) makes to bring the list up to date:

- **The person refreshes**: the header button and pull-to-refresh read the dataset and the list together.
- **The app returns to the foreground**: `visibilitychange` to visible, or `pageshow` for a restored page
  ([`useReloadOnReturn.ts`](../src/ui/capture/useReloadOnReturn.ts)). A return within 30 seconds of the last read is
  ignored, so a quick switch between apps reads once.
- **A push arrives while the app is open**: the service worker posts `{ type: "review-changed" }` to open windows
  ([PUSH.md](PUSH.md)). There is no polling timer.

While the add form or the queue sheet is open the read waits (`holdRecommendationReloads`) and happens once when the
last of them closes, so a row is never pulled from under the person. A read that fails for one of these reasons keeps
the rows on screen and shows nothing; Retry shows its failure. A read that was on its way when a payment was decided never
brings that payment back, since the server may have answered it before it saw the decision.

## One payment, several pushes

A recommendation can have several pushes behind it: a card payment and the balance alert of the same amount, or a
purchase and an offer to split it, join one recommendation at receipt ([CAPTURE.md](CAPTURE.md), "One movement, one
recommendation"). The card shows it once. Everything about it comes from the push that made it: the slots and template
the suggestion reads, the card it names (a balance alert that joined it may show account digits, which do not count),
and the template a decision teaches. A later push gives only two things: the description, when it shows the merchant
and the first push could only give its whole text, and the direction, when the first push states none (below). Every
push behind it is blanked and gets the decision's outcome, and the diagnostics count the later ones as "Same payment
as another", not as suggestions.

Pushes join only when they carry the same sign on the amount: a minus on both, or on neither, a plus counting as none.
Amounts are stored unsigned, so that minus (`capture_events.amount_minus`) is all a push says of direction by itself,
and without the rule money sent and the same amount received a minute later became one payment. The cost is a card
payment with no sign and a balance alert of `-12,50` for it making two recommendations, one to dismiss, which shows
where a wrong join would not. Pushes stored before the sign was kept never stop a join, and nothing joined is regrouped.

A push states its direction by a sign on its amount or by a type its wording has learned. When the push that made the
recommendation states neither, the list takes the direction the joined pushes state (a sign first, else the learned
type), so a transfer received with no sign, joined by a balance alert whose wording learned income, is suggested as
income instead of the default expense. Only the direction carries over (money in is income, money out an expense),
since a balance alert's wording covers every kind of movement; joined pushes that disagree leave the default. It only
fills a blank: a direction the first push states is never overridden, and pushes of opposite signs never join anyway.
The order does not matter, since a balance alert that arrives first makes the recommendation and states the direction
itself. It is worked out when the list is read, like the rest of the suggestion, so nothing is stored and a decided
recommendation, which takes no more pushes, never changes.

A joined sign always fills. A joined learned type is a weaker cue, since one save teaches it, so it fills only while
the first push's wording is new: the card then says "New wording" and is never added in one tap. That matters for
money sent and the same amount received within two minutes, neither signed: they still join as one payment, and when
the received wording has learned income and the sent one is new, the payment shows as income and waits for a look. A
wording already accepted that taught no type keeps the default. Nothing is learned from the fill itself, but accepting
the filled direction teaches the first push's wording that type, as accepting any suggestion does.

## What the list suggests

Each recommendation in `GET /api/recommendations` carries a `suggestion`: what the person's own decisions on earlier
pushes say it should become ([`suggestion.ts`](../src/domain/capture/suggestion.ts)). It is worked out on every list read
and never stored, so it always follows the latest decision, and the recommendation's own amount and type stay as the
push was first read. A recommendation no push made has `suggestion: null`, and the single read leaves it out.

- **Description and category**: the description the person added this merchant with most often at any price, unless
  the votes at this payment's price are settled, or name something other than the settled winner at any price (one
  merchant name can stand for several fixed prices, such as two subscriptions). With no votes at any price, the price's. Spellings that differ only in case and accents count together, the label is the latest spelling,
  and a tie goes to the more recently used. With no votes there is none, and the card falls back to the phone's own
  history and then the bank's text. `sightings` is the votes counted and `settled` says the winner has at least two and
  strictly more than any other, the same rule the phone's history uses.
- **Another spelling of the shop**: one shop reaches the bank as "BAKERY NORTE", "PAYCO*BAKERY NORTE" and
  "WWW.BAKERY NORTE", and each text keeps its own votes, since two card readers of one shop may have been given
  different names on purpose. A text with no votes of its own takes the description and category voted under the other
  texts of the same shop (`shopKeyOf` in [`merchants.ts`](../src/domain/capture/merchants.ts): a payment company's mark
  of two letters or more before `*`, a leading `www.` and a word repeated straight after itself are dropped, and nothing looser), when those
  texts agree on one name or one name is settled among them; names that disagree with none ahead lend nothing. That fills the
  form and is marked `otherSpelling`, never `settled`: the row says "New spelling" and there is no one-tap Add until the
  text has two votes of its own; the review view says "it may be X, which you saved under another spelling", since two
  companies that write the same word after their star share a key and the name can be another company's. Rows typed by
  hand under the exact text come before it, and a lent name is not the person's own for the series match: it neither
  argues with a monthly charge that is due nor is asked about as its old name. Nothing is stored under the shared key,
  so the rule can change without touching a row.
- **Names**: `names` lists every description the shop's payments were saved under, under this text or another
  spelling of it ([`savedNames.ts`](../src/domain/capture/savedNames.ts)): the suggested one first, then this text's
  own, then the other spellings', each most recently used first, with the category last saved with each. At most six
  are sent, with the `total`. It is absent when nothing was saved, and it never changes whether one tap may add the
  payment. With two or more, a row that opens the form says "N names used before", and the form offers up to four as
  buttons under the description ([`NameChoice.tsx`](../src/ui/capture/NameChoice.tsx)), the monthly series the payment
  fits first ("Monthly, due D"), then "and N more", which only moves to the description field. A pick fills the
  description and its category, when that category is still in use, and nothing else; saving stays the person's press.
- **Amount**: the number the template learned to read, when the push has a number with a currency marker at that place,
  else the first reading. When the two differ the reasons say `amount-relearned`.
- **Type**: the template's, else the first guess. **Account**: the card's link, else the template's.
- **Reasons**: `new-shape` when the person has never accepted a push of this wording (or it has no template), so one tap
  never adds a wording before the person has added one by hand.

Two reads serve a whole page, together: the pushes with their templates, and the person's merchant rows, all of them
(at most the 2,000 a person may hold, through the index that orders them by last use), since which rows are another
spelling of a page's shops is worked out from their keys. A save reads them the same way, to compare what was saved
with what was shown. Both run
before "Same payment?" is worked out, which then compares the amount and direction the person will see.

## A payment that looks like a monthly charge

The card compares each waiting payment with the monthly series the recurring card reminds about
([`seriesMatch.ts`](../src/domain/capture/seriesMatch.ts)): the same series, read the same way (the whole history's when
the model holds only some rows, none at all while that history is still on its way), less the ones stopped there. A
payment fits a series when it moves money the same way, its amount equals the series' latest charge to the cent, and it
falls within five days of a usual day whose charge is not logged yet. Nothing is stored: the match is worked out on
every read ([`reviewSeries.ts`](../src/ui/capture/reviewSeries.ts)).

| Match | The row's note | The fields |
| --- | --- | --- |
| One series | "Monthly, due D" | Description, category and type from the series; the account too when the push named none and showed no card to ask about |
| One series, paid from another account | "Check the account" | The push's own account is kept, and there is no one-tap Add: the review view asks whether the payment moved |
| Two or more | "Which monthly bill?" ("Which monthly payment?" for money coming in) | Unchanged, and no one-tap Add even when the votes are settled. The add form asks which, each a button that opens it again filled from that series; none is picked for the person |

One bank text can stand for several monthly charges, two subscriptions billed by one company, say. The person's own
name for the merchant is then the name of another series than the one the payment fits. The fit still names it: the
charge that is due at this price is the likelier reading than the other series changing its price to this one's, away
from its own day. Only when that other series is due too (within the same five days, its charge not logged) can the two
not be told apart, and the row asks "Which monthly bill?" with both. A name that is no series of its own is read as the
fit's old name, and the review view asks whether it was renamed. Why the due charge comes first, and what was left out:
[decisions/capture-suggestion-order.md](decisions/capture-suggestion-order.md).

A payment that fits no series can still be named after one: an order from a shop whose name was only ever saved for
its monthly membership, or the first charge of a second subscription under a shared bank name. When the person's name
for the merchant is a monthly series still being charged, at least two of the series' three newest charges were one
amount, and the payment equals none of the three, the row says "Usually 5,99 €" with that amount and there is no
one-tap Add; the review view says "because X is usually 5,99 €". The name still fills the form. A bill that changes
every month never raises it (its three newest charges all differ), nor does a series the person stopped, one that has
missed the charges it waited for, or a payment at a price the series was just charged. After a real price change is
saved the series' newest charge is the new price, so the next month's charge fits again, and other payments under the
name stay held through the change. What is left: once two payments that were not the series' charge are saved under
its name running, or a third price follows a rise, no two of the three agree and the rule is silent until they do.

A filled payment always goes through review, so the first time a bank text is matched it is never added by one tap. Its "New name" or "Still learning" reason is dropped, since the hint already says what the payment is.
When the person's own settled name for the merchant already is the series' name, the row still says which series it
looks like, but the fields stay as their history has them and one tap follows the usual rule.

The review view says the rest above its fields ([`reviewNotes.ts`](../src/ui/capture/reviewNotes.ts),
[`reviewWhy.ts`](../src/ui/capture/reviewWhy.ts)): "Looks like your monthly X, due D", with the account it is paid
from (or into, for money coming in) where the fields do not show it, and in the "Needs a look" line whether it may have moved account or been renamed
(the series has another name than the person's own for the merchant).

The recurring card reads the same hints the other way round: a charge a waiting payment stands for says "Captured from
your bank, review", and its "+" opens that payment's review instead of a new row
([BEHAVIOR.md](BEHAVIOR.md#recurring-suggestions-upcoming-card)).

## A card's bill

A payment that may be a deferred card's monthly bill is asked about, and marked as that card's statement paid instead
of added: [CAPTURE-CARD-BILLS.md](CAPTURE-CARD-BILLS.md).
