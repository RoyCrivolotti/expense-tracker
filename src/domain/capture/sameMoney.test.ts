import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { decideTemplate } from '#workers/capture/src/templates.ts'
import type { CaptureTemplate } from '../ports/captureTemplates'
import { ANNOUNCED_CHARGE_DAYS, DUPLICATE_WINDOW, candidateSpan, possibleMatchesFor, type TypedRow } from './duplicate'
import { GROUP_WINDOW_MS, sameMovement, type GroupablePush } from './grouping'
import { sameBillPairs } from './pairs'
import { readPush } from './readPush'
import { shiftDay } from './reviewDates'
import {
  ANNOUNCED_BILLS,
  ANSWERS,
  DECIDED_BY_HAND,
  GROUPS,
  LEFT_OUT,
  MIXES,
  RULED_OUT,
  SAME_PAYMENT,
  TWO_NOTICES,
  TYPED_ENTRIES,
  UNSEEN_WORDINGS,
  WHAT_BUTTONS_TEACH,
  WHAT_DONT_ADD_TEACHES,
  itemsOf,
  minutes,
  unseenItems,
  type Answer,
  type Item,
  type Path,
  type Row,
  type Span,
} from './sameMoney.cases'
import { signedDirection } from './sign'
import { suggestFor } from './suggestion'

/* Runs the table of `sameMoney.cases.ts` through today's rules. Only its `today` column is checked, never `wanted`. */

// 10 June 2026 at 14:00 on the phone, so no row crosses midnight by its hours alone.
const START = Date.parse('2026-06-10T12:00:00Z')
const instant = (item: Item) => START + item.at * 60_000
const arrival = (item: Item) => new Date(instant(item) + 2 * 3_600_000).toISOString().replace('Z', '+02:00')
const dayOf = (item: Item) => shiftDay(arrival(item).slice(0, 10), item.named ?? 0)
const centsOf = ({ cents = 1250 }: Item) => cents
const push = (item: Item) => ({
  occurredAt: item.utc ? new Date(instant(item)).toISOString() : arrival(item),
  localDate: dayOf(item),
})

/** The wording of each notice, found as the Worker finds it: by the kind of row, or from the text of an unseen one. */
function wordingsOf(notices: readonly Item[]): Map<string, Pick<GroupablePush, 'templateId' | 'shapeId'>> {
  const known: Array<CaptureTemplate & { app: string; title: string }> = []
  return new Map(
    notices.map((n) => {
      if (!n.text) return [n.id, { templateId: n.kind, shapeId: n.kind }]
      const { app, title, body } = n.text
      const reading = readPush(title, body)
      const candidates = n.together ? [] : known.filter((t) => t.app === app && t.title === reading.titleSkeleton)
      const { decision } = decideTemplate(candidates, reading, () => `wording of ${n.id}`)
      if (decision.kind === 'new') {
        const { templateId, skeleton } = decision.template
        const learned = { merchantStart: null, merchantEnd: null, ignoredAt: null }
        known.unshift({ app, title: reading.titleSkeleton, templateId, skeleton, ...learned })
      }
      const templateId =
        decision.kind === 'new'
          ? decision.template.templateId
          : decision.kind === 'existing'
            ? decision.templateId
            : null
      return [n.id, { templateId, shapeId: `${app}: ${reading.skeleton}` }]
    }),
  )
}

const slotsOf = ({ text }: Item) => (text ? readPush(text.title, text.body).slots : [])

/** The type the list shows: the row's own, or what the list makes of a wording never added. */
function typeOf(item: Item) {
  if (!item.text) return item.type === undefined ? 'expense' : item.type
  const input = { amountCents: centsOf(item), accountId: null, suggestedType: 'expense' as const, slots: slotsOf(item) }
  return suggestFor(input, null, []).type
}

interface Arrived {
  /** The notices that made a payment of their own. */
  payments: Item[]
  joins: string[]
}

