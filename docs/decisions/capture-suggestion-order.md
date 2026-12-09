# Name a captured payment by the monthly charge that is due before what was remembered

For an engineer deciding how a captured payment gets its suggested name and category, or thinking of adding a signal
to that choice. The rules as they stand are in [CAPTURE-REVIEW.md](../CAPTURE-REVIEW.md).

**Context.** A payment arrives with the bank's text for the shop, an amount and a day. Three things can name it: the
monthly series in the ledger, what the person saved earlier payments of that bank text as, and rows they typed by hand
under that text. They can disagree. One bank text often stands for several charges (a company that bills two
subscriptions under one name, say PhotoVault at 3,49 on the 5th and MusicBox at 10,99 on the 18th), and memory keyed by
the bank text names whichever was saved last. The 3,49 charge on the 5th then came up as MusicBox, and once MusicBox
had two saves it was ready for one tap under the wrong name. The series match had the right answer and discarded it,
reading the payment as MusicBox changing its price to another series' price, 13 days from its own day.

**Decision.** The name and category are taken from the first of these that has an answer:

1. **The monthly charge that is due.** A series whose newest charge equals the payment to the cent, within five days
   of its usual day, with that month's charge not logged. Exactly one such series names the payment, whatever was
   remembered. If the remembered name is another series that is due the same week too, the two cannot be told apart
   and the person is asked which. Two series that both fit are always asked about.
2. **What was saved for this exact bank text**, by vote, the votes at the payment's price first.
3. **Rows typed by hand** whose description is the bank's text.

Then the bank's own text, with no category.

**What earns one tap.** Only the person's own name for the exact bank text, saved at least twice and strictly more
often than any other, with nothing else in doubt. A payment named by a series is never added by one tap: the first time
a bank text is matched to a series, the person sees it. Once they save it, the name is their own and step 2 applies.

A name that is a monthly charge of one fixed price does not earn one tap for a payment at another price. An order from
FoodDash at 27,90 is not the 5,99 FoodDash Club membership, though that name is the only one ever saved for the bank
text: the row says "Usually 5,99 €" and opens the form. "Fixed" is two of the series' three newest charges at one
amount, and the payment at none of the three. A bill that changes every month is never held up, a real price change is
looked at once, and one order saved under the membership's name by mistake does not switch the rule off for the next.
Asking for all three to agree would have: the saved order joins the series, and three equal charges never come back
while orders keep arriving.

**Consequences.**
- The review row and the notification read one match (`matchPushesToSeries`), so they give one answer and one name.
- A price change of a subscription that lands exactly on another subscription's price, on that one's day, away from
  its own, is named as the other subscription and shown for a look. It did not happen once in eleven months of one
  person's ledger; the reading it replaces was wrong in the one case that did.
- Nothing is stored. The order is applied when the list is read, so it can change without touching a row.

**Evidence.** The rule was replayed over one person's 86 captured payments in the order they were decided, each with
only what was known before it; 74 were saved, which gives the name they chose. Counts only:

| | Name right | Name wrong | No name | One tap offered | Of those, wrong |
| --- | --- | --- | --- | --- | --- |
| The remembered name first | 16 | 5 | 53 | 2 | 1 |
| The due monthly charge first | 17 | 4 | 53 | 2 | 1 |
| And no one tap for a fixed-price name at another price | 17 | 4 | 53 | 1 | 0 |

No payment went from right to wrong. The price rule was raised on 1 of the 86, the wrong one tap, and never on a
payment whose suggested name was right. Of the 53 with no name, 18 had no shop in the bank's message and 35 were the first
payment under their bank text: no ordering of what is known can name those. The same test on the typed ledger (1,310
rows of eleven months, each treated as a payment with no shop text) named 91 rows, all correctly, and left 1,219 alone.

**Not chosen.**
- **Time of day** ("this shop at lunchtime is lunch"). It would have decided one of the 74 payments, rightly, and
  whether it decided a second depended on where the bands of the day were drawn. As a tie-breaker between names
  already saved it had two ties and got one right and one wrong.
- **Weekday or weekend.** It made one payment wrong and none right.
- **Day of the month.** It decided nothing. Where the day of the month matters the charge is monthly, and the series
  match already uses the day together with the exact amount.
- **The price row first, one save enough.** No payment changed.

What would bring time of day back: the same replay over a longer history in which it decides a dozen or more payments
with at most one wrong, and the result does not move with the band edges. Even then it would fill the form and never
earn one tap. Nothing needs storing to find out: the time of each notification, the bank's text and the saved row are
already kept.
