# Reviewing captured payments

For a contributor changing the Dashboard card that turns recommendations into expenses. It covers what the card shows
for each payment, when one tap may add it, and the typed row a payment may duplicate. The capture key, the routes and
what is stored are in [CAPTURE.md](CAPTURE.md).

## The card

The Dashboard opens with a "To review" card. Folded, it is one line: "N to review" and what is waiting, money in on a
green chip and money out on a red one, in whole euros. It opens to the newest three payments (five on a wide screen), and
stays the way it was left on that device. It is absent when nothing is waiting, and the Dashboard tab carries the count
(the Settings badge still means pending access requests). "See all" opens the rest in a sheet, by day. The card and the
sheet are one lazy chunk with its own line in the bundle budget; the list, the count and the undo window live in the main
bundle, so the badge needs no download. The list is read when the app opens (and kept current, below), for every approved
person; for someone who never made a key it comes back empty and the card's chunk is never fetched.

A row is one line and never opens: the amount with its day under it, the name with one note, and one button. Tapping the
row anywhere else opens the review view, which is the add form. What a row says is decided in
[`reviewRowText.ts`](../src/ui/capture/reviewRowText.ts):

- **The name** is the person's own for the merchant, else the merchant as the bank wrote it, else "Unnamed". The list says whether a text
  is a merchant (`named`), by `merchantKeyOf` ([CAPTURE.md](CAPTURE.md), "What it learns"): text that shows an amount with its
  currency is a whole message, and a bank's sentence is never shown as a name, whatever its wording.
- **The note** is the first that applies of a fixed list, in the order `NOTES` gives: what must be settled before the
  payment can be added (an amount, a type, an account), then what it is (a bill still to come, a monthly payment), then
  what is only missing or new, and its category last. What the person must decide is in amber. A payment that may be
  entered already carries a "Possible duplicate" chip.
- **The totals** leave out what cannot be added up (not in euros, no amount, a direction not known) and count a bill that
  waits twice once. They are hidden while more payments wait than are loaded, when a sum would be short.

What each payment becomes is worked out on the device, never stored ([`reviewFields.ts`](../src/ui/capture/reviewFields.ts)).
It takes the list's `suggestion` (below, "What the list suggests") first: its description, category, type, account and
amount. When the suggestion names no description, description and category come from the typed rows the app holds
([`review.ts`](../src/domain/capture/review.ts)): the person's most common ones for the merchant (digit words dropped,
case and accents folded) over their last 12 months, else the newest row, ties to the more recent. Either way one tap
needs the description given at least twice and strictly more than any other, else "Description not settled". Budget
month, edge days and whether a category or account is still in use are always worked out here.

| | |
| --- | --- |
| **Add** (on the row) | Only when nothing is in doubt. It sends the transaction shown, exactly |
| **Review** (on the row, or a tap on it) | Everything else. It opens the add form, filled with only what the push said, under the bank's whole message (the list's `message`) and one line saying why the payment needs a look. Arrows beside its title ("2 of 6") move to the payment before or after in the list's order without deciding the one on screen, and what was typed for each is kept until the view closes. "Add and next (N left)" counts every other payment still waiting: a save opens the one after, or at the end of the list the one before. Its buttons are a bar that stays in view while the form scrolls |
| **Don't add** (in the review view only) | Removes only that suggestion and creates nothing. Three in a row on one wording never added stop it being suggested ([CAPTURE.md](CAPTURE.md), "What it learns") |
| **Link instead** (in the review view only) | Offered when the server names a typed row that looks the same (`possibleMatch`), shown there in full. It points the recommendation at that row and creates nothing |
| **Dismiss duplicate** (on a same-bill pair) | Removes the announcement of the pair, below |

