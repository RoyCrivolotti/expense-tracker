import type { TransactionListRow } from '#src/engine/index.ts'
import { showsBudgetMonth } from '../components/budgetMonthPill'
import { showsStatusWord, typeWord } from '../format'

/** What the windowed list believes a row, a day header and the space between days are until it has seen one. */
const DEFAULT_ROW_PX = 62
const DEFAULT_HEADER_PX = 28
const DEFAULT_GAP_PX = 16
/** A row with labels carries a line of chips more than one without: this, until the text size is known. */
const LABEL_LINE_PX = 22
/** Smaller differences are layout rounding, and not worth re-laying-out the list for. */
const CHANGE_PX = 0.5

const MAX_LABEL_SHAPE = 3
/** Shapes count labels in their lowest step and what stacks under the amount in the steps above. */
const STACK_STEP = MAX_LABEL_SHAPE + 1
const STATEMENT_SHAPE = 4 * STACK_STEP

/*
 * What stands under a row's amount, from TransactionList.module.css, which `rowHeights.test.ts` holds these to. A
 * refund's or an investment's word, its status word and its budget month stack there, one line each, in a row up to
 * STACK_FROM_REM wide (`@container (max-width: 26rem)`, `.railMeta:has(> .kindWord)`); elsewhere they share one line,
 * which is always as tall as the month's pill (`.railMeta`'s min-height), so the row's height does not change.
 */
export const STACK_FROM_REM = 26
/** A word under the amount: `.kindWord` and `.statusWord`, 0.75rem text (--text-xs) at a line height of 1.2. */
export const RAIL_WORD_REM = 0.75 * 1.2
/** The budget month's pill: Pill's 0.75rem text at a line height of 1.2 and its padding, then its border. */
export const RAIL_PILL_REM = 0.75 * 1.2 + 0.24
export const RAIL_PILL_PX = 2
/** The line of label chips: `.body`'s 0.15rem gap, then a chip's 0.75rem text at a line height of 1.3 and its padding. */
export const LABEL_LINE_REM = 0.15 + 0.75 * 1.3 + 2 * 0.12

/** The status word stacks under a kind word as 1, the month as 2: a shape's step above the labels. */
function railStack(
  word: boolean,
  status: boolean,
  month: boolean,
): number {
  return word ? (status ? 1 : 0) + (month ? 2 : 0) : 0
}

/**
 * Rows of one shape are the same height bar the odd chip row that wraps, so a row that has not
 * been on screen yet is assumed to be as tall as the ones that have. The closer that is, the
 * less the list has to shift when a row above the screen turns out different. A shape follows
 * what the row draws: its labels, and the words that stack under its amount, decided by the same
 * rules as the row (`TransactionRowBody`), its budget month by the list's month.
 */
export function rowShape(
  row: TransactionListRow,
  listMonth?: string,
): number {
  if (row.kind === 'statement-payment') return STATEMENT_SHAPE
  const { txn } = row
  const labels = Math.min(txn.labelIds?.length ?? 0, MAX_LABEL_SHAPE)
  const word = typeWord(txn.type, txn.amountCents) !== null
  return labels + STACK_STEP * railStack(word, showsStatusWord(txn.status), showsBudgetMonth(txn, listMonth))
}

/** What decides how tall the lines a row adds are, and whether the words under an amount stack: how wide the row
    is, and the root's text size. */
export interface RailMetrics {
  rowWidth: number
  rem: number
}

/** How much taller the words stacked under the amount make a row than its one shared line does. */
export function stackExtraPx(
  stack: number,
  metrics: RailMetrics | null,
): number {
  if (stack === 0 || !metrics || metrics.rowWidth > STACK_FROM_REM * metrics.rem) return 0
  const pill = RAIL_PILL_REM * metrics.rem + RAIL_PILL_PX
  const lines = RAIL_WORD_REM * metrics.rem * (stack & 1 ? 2 : 1) + (stack & 2 ? pill : 0)
  return Math.max(0, lines - pill)
}

/**
 * The height of a row of `shape` worked out from a plain row's and from a row with as many labels and nothing
 * stacked, or null for a shape that is only ever measured. The stacked words make the amount's side taller; a row
 * with labels already has that room down its left side, so it grows only by what the labels do not cover.
 */
