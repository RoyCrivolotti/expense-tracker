import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { decideTemplate } from '#workers/capture/src/templates.ts'
import type { CaptureTemplate } from '../ports/captureTemplates'
import { ANNOUNCED_CHARGE_DAYS, DUPLICATE_WINDOW, candidateSpan, possibleMatchesFor, type TypedRow } from './duplicate'
import { GROUP_WINDOW_MS, sameMovement, type GroupablePush } from './grouping'
import { sameBillPairs } from './pairs'
import { paymentDirection, rowDirection } from './direction'
import { readPush } from './readPush'
import {
  ANNOUNCED_BILLS,
  NO_THEN_JOINED,
  PARTS,
  PATHS,
  ROWS,
  RULED_OUT,
  TWO_NOTICES,
  TYPED_ENTRIES,
  UNSEEN_WORDINGS,
  WHAT_BUTTONS_TEACH,
  WHAT_DONT_ADD_TEACHES,
  WHICH_STAYS,
  balance,
  both,
  centsOf,
  dayOf,
  enteredAs,
  entriesOf,
  hold,
  instant,
  minutes,
  payment,
  push,
  typed,
  unseenItems,
  type Answer,
  type Item,
  type Row,
  type Span,
} from './sameMoney.cases'
import { memoryOf, type SameAnswer } from './sameAnswers'
import {
  SAME_PAYMENT_DAYS,
  entryKey,
  pairsToAsk,
  sameQuestions,
  whichStays,
  whyNotSame,
  type Money,
  type NotSame,
} from './sameMoney'
import { signedDirection } from './sign'
import { suggestFor } from './suggestion'

/*
 * Runs the table of `sameMoney.cases.ts` twice: `today` through the rules the screens read, and `wanted` through the rule
 * of "Same payment?" (`sameMoney.ts`).
 */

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
  /** The notices of each payment, the one that made it first. */
  payments: Item[][]
  joins: string[]
  wordings: ReturnType<typeof wordingsOf>
}

const hasMinus = (i: Item) => i.kind === 'balance' || i.minus === true || signedDirection(slotsOf(i), null) === 'out'

