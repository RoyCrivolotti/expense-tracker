import { useMediaQuery } from '#src/ui/hooks/useMediaQuery.ts'

/**
 * From this width the Dashboard sets its sections side by side. Below it, phones, tablets and narrow windows keep the
 * single column, and with it the order the sections are read in. In em, 1200px at the browser's usual text size, so a
 * larger text size moves the switch out with it and the columns never get too narrow for their text.
 */
export const DASHBOARD_COLUMNS_MQ = '(min-width: 75em)'

export function useDashboardColumns(): boolean {
  return useMediaQuery(DASHBOARD_COLUMNS_MQ)
}

/** Where the Dashboard opens on the month's chart, from border to border: the widths at which Goals does. */
export const DASHBOARD_OPENING_MQ = '(max-width: 899px)'

export function useDashboardOpening(): boolean {
  return useMediaQuery(DASHBOARD_OPENING_MQ)
}