/** The notices in the order they came, each joined to a waiting payment when every notice behind it allows it. */
function arrive(items: readonly Item[]): Arrived {
  const notices = items.filter((i) => i.kind !== 'typed').sort((a, b) => a.at - b.at)
  const wordings = wordingsOf(notices)
  const asPush = (i: Item): GroupablePush => ({
    amountCents: centsOf(i),
    amountMinus: i.kind === 'balance' || signedDirection(slotsOf(i), null) === 'out',
    currency: i.currency ?? 'EUR',
    occurredAtMs: instant(i),
    ...wordings.get(i.id)!,
  })
  const payments: Item[][] = []
  const joins: string[] = []
  for (const notice of notices) {
    const open = payments.find(
      ([first, ...more]) =>
        !first!.added && [first!, ...more].every((other) => sameMovement(asPush(other), asPush(notice))),
    )
    if (open) {
      joins.push(`join ${open[0]!.id}+${notice.id}`)
      open.push(notice)
    } else payments.push([notice])
  }
  return { payments: payments.map(([first]) => first!), joins }
}

interface Question {
  asks: string
  /** The waiting payment that leaves the list on "same", and the entry that then answers for it, if it was one. */
  goes: string
  entry?: string
}

const both = (
  a: string,
  b: string,
) => [a, b].sort().join('+')

/** Every order worth trying: the list turned round step by step, forwards and backwards. All of them, up to three items. */
function shuffles<T>(list: readonly T[]): T[][] {
  const turns = (l: readonly T[]) => l.map((_, i) => [...l.slice(i), ...l.slice(0, i)])
  return list.length === 0 ? [[]] : [...turns(list), ...turns([...list].reverse())]
}

/** What the review list asks about these items, the same whatever order they are listed in. */
function questionsOf(
  payments: readonly Item[],
  entries: readonly Item[],
  lastIdFirst: boolean,
  answering: ReadonlyMap<string, Item> = new Map(),
): Question[] {
  const waiting = payments
    .filter((p) => !p.added)
    .map((p, i) => ({
      // Real ids are random, so they may sort either way. The digit in front does it here and comes off below.
      id: `${lastIdFirst ? 9 - i : i}${p.id}`,
      amountCents: centsOf(p),
      currency: p.currency ?? 'EUR',
      suggestedType: typeOf(p),
      ...push(p),
      createdAt: new Date(instant(p)).toISOString(),
      push: push(p),
    }))
  const saved: TypedRow[] = [...entries, ...payments.filter((p) => p.added)].map((e, i) => {
    const notice = e.kind === 'typed' ? answering.get(e.id) : e
    return {
      id: i + 1,
      date: dayOf(e),
      description: e.id,
      type: e.type ?? 'expense',
      amountCents: centsOf(e) ?? 0,
      accountId: e.account ?? 1,
      answers: notice ? push(notice) : null,
    }
  })
  const span = candidateSpan(waiting)
  const near = saved.filter((r) => span && r.date >= span.from && r.date <= span.to)
  const ask = (
    list: typeof waiting,
    rows: TypedRow[],
  ): Question[] => [
    ...sameBillPairs(list).map((p) => ({
      asks: both(p.announcement.slice(1), p.charge.slice(1)),
      goes: p.announcement.slice(1),
    })),
    ...[...possibleMatchesFor(list, rows)].flatMap(([id, match]) =>
      match ? [{ asks: both(id.slice(1), match.description), goes: id.slice(1), entry: match.description }] : [],
    ),
  ]
  const inOrder = (questions: Question[]) => questions.sort((a, b) => a.asks.localeCompare(b.asks))
  const answer = inOrder(ask(waiting, near))
  for (const list of shuffles(waiting)) {
    for (const rows of shuffles(near)) expect(inOrder(ask(list, rows))).toEqual(answer)
  }
  return answer
}

const typedOf = (items: readonly Item[]) => items.filter((i) => i.kind === 'typed').sort((a, b) => a.at - b.at)

/** The outcome whichever way the random ids sort: one, or two with `or` between them when chance decides. */
const eitherWay = (outcome: (lastIdFirst: boolean) => string) =>
  [...new Set([outcome(false), outcome(true)])].sort().join(' or ')

