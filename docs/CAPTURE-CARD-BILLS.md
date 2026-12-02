# A card's bill in the review

A card whose statements are paid later (a deferred account) charges its monthly bill to a current account, and the
bank pushes that charge like any other payment. Added as an expense it would count the card's purchases a second time,
so the list says which card's bill a payment may be, and the person marks that card's statement paid instead. The list
carries the facts below (`cardBill`), and the card reads them only through `cardBillOutcome`, which applies the guards.
The rules are in [`cardBill.ts`](../src/domain/capture/cardBill.ts) and are worked out on every list read, never
stored.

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

**On the card.** The note comes before every other: "Card bill payment?" (amber) with Review when it asks
about one card, "Which card's bill?" when two fit, and the card's name ("Travel Credit bill", plain) with **Mark paid**
for the one-tap case, whose spoken label names the statement and amount. A possible card bill is never added by a tap.
The device supplies the two facts the list cannot know: whether the payment fits a monthly series (its hint), and
whether its day is near a budget month edge, judged for a pair on the charge's day, which is the day marked paid. One
tap takes the payment and the other half of its pair, nothing else: when another waiting payment of the same amount may
be the same bill, the row says Review, and the review view lists it with a tick. A same-bill pair that may be a card's
bill is tied under "Card bill?" in place of the duplicate question; Mark paid sits on the tie when one tap is allowed,
and both rows say Review.

**In the review view.** A block above the fields asks "Is this your Travel Credit bill?" (or "Which card is this bill
for?", one button per card, none picked), says what is logged on the statement and how the bank's charge compares, the
day it is marked paid (the charge's day for a pair, with the add form's edge note and its button when the day may fall
in another month), and lists every other waiting money-out payment of the same amount within three days, and the other
half of a pair, each ticked. The primary button is "Mark December paid", or for a statement already marked paid or one
with nothing logged, "Remove, already paid" or "Remove as card bill", which write no statement. "Not a card bill" is
sent at once and the block leaves. Any money-out payment in euros has "This is a card bill" under the bank's message,
which opens the block with every deferred card.

**Undo.** Mark paid is held like any decision: it hides the payment and the ticked rows, sends nothing for five
seconds, and Undo puts them all back. A second press on a payment already held does nothing. Once the server has it,
the screens are told the statement is paid on that day (`statementMarked`), so the dashboard no longer offers it as
due; an Undo or a failed send tells them nothing. The toast's second line says where the undo lives: the statement is
marked due again from the dashboard, and the rows stay removed, as "Don't add" ones do.
