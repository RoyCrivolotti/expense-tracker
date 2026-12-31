import { useMemo, useState, type ReactNode } from 'react'
import type { Account, Category, Flag, Label, TxnStatus, TxnType } from '#src/types.ts'
import styles from './tabs.module.css'
import { ActiveFilterChips } from './ActiveFilterChips'
import { buildActiveFilterChips } from './txnFilterChips'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { Presence } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import { FilterToggle, SearchRow, SelectToggle } from './TxnFilterRows'
import { RESULTS_ANCHOR_ID } from './scrollToResults'
import { TxnFiltersSheet } from './TxnFiltersSheet'

import type { TxnDateScope } from './txnDateScope'

export type StatusFilter = TxnStatus | 'all'

export interface TxnFiltersProps {
  categories: Category[]
  accounts: Account[]
  flags: Flag[]
  labels: Label[]
  query: string
  status: StatusFilter
  categoryId: number | 'all'
  accountId: number | 'all'
  flagId: number | 'all' | 'none'
  labelIds: number[]
  txnType: TxnType | 'all'
  /** What is typed in the Min and Max boxes, and what each reads as (null: no bound). */
  amountMin: string
  amountMax: string
  amountMinCents: number | null
  amountMaxCents: number | null
  dateScope: TxnDateScope
  customDateFrom: string
  customDateTo: string
  selectMode: boolean
  /** A bulk action is running; see SelectToggle. */
  selectBusy?: boolean
  canSelect: boolean
  secondaryFilterCount: number
  hasActiveFilters: boolean
  /** The item count and net spend, on a line of their own under the buttons in the sticky bar. */
  summary: ReactNode
  /** Buttons for what sits beside the list (Flagged, Plans), at the left of the line with Filters and Select. */
  shortcuts?: ReactNode
  onClearFilters: () => void
  onQuery: (value: string) => void
  onCategory: (value: number | 'all') => void
  onAccount: (value: number | 'all') => void
  onFlag: (value: number | 'all' | 'none') => void
  onLabelIds: (ids: number[]) => void
  onStatus: (value: StatusFilter) => void
  onTxnType: (value: TxnType | 'all') => void
  onAmountMin: (value: string) => void
  onAmountMax: (value: string) => void
  onDateScope: (value: TxnDateScope) => void
  onCustomDateFrom: (value: string) => void
  onCustomDateTo: (value: string) => void
  onToggleSelectMode: () => void
  /** Pressing anything locked by the selection: say why nothing happens. */
  onLockedPress?: (() => void) | undefined
}

export function TxnFilters(props: TxnFiltersProps) {
  const [expanded, setExpanded] = useState(false)
  const format = useMoneyFormat()
  const activeChips = useMemo(() => buildActiveFilterChips({ ...props, format }), [props, format])

  return (
    <>
      {/* The field has a line to itself so its hint fits on the narrowest phones with large text. */}
      <SearchRow
        query={props.query}
        selectMode={props.selectMode}
        onQuery={props.onQuery}
        onLockedPress={props.onLockedPress}
      />
      {/*
        A direct child of the page stack: a sticky element only holds while its parent is on screen. The id is the
        scroll anchor the Flagged sheet drills in to (see scrollToResults).
      */}
      <div
        id={RESULTS_ANCHOR_ID}
        className={styles.resultBar}
        {...(props.hasActiveFilters ? { 'data-filtered': 'true' } : {})}
      >
        <div className={styles.listTools}>
          {props.shortcuts}
          <div className={styles.listActions}>
            <FilterToggle
              expanded={expanded}
              onToggle={() => setExpanded((open) => !open)}
              secondaryFilterCount={props.secondaryFilterCount}
              selectMode={props.selectMode}
              onLockedPress={props.onLockedPress}
            />
            <SelectToggle
              selectMode={props.selectMode}
              selectBusy={props.selectBusy ?? false}
              canSelect={props.canSelect}
              onToggleSelectMode={props.onToggleSelectMode}
            />
          </div>
        </div>
        {props.summary}
      </div>
      <ActiveFilterChips
        chips={activeChips}
        locked={props.selectMode}
        onLockedPress={props.onLockedPress}
        onClear={props.hasActiveFilters && !props.selectMode ? props.onClearFilters : undefined}
      />
      <Presence show={expanded} exitMs={EXIT_MS.sheet}>
        <TxnFiltersSheet {...props} onClose={() => setExpanded(false)} />
      </Presence>
    </>
  )
}
