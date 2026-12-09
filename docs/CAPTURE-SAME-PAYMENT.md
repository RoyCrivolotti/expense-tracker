# Same payment?

Banks tell one payment in several ways: a card hold and the charge that follows, a purchase and its balance notice. A
person also types payments in. "Same payment?" is one question about exactly two items, with two answers. The server has
works the question out and takes both answers; [CAPTURE-REVIEW.md](CAPTURE-REVIEW.md) has the screens. Nothing is made one payment without the person's answer, except pushes that
arrive within two minutes of each other ([CAPTURE.md](CAPTURE.md)).

## When it is asked

About a waiting payment and one other item, waiting or already in the app, when all of these hold
([`whyNotSame`](../src/domain/capture/sameMoney.ts) names the one that does not):

- the same amount to the cent, the same direction, in euros. A bill the bank announced and a charge it then reported,
  both waiting and from the same sender, may differ in amount, since a bank sometimes takes a little other than it said;
- no notice of one is worded like a notice of the other, since a bank sends each wording once per payment. An entry typed by
  hand has no wording;
- at most 5 days apart. A bill the bank announced has from the day before the day it named to the week after instead,
  and a typed entry counts from 5 days before its notice came;
- the person has not said the two are different;
- neither was asked about twice already.

An entry that came from a notice is dated by that notice, whatever day the person gave it. An item is in one question at a
time: the closest by date, and on a tie an entry already in the app, the last one entered first. A pair that may be a card's
bill is listed too, and the screen asks about the bill instead ([CAPTURE-CARD-BILLS.md](CAPTURE-CARD-BILLS.md)). When the
server itself knows the sender as a card's, it takes no answer here.

Each payment of the list carries `samePayment: { other, stays, why }` or null, worked out on every read. `other` is
`{ payment: <id> }` or `{ entry: <the row> }`, and `stays` says whether a yes keeps `this` or the `other`: an entry, else
the charge of an announced bill, else the one written with a minus, else the later.

## The answers

`POST /api/recommendations/:id/same` and `/different` take the same body, where `:id` is the payment a yes removes:
`{ payment | entry, seen: { amountCents, text, otherText } }`. `seen` is the amount and the two texts as the person saw them
(a payment's `merchantRaw`, an entry's `description`). `saved: { date, type, amountCents }` comes along when the question
was raised by a refused save: the rule then compares that row, which the person may have changed. Anything that changed since is a 409 with nothing written, as is a
payment decided meanwhile, or known since as a card's bill (`code: "card-bill"`). An item that is not theirs or is gone is a 404.

- **Same**, two waiting payments: the other's notices join the one that stays, which also takes its merchant when it has
  none. Teaches nothing.
- **Same**, an entry typed by hand: the payment answers for it. Teaches what adding it does.
- **Same**, an entry that came from another notice: the payment goes and its notices join that entry's. The entry is
  untouched. Teaches nothing.
- **Different**: both stay, and the pair is never asked about again, also after one of them joins a third. Teaches nothing.

Each answer is one row of `capture_same_answers` ([migration 0048](../migrations/0048_same_answers.sql)), never rewritten: the
memory of a no, the count of two, and the totals `GET /api/capture-status` gives as `samePayment: { asked, yes, no }`.

Every case is a row of [`sameMoney.cases.ts`](../src/domain/capture/sameMoney.cases.ts), checked through the rule alone and
through the real statements. A new reason not to ask does not compile without one.
