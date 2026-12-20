-- The pushes that still hold numbers or a card's digits, for the daily clean-up of capture (docs/CAPTURE.md, "What is
-- stored"). A decision clears them in the write that records what was learned, and learning is best effort, so a
-- decided payment whose learning failed keeps them. The clean-up finds those here, for every person at once, reading
-- only the pushes of payments still waiting and any left behind, never everybody's history.
--
-- Additive: one partial index, no row changes. Nothing needs it to run; the clean-up is only slower without it.
--   npm run migrate -- <database> --apply

CREATE INDEX IF NOT EXISTS idx_capture_events_numbers ON capture_events (rec_id)
  WHERE slots IS NOT NULL OR last4 IS NOT NULL OR account_digits IS NOT NULL;