export function rowFigure(
  shape: number,
  { plain, labelled, metrics }: { plain: number; labelled: number | null; metrics: RailMetrics | null },
): number | null {
  if (shape === STATEMENT_SHAPE) return null
  const labels = shape % STACK_STEP
  const stack = Math.floor(shape / STACK_STEP)
  const base = labels === 0 ? plain : (labelled ?? plain + (metrics ? LABEL_LINE_REM * metrics.rem : LABEL_LINE_PX))
  return Math.max(base, plain + stackExtraPx(stack, metrics))
}

/** Unique within one list; a statement's key has a colon in it, an id does not. */
export function rowKey(row: TransactionListRow): string {
  return row.kind === 'transaction' ? String(row.txn.id) : row.key
}

export interface Sample {
  key: string
  shape: number
  height: number
}

/** What a store starts out believing, in place of the defaults. */
export interface Seed {
  means: ReadonlyMap<number, number>
  header: number
  gap: number
}

/** The heights seen so far, as a store React can subscribe to: a new reading that matters bumps `version`. */
export interface RowHeights {
  subscribe: (listener: () => void) => () => void
  version: () => number
  height: (
    key: string,
    shape: number,
  ) => number
  header: () => number
  gap: () => number
  record: (samples: readonly Sample[]) => void
  setChrome: (
    header: number,
    gap: number,
  ) => void
  /** Where the words under an amount stack, for the rows not yet seen. */
  setRail: (metrics: RailMetrics) => void
  /** What it has learned about rows of each shape, to start another store from. */
  seed: () => Seed
}

interface Total {
  sum: number
  count: number
}

/** What rows of a shape have measured so far, or what the last store learned of them. */
function meanOf(
  totals: ReadonlyMap<number, Total>,
  seed: Seed | undefined,
  shape: number,
): number | undefined {
  const total = totals.get(shape)
  return total ? total.sum / total.count : seed?.means.get(shape)
}

/** A row's height until it has been seen: as tall as the rows of its shape, or worked out from plainer rows. */
function guess(
  shape: number,
  mean: (shape: number) => number | undefined,
  rail: RailMetrics | null,
): number {
  const own = mean(shape)
  if (own !== undefined) return own
  const plain = mean(0) ?? DEFAULT_ROW_PX
  return rowFigure(shape, { plain, labelled: mean(shape % STACK_STEP) ?? null, metrics: rail }) ?? plain
}

/**
 * A new store knows no row by name, since what was measured under one layout does not hold for
 * the next, but rows of a shape are near enough alike across layouts that a `seed` from the last
 * store is a better first guess than the defaults. Starting from the defaults would, for one
 * render, move every row above the screen by the difference.
 */
export function createRowHeights(seed?: Seed): RowHeights {
  const measured = new Map<string, number>()
  const totals = new Map<number, Total>()
  const listeners = new Set<() => void>()
  let version = 0
  let header = seed?.header ?? DEFAULT_HEADER_PX
  let gap = seed?.gap ?? DEFAULT_GAP_PX
  let rail: RailMetrics | null = null

  const bump = () => {
    version += 1
    for (const listener of listeners) listener()
  }
  const mean = (shape: number) => meanOf(totals, seed, shape)
  const estimate = (shape: number) => guess(shape, mean, rail)

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    version: () => version,
    height: (
      key,
      shape,
    ) => measured.get(key) ?? estimate(shape),
    header: () => header,
    gap: () => gap,
    record(samples) {
      let changed = false
      for (const { key, shape, height } of samples) {
        if (!(height > 0)) continue
        const before = measured.get(key)
        if (before !== undefined && Math.abs(before - height) < CHANGE_PX) continue
        if (Math.abs((before ?? estimate(shape)) - height) >= CHANGE_PX) changed = true
        measured.set(key, height)
        const total = totals.get(shape) ?? { sum: 0, count: 0 }
        total.sum += height - (before ?? 0)
        if (before === undefined) total.count += 1
        totals.set(shape, total)
      }
      if (changed) bump()
    },
    seed() {
      const means = new Map(seed?.means)
      for (const [shape, total] of totals) means.set(shape, total.sum / total.count)
      return { means, header, gap }
    },
    setChrome(
      nextHeader,
      nextGap,
    ) {
      if (Math.abs(nextHeader - header) < CHANGE_PX && Math.abs(nextGap - gap) < CHANGE_PX) return
      header = nextHeader
      gap = nextGap
      bump()
    },
    setRail(metrics) {
      if (rail && Math.abs(rail.rowWidth - metrics.rowWidth) < CHANGE_PX && rail.rem === metrics.rem) return
      rail = metrics
      bump()
    },
  }
}
