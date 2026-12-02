-- What a person answered when a waiting payment looked like a deferred card's monthly bill, so the same sender is not
-- asked about again (docs/CAPTURE-REVIEW.md, "A card's bill").
--
-- `capture_card_bills` holds one answer per merchant key: `yes` with the card the bill was for, or `no`. The key is
-- `merchantKeyOf` of the payment's text, the same key `capture_merchants` uses, and is only written for a payment whose
-- text is a merchant, never a whole push. Nothing of a push's body is kept here. A yes makes later payments from that
-- sender the card's bill whatever their words share with the card's name; a no stops both the name and the amount from
-- asking again for that sender. The card is the person's own account id; a card deleted later leaves a yes that names no
-- card, which the list reads as no answer.
--
-- `recommendations.not_card_bill` is 1 once the person said a payment is not a card bill, so a payment with no merchant
-- to remember (an unnamed balance notice) is not asked about again on the next list read.
--
-- Additive, no backfill: the table starts empty and the column is 0 for every existing row. No owner-scoped statement
-- here, so nothing to substitute. Apply it before the code that writes either: the list reads them and goes on without
-- them on a database that lacks them, but the two routes that write them fail until they exist.
--
-- Applied by the deploy, which records it in _migrations (docs/DEPLOYMENT.md), or by hand with
--   npm run migrate -- <database> --apply

CREATE TABLE IF NOT EXISTS capture_card_bills (
  owner TEXT NOT NULL,
  key TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 80),
  account_id INTEGER,
  answer TEXT NOT NULL CHECK (answer IN ('yes', 'no')),
  updated_at TEXT NOT NULL,
  CHECK ((answer = 'yes') = (account_id IS NOT NULL)),
  PRIMARY KEY (owner, key)
);

ALTER TABLE recommendations ADD COLUMN not_card_bill INTEGER NOT NULL DEFAULT 0 CHECK (not_card_bill IN (0, 1));