A payment is reviewed rather than added by one tap when: no merchant text, no amount or an amount of zero, a category not
in use or never typed for this merchant, a card not mapped to an account (a card is mapped by answering the question below, once), a currency other than euros (the push's own marker sets it, so a `$18.20` push arrives in dollars and shows "Not in euros"; the amount is not copied into the euro form),
no suggested type or an investment (the user's own money moved), a merchant typed fewer than twice, a typed row that
looks the same, a budget month that could differ, a push wording the person has never added ("New push wording"), or an
amount the wording taught the app to read differently ("Amount re-read").

That last test is one rule: the budget month (the add form's own rule, so the user's rollover day and a settled statement
count) is worked out for the payment's day and for every day the bank might book it on, which are the day before or after
when the payment is within an hour of midnight, and the day its push reached the server. If any of those gives another
budget month the payment is reviewed, and the add form shows a note under the date with both days and a button to move
between them. The payment's time of day is the phone's own, read from `occurredAt` (the endpoint in [CAPTURE-WORKER.md](CAPTURE-WORKER.md)), so
the device's zone does not matter; a row without it counts as next to an edge on the days either side of midnight.

A payment dated by its bank's words (its `localDate` is another day than `occurredAt`'s) shows that day on the row:
"Charges 24 Nov" under the amount for a charge the bank announced and has not made yet ("Arrives 4 Dec" for money coming
in), and "Notice, 19 Nov" as its note once the day has come. No day either side of it is in question, so it raises no budget month edge. The add form opens on that day with a
note saying the date came from the bank's message and when the push arrived, and a button that moves the date to the
arrival day.

A notification tapped on the phone opens the app at `/?review=<id>` and the card opens that payment's form as Review would ([PUSH.md](PUSH.md)). One tap, "Don't add" and "Dismiss duplicate" are held for five seconds, and nothing is sent until then. Undo covers the last one only:
a new decision sends the held one at once, and so does the app going out of sight. A send that fails puts the payment
back with the reason. The add form saves at once, since it needs the new row's id for receipts, so it has no undo.

A payment from a card with no linked account opens with the Account field empty ("Pick an account") and a question under
the date: which account is the card ending in those digits, with "Remember this card" on. Saving is refused until it is
answered, with the message beside the question. The card is remembered after the payment is saved, against the account
the payment was saved with, so if the person changes the form's Account after answering, the card follows the final
account.

Without write access (the offline saved copy, a read-only source) the card says it is a saved copy and shows the rows with no buttons. The phone's
own merchant history reads the rows the app holds, which in the paged ledger mode are the months in view, so without a
suggestion a merchant typed only earlier counts as new.

## One bill waiting twice

A bank that announces a bill and then reports its charge leaves two payments waiting for one bill when neither was
decided. The card ties the two with an amber rule under "Is this a duplicate?", the announcement right under its
charge, and offers "Dismiss duplicate", which removes the announcement and leaves the charge to be reviewed. Both rows
keep Review, and the review view of each says what the other is. It is a guess, so it only warns.

The button is not "Don't add" on the announcement. A dismissal counts against the announcement's wording, and three
of them would mute every bill the bank announces after that, so it sends `dismiss-duplicate` instead, which is a
dismissal in the diagnostics and teaches the wording nothing. It does not count in the wording's favour either, not
even once the charge is added: the pair is a guess, and one accept protects a wording from muting for good, which is
too much to hang on a guess. The server takes it only for an announcement and a charge that `mayAnswerBoth` ties.

The charge that stays takes the announcement's merchant when it has none of its own ([`nameForCharge`](../src/domain/capture/pairs.ts)):
a balance notice names no merchant, and its wording can never learn one, so without it the charge would stay
"Unnamed" every month. The server writes it with the dismissal, before the announcement's text is blanked, and only
while the charge still has the text it was read with, so a name it has of its own is never replaced and a whole message
is never carried. From there the charge is a named payment like any other: the person's description and category for
that merchant are suggested, and adding it votes for the merchant. The card shows the name from the press, with the
description and category the announcement already carried, and Undo or a failed send puts the charge back as it was.

The rule is [`sameBillPairs`](../src/domain/capture/pairs.ts), which is the announced-bill rule of the duplicate check
below (`mayAnswerBoth`) applied to two waiting payments: the announcement arrived first, the charge is dated on the day
it named or up to seven days later, and the two have the same amount and direction. A payment is in one pair at most.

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
the first push's wording is new: the card then says "New push wording" and is never added in one tap. That matters for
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
- **Amount**: the number the template learned to read, when the push has a number with a currency marker at that place,
  else the first reading. When the two differ the reasons say `amount-relearned`.
- **Type**: the template's, else the first guess. **Account**: the card's link, else the template's.
- **Reasons**: `new-shape` when the person has never accepted a push of this wording (or it has no template), so one tap
  never adds a wording before the person has added one by hand.

Two reads serve a whole page, together: the pushes with their templates, and the merchants of the page by key. Both run
before the duplicate check below, which then looks for the amount and direction the person will see.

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

A filled payment always goes through review, so the first time a bank text is matched it is never added by one tap. Its "New merchant" reason is dropped, since the hint already says what the payment is.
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

A card whose statements are paid later (a deferred account) charges its monthly bill to a current account, and the
bank pushes that charge like any other payment. Added as an expense it would count the card's purchases a second time,
so the list says which card's bill a payment may be, and the person marks that card's statement paid instead. The list
carries the facts below (`cardBill`); the card does not show them yet. The rules are in
[`cardBill.ts`](../src/domain/capture/cardBill.ts) and are worked out on every list read, never stored.

**Which payments are looked at.** Money out in euros with an amount above zero (an expense, or no type yet), from a
current account or none, as the person will see it (the suggestion's amount, type and account). Never a purchase on a
deferred card, and never a payment the person answered "not a card bill" for, or whose merchant they did.

**The statement a card would be paying.** For every active deferred card: the oldest budget month with more than zero
logged on it that is not marked paid, no later than the month after the payment's own budget month. Not the payment's
own month: with a rollover day of 2, a charge on the 2nd falls in the next budget month but pays the one before. Not the
one nearest by amount either, which would let a wrong amount choose the month. What is logged is the dashboard's
figure: expenses less refunds in the month, cancelled rows left out, read from `ledger_cells`
(`cardBillTotals.integration.test.ts` holds the two to each other). The card's statement marked paid closest to the
payment, within ten days either side, is kept too: the person may have marked it from the dashboard first.

**What points at a card.**

- **The name.** The merchant shares a word with the card's name. Words are folded for case and accents and split on
  anything not a letter or digit; one counts with three letters or more, no digit, not filler (card, tarjeta, visa,
  bank, the, pago and the like) and not in any current account's name, so a bank's name that a current account and a
  card both carry points at neither. Only for a named merchant, never a whole message.
- **The amount.** Within 20% of the statement to pay, either way (`|charge - total| <= total / 5`, in whole cents), or
  of the one marked paid recently. Only when the push says money left, by a minus on its amount or a bill the bank
  announced for a later day, and when the payment fits no monthly series (that series is the bill). Without the
  guards, an income or a transfer of a similar size, or a fixed monthly payment, would be asked about.
- **The person's answer.** A yes for the merchant points at its card alone, whatever its words share.

`cardBillOutcome` turns that into what the review does. A remembered merchant whose amount is near the statement to
pay, on a day with no budget-month edge, may be marked paid in one tap; anything else that points at one card asks
about it; two or more cards ask which, none picked; nothing asks otherwise, though the person may still say a payment
is a card's bill and pick any active deferred card.

**Answers.** Marking a card's bill (`card-bill`, [CAPTURE.md](CAPTURE.md)) marks the statement paid on the day sent,
takes the payment and any others ticked with it off the list, and remembers its merchant as that card's bill, and the
merchant of another only when the two are an announcement and its charge: a payment ticked for its amount alone teaches
nothing, or its sender would be one tap from then on. "Not a card bill" leaves the payment waiting and remembers a named merchant as not one, so neither the
name nor the amount asks again. Neither teaches the wording anything, as "Dismiss duplicate" does not: a card's bill
says nothing about what the wording's other pushes are, and three of them must not mute the bank's notices. A wrong
statement is marked due again from the dashboard or the statement sheet.

**Forgetting.** Settings, Capture, "Card bills" lists the remembered answers (`GET /api/capture-card-bills`), a yes as
the sender and its card, saying when the card was archived or deleted since, and a no as "not a card bill"; it is hidden
while there are none. Forget removes only that answer, so the sender's next payment is asked about as if new. A
statement stays paid, decided payments stay decided, and a payment marked "not a card bill" keeps its own mark.

## The typed row a payment may duplicate

A person often types a payment at the till, and the push arrives minutes later. Each recommendation in the list carries
`possibleMatch: { transactionId, description, date, amountCents, type, accountId }`, or null: a row the person already
typed that looks like the same payment, with enough of it to show the row in full (the amount is as stored). The list never blocks anything, since a wrong match costs one tap: the payment goes to Review, where "Link instead" points it at
that row. Submit looks again, because a row can be typed between the list read and the press: it checks the row being
submitted (its date, amount and type, so a payment the person changed is judged as changed) with the same rule and window,
and answers 409 `possible-duplicate` with the match when one exists, creating nothing. Sending `allowDuplicate: true`
skips the check. A row typed between that one read and the insert is not caught, which is a deliberate advisory race.
The add form shows the list's match above its fields as soon as it opens, so a payment reached through Add and next is
told too; its Add then sends `allowDuplicate: true`, since the person has seen the row. A row the server names only as
it refuses a save is shown in the same place, brought into view, and the form's button then reads "Add anyway".
The rule is [`possibleMatchFor`](../src/domain/capture/duplicate.ts), with its window in one constant,
`DUPLICATE_WINDOW`, shared by both reads:

- the same person's row, never another person's;
- the same direction: an expense and an investment put in are money out, income and a refund and an investment taken
  back out are money in, and a payment with no suggested type has no direction and matches nothing;
- the same amount to the cent, in euros (a payment in another currency or with no amount matches nothing);
- a date from 14 days before the payment's local date to 3 days after it. Back 14, because with no limit a regular price
  (the 12,50 cafe) would match an old row every time and never allow one tap; forward 3, because a row may be dated by the
  day the bank books it. An announced bill (below) also reaches the row that answers for its charge up to seven days
  after it;
- not a cancelled row, and not a row some recommendation already answers for (linked by hand, or made by submitting one),
  so a payment that was captured and added does not match the next push of the same price. The one exception is a bill
  a bank announces and then reports. A recommendation whose words named a later day than its push arrived on
  (`isAnnounced`, from `localDate` and the phone's day in `occurredAt`) has not moved money yet. A row that answers for
  it is offered to a push that reports a movement, and the other way round, when the announcement arrived first and the
  report is dated on the day it named or up to seven days later (`ANNOUNCED_CHARGE_DAYS`), whichever of the two was
  added first. Two reports of one price, two announcements, an announcement after a report, and a payment before the
  named day stay two payments. Linking moves the row to the new recommendation in one batch: the other one stays
  submitted and stops answering for it. The row keeps its own date;
- the closest by date, and the highest id (entered last) on a tie. A row goes to one payment of the page only, the
  one it is closest to (the newer payment first on a tie), and a payment that loses its row falls to its next best or to
  none, so two payments of one price never offer the same row.

The candidates of a whole page come from one query, over the date span of the page widened by the window and only the
prices on the page, using the existing index on owner and date. The cost is the rows of that span, once per list call,
whatever the page size. Each candidate looks up the recommendation that answers for it through the unique index on
owner and transaction, which reads a row only when there is one. The check at submit is the same statement for one
amount and one date, so it reads at most the rows of one 18-day window (22 days for an announced bill) and needs no new
index.
