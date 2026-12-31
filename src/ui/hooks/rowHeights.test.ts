import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Transaction } from '#src/types.ts'
import type { TransactionListRow } from '#src/engine/index.ts'
import { remOf } from '#src/testing/styleDeclarations.ts'
import {
  LABEL_LINE_REM,
  RAIL_PILL_PX,
  RAIL_PILL_REM,
  RAIL_WORD_REM,
  STACK_FROM_REM,
  createRowHeights,
  rowKey,
  rowShape,
  stackExtraPx,
} from './rowHeights'

function txnRow(
  id: number,
  labelIds?: number[],
  more: Partial<Transaction> = {},
): TransactionListRow {
  const txn: Transaction = {
    id,
    date: '2026-07-15',
    budgetMonth: '2026-07',
    description: 'Coffee',
    accountId: 1,
    categoryId: 1,
    type: 'expense',
    amountCents: 350,
    cancelled: false,
    status: 'posted',
    ...(labelIds ? { labelIds } : {}),
    ...more,
  }
  return { kind: 'transaction', txn }
}

const statement: TransactionListRow = {
  kind: 'statement-payment',
  key: '2:2026-06',
  date: '2026-06-15',
  budgetMonth: '2026-06',
  cardAccountId: 2,
  debitAccountId: 1,
  amountCents: 137_345,
  cardName: 'Iberia Icon',
}

describe('rowShape and rowKey', () => {
  it('tells rows apart by what changes their height', () => {
    expect(rowShape(txnRow(1))).toBe(0)
    expect(rowShape(txnRow(1, []))).toBe(0)
    expect(rowShape(txnRow(1, [4]))).toBe(1)
    expect(rowShape(txnRow(1, [4, 5]))).toBe(2)
    expect(rowShape(txnRow(1, [4, 5, 6, 7, 8]))).toBe(3)
    expect(rowShape(statement)).toBe(16)
  })

  it('tells apart the rows whose words stack under the amount by how many lines they stack', () => {
    const refund = { type: 'refund', amountCents: 2_400 } as const
    const forecast = { status: 'forecast' } as const
    const inJuly = '2026-07'
    expect(rowShape(txnRow(1, [], refund), inJuly)).toBe(0)
    expect(rowShape(txnRow(1, [], { ...refund, ...forecast }), inJuly)).toBe(4)
    expect(rowShape(txnRow(1, [], refund), '2026-08')).toBe(8)
    expect(rowShape(txnRow(1, [], { ...refund, ...forecast }))).toBe(12)
    expect(rowShape(txnRow(1, [4, 5], { type: 'investment', amountCents: -500, ...forecast }), inJuly)).toBe(6)
    // A status or a month with no word beside it shares one line, as on every other row.
    expect(rowShape(txnRow(1, [], forecast))).toBe(0)
  })

  it('keys a transaction by its id and a statement by its own key, which cannot collide', () => {
    expect(rowKey(txnRow(42))).toBe('42')
    expect(rowKey(statement)).toBe('2:2026-06')
  })
})

