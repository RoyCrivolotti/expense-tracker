/**
 * The version of the terms of use that a person accepts when they start a ledger, kept with the person. It is the date the
 * terms page shows under "Last updated", as `YYYY-MM-DD`, and `draft` while that date is still to be filled in. A test holds
 * the two together, so a new date on the page needs this line changed with it. The server writes its own and takes none
 * from the page, which can be older than the text it links to.
 */
export const TERMS_VERSION = 'draft'
