/** A budget month as the ledger stores it: `YYYY-MM`, the month 01 to 12. Shared by the server's checks and the import. */
export function isBudgetMonth(raw: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(raw)
}