/** What the app does with these items, in the table's words. */
function todayOf(
  items: readonly Item[],
  lastIdFirst: boolean,
): string {
  const { payments, joins } = arrive(items)
  const asked = questionsOf(payments, typedOf(items), lastIdFirst).map((q) => `ask ${q.asks}`)
  return [...joins, ...asked].join(', ') || 'nothing'
}

/** Answers the questions one by one with the buttons the app has, until one is not asked or has no button. */
function answered(
  items: readonly Item[],
  answers: readonly Answer[],
  lastIdFirst: boolean,
): string {
  let payments = arrive(items).payments
  const answering = new Map<string, Item>()
  for (const answer of answers) {
    const [pair, verdict] = answer.split(' ') as [string, string]
    const question = questionsOf(payments, typedOf(items), lastIdFirst, answering).find((q) => q.asks === pair)
    if (!question) return `not asked about ${pair}`
    if (verdict === 'different') return `no way to say ${pair} are different`
    if (question.entry)
      answering.set(
        question.entry,
        payments.find((p) => p.id === question.goes)!,
      )
    payments = payments.filter((p) => p.id !== question.goes)
  }
  const left = payments.filter((p) => !p.added).map((p) => p.id)
  return left.length === 0 ? 'nothing left to review' : `left to review: ${left.sort().join('+')}`
}

type Keyed<T> = Array<[string, T]>
const named = (
  prefix: string,
  rows: readonly Row[],
): Keyed<Row> => rows.map((r) => [prefix ? `${prefix}: ${r.name}` : r.name, r])
const eachIn = (table: Record<string, readonly Row[]>): Keyed<Row> =>
  Object.entries(table).flatMap(([key, rows]) => named(key, rows))
const entriesOf = <K extends string, V>(table: Record<K, V>) => Object.entries(table) as Array<[K, V]>

const unseen = entriesOf(UNSEEN_WORDINGS).flatMap(([name, pair]): Row[] => [
  { ...pair.aMinuteLater, name: `${name}, a minute apart`, items: unseenItems(pair, '1 min') },
  { ...pair.anHourLater, name: `${name}, an hour apart`, items: unseenItems(pair, '1 h') },
])

const PARTS: Record<string, Keyed<Row>> = {
  'two notices': entriesOf(TWO_NOTICES).flatMap(([wording, gaps]) =>
    entriesOf(gaps).flatMap(([gap, rows]) => named(`${wording}, ${gap} apart`, rows)),
  ),
  'an announced bill': eachIn(ANNOUNCED_BILLS),
  'an entry typed by hand': eachIn(TYPED_ENTRIES),
  'what rules a pair out': [...named('the same payment', SAME_PAYMENT), ...eachIn(RULED_OUT)],
  groups: entriesOf(GROUPS).flatMap(([spacing, wordings]) =>
    entriesOf(wordings).flatMap(([wording, groups]) =>
      groups.map((g): [string, Row] => {
        const name = `${g.waiting} waiting (${wording}), ${g.saved}, ${spacing}`
        return [name, { ...g, name, items: itemsOf(g, wording, spacing) }]
      }),
    ),
  ),
  mixes: named('', MIXES),
  'left out on purpose': named('', LEFT_OUT),
  'decided by hand': eachIn(DECIDED_BY_HAND),
  'wordings never seen before': named('', unseen),
}
const PATHS = Object.entries(ANSWERS).flatMap(([name, { items, paths }]) =>
  paths.map((p): [string, Path & { items: readonly Item[] }] => [
    `${name}: ${p.answers.join(', then ')}`,
    { ...p, items },
  ]),
)
const ROWS = Object.values(PARTS).flat()

describe.each(Object.entries(PARTS))('today, %s', (_part, rows) => {
  it.each(rows)('%s', (_name, row) => {
    expect(eitherWay((last) => todayOf(row.items, last))).toBe(row.today)
  })
})

describe('today, the questions answered one after the other', () => {
  it.each(PATHS)('%s', (_name, { items, answers, today: outcome }) => {
    expect(eitherWay((last) => answered(items, answers, last))).toBe(outcome)
  })
})