describe('createRowHeights', () => {
  it('guesses until it has seen a row', () => {
    const heights = createRowHeights()
    expect(heights.height('1', 0)).toBe(62)
    expect(heights.header()).toBe(28)
    expect(heights.gap()).toBe(16)
  })

  it('guesses a row like those it has seen, once it has seen some', () => {
    const heights = createRowHeights()
    heights.record([
      { key: '1', shape: 0, height: 60 },
      { key: '2', shape: 0, height: 64 },
    ])
    expect(heights.height('3', 0)).toBe(62)
    expect(heights.height('1', 0)).toBe(60)
  })

  it('adds a line for a row with labels until it has seen one, and a plain row height for a statement', () => {
    const heights = createRowHeights()
    heights.record([{ key: '1', shape: 0, height: 50 }])
    expect(heights.height('2', 2)).toBe(72)
    expect(heights.height('3', 16)).toBe(50)
    heights.record([{ key: '2', shape: 2, height: 80 }])
    expect(heights.height('4', 2)).toBe(80)
    heights.record([{ key: '3', shape: 16, height: 90 }])
    expect(heights.height('5', 16)).toBe(90)
  })

  it('works out a row whose words stack from the lines they take, where they stack and at the text size', () => {
    const heights = createRowHeights()
    heights.record([
      { key: '1', shape: 0, height: 50 },
      { key: '2', shape: 1, height: 72 },
    ])
    expect(heights.height('3', 4)).toBe(50)
    heights.setRail({ rowWidth: 343, rem: 16 })
    expect(heights.height('3', 4)).toBeCloseTo(50 + 2 * 0.9 * 16 - (1.14 * 16 + 2))
    expect(heights.height('4', 8)).toBeCloseTo(50 + 0.9 * 16)
    expect(heights.height('5', 12)).toBeCloseTo(50 + 2 * 0.9 * 16)
    // A row with a label has more room down its left side than the status takes, but not than all three take.
    expect(heights.height('6', 5)).toBe(72)
    expect(heights.height('7', 13)).toBeCloseTo(50 + 2 * 0.9 * 16)
    heights.setRail({ rowWidth: 343, rem: 24 })
    expect(heights.height('5', 12)).toBeCloseTo(50 + 2 * 0.9 * 24)
    heights.setRail({ rowWidth: 864, rem: 16 })
    expect(heights.height('5', 12)).toBe(50)
    heights.record([{ key: '8', shape: 12, height: 81 }])
    expect(heights.height('9', 12)).toBe(81)
  })

  it('lays the list out again when where the words stack changes, and not otherwise', () => {
    const heights = createRowHeights()
    const listener = vi.fn()
    heights.subscribe(listener)
    heights.setRail({ rowWidth: 343, rem: 16 })
    heights.setRail({ rowWidth: 343.2, rem: 16 })
    expect(listener).toHaveBeenCalledTimes(1)
    heights.setRail({ rowWidth: 343, rem: 20 })
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('tells subscribers when a reading changes what it believes', () => {
    const heights = createRowHeights()
    const listener = vi.fn()
    heights.subscribe(listener)
    const before = heights.version()
    heights.record([{ key: '1', shape: 0, height: 70 }])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(heights.version()).toBe(before + 1)
  })

  it('stays quiet for a reading that agrees with the guess, or with the last one', () => {
    const heights = createRowHeights()
    const listener = vi.fn()
    heights.subscribe(listener)
    heights.record([{ key: '1', shape: 0, height: 62.2 }])
    expect(listener).not.toHaveBeenCalled()
    heights.record([{ key: '1', shape: 0, height: 62.4 }])
    expect(listener).not.toHaveBeenCalled()
    expect(heights.height('1', 0)).toBe(62.2)
  })

  it('follows a row that changes size', () => {
    const heights = createRowHeights()
    const listener = vi.fn()
    heights.subscribe(listener)
    heights.record([{ key: '1', shape: 0, height: 62 }])
    heights.record([{ key: '1', shape: 0, height: 90 }])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(heights.height('1', 0)).toBe(90)
    expect(heights.height('2', 0)).toBe(90)
  })

  it('ignores a reading from something with no layout', () => {
    const heights = createRowHeights()
    const listener = vi.fn()
    heights.subscribe(listener)
    heights.record([
      { key: '1', shape: 0, height: 0 },
      { key: '2', shape: 0, height: Number.NaN },
    ])
    expect(listener).not.toHaveBeenCalled()
    expect(heights.height('1', 0)).toBe(62)
  })

  it('stops telling a subscriber that has left', () => {
    const heights = createRowHeights()
    const listener = vi.fn()
    heights.subscribe(listener)()
    heights.record([{ key: '1', shape: 0, height: 99 }])
    expect(listener).not.toHaveBeenCalled()
  })

  it('starts a new store from what an old one learned about each shape, but not about any row', () => {
    const old = createRowHeights()
    old.record([
      { key: '1', shape: 0, height: 58 },
      { key: '2', shape: 2, height: 90 },
    ])
    old.setChrome(30, 12)
    const next = createRowHeights(old.seed())
    expect(next.height('1', 0)).toBe(58)
    expect(next.height('9', 2)).toBe(90)
    expect(next.height('3', 3)).toBe(80)
    expect([next.header(), next.gap()]).toEqual([30, 12])
    next.record([{ key: '1', shape: 0, height: 60 }])
    expect(next.height('5', 0)).toBe(60)
    expect(next.seed().means.get(2)).toBe(90)
  })

  it('takes the header height and the gap, and says so only when they move', () => {
    const heights = createRowHeights()
    const listener = vi.fn()
    heights.subscribe(listener)
    heights.setChrome(28.2, 16.1)
    expect(listener).not.toHaveBeenCalled()
    heights.setChrome(32, 16)
    expect(listener).toHaveBeenCalledTimes(1)
    expect([heights.header(), heights.gap()]).toEqual([32, 16])
    heights.setChrome(32, 24)
    expect(listener).toHaveBeenCalledTimes(2)
  })
})

describe('the stylesheet the figures are read from', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/ui/components/TransactionList.module.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  /** The declarations of the first rule for exactly this selector, in `source`. */
  const rule = (
    selector: string,
    source = css,
  ): string => {
    for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g))
      if (match[1]!.split(',').some((part) => part.trim() === selector)) return match[2]!
    return ''
  }
  const value = (
    declarations: string,
    property: string,
  ) => new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+);`).exec(declarations)?.[1]?.trim()

  it('stacks the words under an amount in a row as narrow as the figures say, one under another', () => {
    const at = [...css.matchAll(/@container \(max-width: ([\d.]+)rem\) \{/g)].find((match) =>
      css.slice(match.index + match[0].length).match(/^[^@]*\.railMeta:has\(> \.kindWord\)/),
    )
    expect(Number(at?.[1])).toBe(STACK_FROM_REM)
    const stacked = rule('.railMeta:has(> .kindWord)', css.slice(at?.index ?? 0))
    expect(value(stacked, 'flex-direction')).toBe('column')
    expect(value(stacked, 'gap')).toBe('0')
  })

  it('draws each word at the height the figures give it, and the shared line as tall as the pill', () => {
    for (const word of ['.kindWord', '.statusWord']) {
      const declarations = rule(word)
      expect(remOf(value(declarations, 'font-size') ?? '') * Number(value(declarations, 'line-height'))).toBeCloseTo(
        RAIL_WORD_REM,
      )
    }
    const pill = /calc\((var\(--[\w-]+\)) \* ([\d.]+) \+ ([\d.]+)rem \+ ([\d.]+)px\)/.exec(
      value(rule('.railMeta'), 'min-height') ?? '',
    )
    expect(remOf(pill?.[1] ?? '') * Number(pill?.[2]) + Number(pill?.[3])).toBeCloseTo(RAIL_PILL_REM)
    expect(Number(pill?.[4])).toBe(RAIL_PILL_PX)
  })

  it('adds a label line as tall as a chip and the gap above it, at the text size', () => {
    const chips = readFileSync(resolve(process.cwd(), 'src/ui/components/LabelChip.module.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    const chip = rule('.chip', chips)
    const padding = value(chip, 'padding')?.split(' ')[0] ?? ''
    expect(
      Number.parseFloat(value(rule('.body'), 'gap') ?? '') +
        remOf(value(chip, 'font-size') ?? '') * Number(value(chip, 'line-height')) +
        2 * Number.parseFloat(padding),
    ).toBeCloseTo(LABEL_LINE_REM)
    const heights = createRowHeights()
    heights.record([{ key: '1', shape: 0, height: 50 }])
    expect(heights.height('2', 1)).toBe(72)
    heights.setRail({ rowWidth: 864, rem: 24 })
    expect(heights.height('2', 1)).toBeCloseTo(50 + LABEL_LINE_REM * 24)
  })

  it('works out nothing for a row that does not stack', () => {
    expect(stackExtraPx(0, { rowWidth: 300, rem: 16 })).toBe(0)
    expect(stackExtraPx(3, null)).toBe(0)
    expect(stackExtraPx(3, { rowWidth: STACK_FROM_REM * 16 + 1, rem: 16 })).toBe(0)
  })
})
