import { chunked } from '#src/ui/components/chunked.ts'

/** The month's chart, in its own chunk: the Dashboard's figures are drawn at once, and the chart code is not in the start-up file. */
export const monthChart = chunked(
  () => import('./MonthChart'),
  (m) => m.MonthChart,
)