describe('two notices of wordings the app has never seen', () => {
  it.each(entriesOf(UNSEEN_WORDINGS))('%s', (_name, pair) => {
    const [a, b] = [...wordingsOf(unseenItems(pair, '1 h')).values()]
    const alike = a!.templateId === b!.templateId || a!.shapeId === b!.shapeId
    expect(alike ? 'alike' : 'unlike').toBe(pair.readAs)
  })
})

describe('the table itself', () => {
  const lessons = [...Object.entries(WHAT_BUTTONS_TEACH), ...Object.entries(WHAT_DONT_ADD_TEACHES)]

  it('marks every row whose today is not what is wanted, and no other', () => {
    const misMarked = [...ROWS, ...PATHS, ...lessons].filter(
      ([, r]) => (JSON.stringify(r.today) === JSON.stringify(r.wanted)) !== (r.mark === undefined),
    )
    expect(misMarked.map(([name]) => name)).toEqual([])
  })

  it('names each row once, so a failing test points at one', () => {
    const names = [...ROWS, ...PATHS].map(([name]) => name)
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([])
  })

  it('writes what is wanted as today is written, about items of the row', () => {
    const unknown = ROWS.filter(([, { items, wanted }]) => {
      const ids = new Set(items.map((i) => i.id))
      const steps = wanted === 'nothing' ? [] : wanted.split(/, | or /)
      return !steps.every((step) => {
        const [, a, b] = /^(?:ask|join) (\w+)\+(\w+)$/.exec(step) ?? []
        return a !== undefined && b !== undefined && a < b && ids.has(a) && ids.has(b)
      })
    })
    expect(unknown.map(([name]) => name)).toEqual([])
  })

  it('puts the notices as far apart as their heading says', () => {
    for (const gaps of Object.values(TWO_NOTICES)) {
      for (const [gap, rows] of entriesOf(gaps)) {
        for (const { items } of rows) expect(items[1]!.at - items[0]!.at).toBe(minutes(gap as Span))
      }
    }
  })

  it('points only at tests that exist', () => {
    const known = [...ROWS, ...lessons].flatMap(([, r]) => r.testedIn ?? [])
    const missing = known.filter(({ file, title }) => {
      const source = readFileSync(path.resolve(import.meta.dirname, '../../..', file), 'utf8')
      return !source.includes(title)
    })
    expect(known.length).toBeGreaterThan(0)
    expect(missing).toEqual([])
  })

  const DAY = 1440
  // Each window of today's rules: the rows it decides, how far apart their two items are, and its last step inside.
  it.each([
    ['joining on arrival', TWO_NOTICES['another wording'], GROUP_WINDOW_MS / 60_000, 1, 0],
    ['an entry before a payment', TYPED_ENTRIES['a payment'], -DUPLICATE_WINDOW.daysBack * DAY, -DAY, 0],
    ['an entry after a payment', TYPED_ENTRIES['a payment'], DUPLICATE_WINDOW.daysForward * DAY, DAY, 0],
    [
      'an entry after a bill’s named day',
      TYPED_ENTRIES['an announced bill'],
      DUPLICATE_WINDOW.daysForward * DAY,
      DAY,
      2,
    ],
    ['a charge on the day its notice named', ANNOUNCED_BILLS['a charge after the notice'], 0, -DAY, 2],
    ['a charge after its notice', ANNOUNCED_BILLS['a charge after the notice'], ANNOUNCED_CHARGE_DAYS * DAY, DAY, 2],
  ] as const)('has a row on the edge of a window and one a step past it: %s', (_name, table, edge, step, named) => {
    const rows: readonly Row[] = Array.isArray(table) ? (table as readonly Row[]) : Object.values(table).flat()
    const at = (gap: number) =>
      rows.filter((r) => r.items[1]!.at - r.items[0]!.at === gap + named * DAY).map((r) => r.today !== 'nothing')
    expect(at(edge)).toContain(true)
    expect(at(edge + step)).toContain(false)
    expect(at(edge + step)).not.toContain(true)
  })
})
