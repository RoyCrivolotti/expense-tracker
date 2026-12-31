/**
 * Cuts that are meant, for `scripts/verify-fit.mjs`. Only a cut text (`cut`), or a strip that scrolls sideways
 * (`scroll-x`) and its fade (`fade`), can be allowed: overlapping text, a split word, a small control and a hint wider
 * than its field never are. Each entry names one element on one screen, exactly as the check prints it, and says why
 * the cut is the design. An entry that allows nothing in a run is listed as fixed, for the next refresh of the baseline
 * to take out.
 *
 * @type {import('./compare.mjs').Allowed[]}
 */
export const ALLOWED = [
  {
    screen: 'analytics-*',
    rule: 'scroll-x',
    element: 'div.chipStrip *',
    sizes: ['320@100', '320@125', '320@150', '375@125', '375@150', '393@125', '393@150', '430@125', '430@150'],
    reason:
      'The Analytics options are one line that scrolls, with a fade on each side that has more, where a phone is narrower than 375px or the text is larger; from 375px at normal size every choice fits.',
  },
  {
    screen: 'analytics-*',
    rule: 'fade',
    element: 'div.chipStrip *',
    sizes: ['320@100', '320@125', '320@150', '375@125', '375@150', '393@125', '393@150', '430@125', '430@150'],
    reason: 'The fade that shows the Analytics options scroll, at the same sizes as the line itself.',
  },
  {
    screen: 'analytics-spending',
    rule: 'scroll-x',
    element: 'radiogroup.group "Group spending by"',
    sizes: ['320@100', '320@125', '320@150', '375@125', '375@150', '393@125', '393@150', '430@125', '430@150'],
    reason:
      'What Spending is grouped by is one strip, which fits from 375px at normal size; where it cannot, it scrolls and the option at the edge is drawn plainly cut (useStripPadding).',
  },
  {
    screen: 'goals-chart',
    rule: 'scroll-x',
    element: 'radiogroup.chipRow "Secondary chart view"',
    reason:
      'The chart picker is a strip of chips with arrows at its ends to scroll it; it is meant to be wider than a phone.',
  },
  {
    screen: 'goals-chart',
    rule: 'scroll-x',
    element: 'region.milestoneScroll "Scenarios side by side"',
    reason: 'A table with a column per scenario, which a phone shows by scrolling sideways, its first column pinned.',
  },
  {
    screen: 'goals-scenarios',
    rule: 'scroll-x',
    element: 'div.chipRow "PortfolioHousingFIStart dateMonthlyEvents"',
    reason:
      'The chips that jump to each section of the scenario form scroll sideways by design, like the chart picker.',
  },
  {
    screen: 'goals-add-change',
    rule: 'scroll-x',
    element: 'div.chipRow "PortfolioHousingFIStart dateMonthlyEvents"',
    reason:
      'The chips that jump to each section of the scenario form scroll sideways by design, like the chart picker.',
  },
  {
    screen: 'goals-add-life-event',
    rule: 'scroll-x',
    element: 'div.chipRow "PortfolioHousingFIStart dateMonthlyEvents"',
    reason:
      'The chips that jump to each section of the scenario form scroll sideways by design, like the chart picker.',
  },
  {
    screen: 'goals-save-as-new',
    rule: 'scroll-x',
    element: 'div.chipRow "PortfolioHousingFIStart dateMonthlyEvents"',
    reason:
      'The chips that jump to each section of the scenario form scroll sideways by design, like the chart picker.',
  },
  {
    screen: 'analytics-cash',
    rule: 'scroll-x',
    element: 'group.dots "Month close status"',
    reason: 'A dot for each month of the year, which scrolls sideways on a phone by design.',
  },
  {
    screen: 'analytics-cash',
    rule: 'scroll-x',
    element: 'div.scroll "MonthIncomeDebitTravelInvestedCash ΔExpectedAct…"',
    reason: 'The month table has a column per account and figure; a phone scrolls it sideways.',
  },
  {
    screen: 'transactions-expense-report',
    rule: 'scroll-x',
    element: 'div.tableWrap "DateDescriptionCategoryAmountReceiptFri 2 OctWe…"',
    reason: "The report's table keeps the columns a printed report has; a phone scrolls it sideways.",
  },
]