/** The notices in the order they came, each joined to a waiting payment when every notice behind it allows it. */
function arrive(items: readonly Item[]): Arrived {
  const notices = items.filter((i) => i.kind !== 'typed').sort((a, b) => a.at - b.at)
  const wordings = wordingsOf(notices)
  const asPush = (i: Item): GroupablePush => ({
    amountCents: centsOf(i),
    amountMinus: hasMinus(i),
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
  return { payments, joins, wordings }
}

interface Question {
  asks: string
  /** The waiting payment that leaves the list on "same", and the entry that then answers for it, if it was one. */
  goes: string
  entry?: string
}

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
      ...enteredAs(e),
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

const firsts = (payments: readonly Item[][]) => payments.map(([first]) => first!)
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
  const asked = questionsOf(firsts(payments), typedOf(items), lastIdFirst).map((q) => `ask ${q.asks}`)
  return [...joins, ...asked].join(', ') || 'nothing'
}

/** Answers the questions one by one with the buttons the app has, until one is not asked or has no button. */
function answered(
  items: readonly Item[],
  answers: readonly Answer[],
  lastIdFirst: boolean,
): string {
  let payments = firsts(arrive(items).payments)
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

/** The items as the list hands them to the rule, in the table's letters, with the answers given before. */
function moneyOf(
  items: readonly Item[],
  lastIdFirst: boolean,
): { money: Money[]; answers: SameAnswer[]; joins: string[] } {
  const { payments, joins, wordings } = arrive(items)
  const keyOf = new Map<string, string>()
  let lastId = 0
  function entryOf(
    e: Item,
    from: Pick<Money, 'date' | 'push' | 'minus' | 'wordings' | 'createdAt'> & { key?: string },
  ): Money {
    lastId += 1
    const row = enteredAs(e)
    const key = entryKey(lastId)
    keyOf.set(e.id, key)
    return {
      ...from,
      key,
      amountCents: Math.abs(row.amountCents),
      currency: 'EUR',
      direction: rowDirection(row.type, row.amountCents),
      entry: { row: { ...row, transactionId: lastId }, answeredBy: from.key ?? null },
    }
  }
  const typedIn = typedOf(items).map((e) =>
    entryOf(e, { date: enteredAs(e).date, push: null, minus: false, wordings: [], createdAt: '' }),
  )
  const made = payments.map(([first, ...more], i): Money => {
    // Real ids are random, so they may sort either way. The digit in front does it here.
    const id = `${lastIdFirst ? 9 - i : i}${first!.id}`
    const money: Money = {
      key: id,
      amountCents: centsOf(first!),
      currency: first!.currency ?? 'EUR',
      direction: paymentDirection(typeOf(first!)),
      date: dayOf(first!),
      push: push(first!),
      minus: hasMinus(first!),
      wordings: [first!, ...more].map((n) => wordings.get(n.id)!),
      createdAt: new Date(instant(first!)).toISOString(),
    }
    keyOf.set(first!.id, id)
    return first!.added ? entryOf(first!, money) : money
  })
  const answers = items.flatMap((i): SameAnswer[] => {
    const a = keyOf.get(i.id) ?? i.id
    const before = Array.from({ length: i.askedBefore ?? 0 }, (_, n) => ({ a, b: `gone ${n}`, same: false }))
    return i.differentFrom ? [...before, { a, b: keyOf.get(i.differentFrom) ?? 'gone', same: false }] : before
  })
  return { money: [...made, ...typedIn], answers, joins }
}

const nameOf = (m: Money) => m.entry?.row.description ?? m.key.slice(1)

/** The pairs asked about, the same whatever order the items are listed in. */
function pairsOf(
  money: readonly Money[],
  answers: readonly SameAnswer[],
) {
  const named = (list: readonly Money[]) =>
    pairsToAsk(list, answers)
      .map((pair) => ({ asks: both(nameOf(pair[0]), nameOf(pair[1])), pair }))
      .sort((a, b) => a.asks.localeCompare(b.asks))
  const found = named(money)
  for (const list of shuffles(money)) expect(named(list)).toEqual(found)
  return found
}

function wantedOf(
  items: readonly Item[],
  lastIdFirst: boolean,
): string {
  const { money, answers, joins } = moneyOf(items, lastIdFirst)
  return [...joins, ...pairsOf(money, answers).map((q) => `ask ${q.asks}`)].join(', ') || 'nothing'
}

/** The items once the questions were answered one by one, or the pair that was not asked about. */
function afterAnswers(
  items: readonly Item[],
  given: readonly Answer[],
  lastIdFirst: boolean,
): { money: Money[]; answers: SameAnswer[] } | string {
  const world = moneyOf(items, lastIdFirst)
  let { money } = world
  const answers = [...world.answers]
  for (const answer of given) {
    const [asks, verdict] = answer.split(' ') as [string, string]
    const question = pairsOf(money, answers).find((q) => q.asks === asks)
    if (!question) return `not asked about ${asks}`
    const [a, b] = question.pair
    answers.push({ a: a.key, b: b.key, same: verdict === 'same' })
    if (verdict === 'different') continue
    const { stays } = whichStays(a, b)
    const gone = stays === a ? b : a
    // An entry typed by hand is answered by the payment from now on, and dated by its notice.
    const taken =
      stays.entry && !stays.push
        ? { push: gone.push, date: gone.date, entry: { ...stays.entry, answeredBy: gone.key } }
        : {}
    const kept = { ...stays, ...taken, wordings: [...stays.wordings, ...gone.wordings] }
    money = money.flatMap((m) => (m === gone ? [] : [m === stays ? kept : m]))
  }
  return { money, answers }
}

/** What the answers leave, saying so when one was not asked for, or another still is at the end. */
function wantedAfter(
  items: readonly Item[],
  given: readonly Answer[],
  lastIdFirst: boolean,
): string {
  const after = afterAnswers(items, given, lastIdFirst)
  if (typeof after === 'string') return after
  const { money, answers } = after
  const more = pairsOf(money, answers).map((q) => `, still asked about ${q.asks}`)
  const left = money.filter((m) => !m.entry).map(nameOf)
  return (left.length === 0 ? 'nothing left to review' : `left to review: ${left.sort().join('+')}`) + more.join('')
}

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

describe.each(Object.entries(PARTS))('"Same payment?", %s', (_part, rows) => {
  it.each(rows)('%s', (_name, row) => {
    expect(eitherWay((last) => wantedOf(row.items, last))).toBe(row.wanted)
  })
})

describe('"Same payment?", the questions answered one after the other', () => {
  it.each(PATHS)('%s', (_name, { items, answers, wanted }) => {
    expect(eitherWay((last) => wantedAfter(items, answers, last))).toBe(wanted)
  })
})

describe('why two items are not asked about', () => {
  const refused = entriesOf(RULED_OUT).flatMap(([reason, rows]) =>
    rows.filter((r) => r.wanted === 'nothing').map((r): [NotSame, string, Row] => [reason, r.name, r]),
  )
  it.each(refused)('%s: %s', (reason, _name, { items }) => {
    const { money, answers } = moneyOf(items, false)
    const [a, b] = money as [Money, Money]
    const memory = memoryOf(money, answers)
    expect([whyNotSame(a, b, memory), whyNotSame(b, a, memory)]).toEqual([reason, reason])
  })

  it('is refused at least once for every reason', () => {
    expect(new Set(refused.map(([reason]) => reason))).toEqual(new Set(Object.keys(RULED_OUT)))
  })
})

describe('a no follows what its item became', () => {
  it.each(entriesOf(NO_THEN_JOINED))('%s', (_name, { items, paths }) => {
    const after = afterAnswers(items, paths[0].answers, false)
    if (typeof after === 'string') throw new Error(after)
    const [a, joined] = after.money as [Money, Money]
    // The two items of an answer are stored in the order of their ids, which are random.
    for (const answers of [after.answers, after.answers.map((x) => ({ ...x, a: x.b, b: x.a }))]) {
      const memory = memoryOf(after.money, answers)
      expect([whyNotSame(a, joined, memory), whyNotSame(joined, a, memory)]).toEqual([
        'said-different',
        'said-different',
      ])
      expect([memory.asked(a.key), memory.asked(joined.key)]).toEqual([1, 2])
    }
  })
})

describe('which of two items stays', () => {
  it.each(entriesOf(WHICH_STAYS))('%s', (_name, { items, stays, why, line }) => {
    const { money } = moneyOf(items, false)
    const [a, b] = money as [Money, Money]
    for (const kept of [whichStays(a, b), whichStays(b, a)]) {
      expect([nameOf(kept.stays), kept.why]).toEqual([stays, why])
      expect(line).toContain(kept.stays.entry ? stays : `${Number(kept.stays.date.slice(8))} Jun`)
    }
  })

  it('is asked against the entry entered last, also when its id has one more digit', () => {
    const [waiting, entry] = moneyOf([payment('A'), typed('T', '5 min')], false).money as [Money, Money]
    const numbered = (transactionId: number): Money => ({
      ...entry,
      key: entryKey(transactionId),
      entry: { ...entry.entry!, row: { ...entry.entry!.row, transactionId } },
    })
    expect(pairsToAsk([waiting, numbered(10), numbered(9)], [])[0]![1].key).toBe('entry:10')
  })

  it('is what each waiting payment of the list carries, with the other item', () => {
    const { money } = moneyOf([hold('A'), balance('B', '1 day')], false)
    expect([...sameQuestions(money, [])]).toEqual([
      ['1B', { other: { payment: '0A' }, stays: 'this', why: 'minus' }],
      ['0A', { other: { payment: '1B' }, stays: 'other', why: 'minus' }],
    ])
    const typedIn = moneyOf([payment('A'), typed('T', '5 min')], false).money
    expect([...sameQuestions(typedIn, [])]).toEqual([
      [
        '0A',
        {
          other: {
            entry: { transactionId: 1, description: 'T', date: '2026-06-10', amountCents: 1250, type: 'expense' },
          },
          stays: 'other',
          why: 'entry',
        },
      ],
    ])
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
  // Each window of the rules: the column it decides, the rows it decides, how far apart their two items are, and its last step inside.
  it.each([
    ['today', 'joining on arrival', TWO_NOTICES['another wording'], GROUP_WINDOW_MS / 60_000, 1, 0],
    ['today', 'an entry before a payment', TYPED_ENTRIES['a payment'], -DUPLICATE_WINDOW.daysBack * DAY, -DAY, 0],
    ['today', 'an entry after a payment', TYPED_ENTRIES['a payment'], DUPLICATE_WINDOW.daysForward * DAY, DAY, 0],
    [
      'today',
      'an entry after a bill’s named day',
      TYPED_ENTRIES['an announced bill'],
      DUPLICATE_WINDOW.daysForward * DAY,
      DAY,
      2,
    ],
    ['today', 'a charge on the day its notice named', ANNOUNCED_BILLS['a charge after the notice'], 0, -DAY, 2],
    [
      'today',
      'a charge after its notice',
      ANNOUNCED_BILLS['a charge after the notice'],
      ANNOUNCED_CHARGE_DAYS * DAY,
      DAY,
      2,
    ],
    ['wanted', 'two notices', TWO_NOTICES['another wording'], SAME_PAYMENT_DAYS * DAY, DAY, 0],
    ['wanted', 'an entry before a payment', TYPED_ENTRIES['a payment'], -SAME_PAYMENT_DAYS * DAY, -DAY, 0],
    ['wanted', 'an entry after a payment', TYPED_ENTRIES['a payment'], SAME_PAYMENT_DAYS * DAY, DAY, 0],
    [
      'wanted',
      'an entry before a bill’s notice',
      TYPED_ENTRIES['an announced bill'],
      -SAME_PAYMENT_DAYS * DAY,
      -DAY,
      0,
    ],
    [
      'wanted',
      'an entry after a bill’s named day',
      TYPED_ENTRIES['an announced bill'],
      ANNOUNCED_CHARGE_DAYS * DAY,
      DAY,
      2,
    ],
    ['wanted', 'a charge on the day its notice named', ANNOUNCED_BILLS['a charge after the notice'], 0, -DAY, 2],
    [
      'wanted',
      'a charge after its notice',
      ANNOUNCED_BILLS['a charge after the notice'],
      ANNOUNCED_CHARGE_DAYS * DAY,
      DAY,
      2,
    ],
  ] as const)(
    'has a row on the edge of a window and one a step past it: %s, %s',
    (column, _name, table, edge, step, named) => {
      const rows: readonly Row[] = Array.isArray(table) ? (table as readonly Row[]) : Object.values(table).flat()
      const at = (gap: number) =>
        rows.filter((r) => r.items[1]!.at - r.items[0]!.at === gap + named * DAY).map((r) => r[column] !== 'nothing')
      expect(at(edge)).toContain(true)
      expect(at(edge + step)).toContain(false)
      expect(at(edge + step)).not.toContain(true)
    },
  )
})
