/**
 * Every way two notices, or a notice and an entry, can be the same money: one row each, on invented data.
 *
 * `today` is what the screens ask, through the rules they read (`sameBillPairs`, `possibleMatchesFor`). `wanted` is what
 * "Same payment?" asks, by the rule of `sameMoney.ts`, which no screen reads yet. `sameMoney.test.ts` checks both, and
 * `application/decisionTeaching.test.ts` what the buttons teach.
 *
 * Every outcome is written out, to be read by a person. Never fill one in from the code it judges.
 *
 * How to read a row: `[hold('A'), balance('B', '1 day')]` is a card hold and, a day later, the balance notice of its
 * charge, both waiting for a look. `ask A+B` is a question about those two, `join A+B` one payment made of both without a
 * word, `nothing` two items nobody is asked about. Where `today` and `wanted` differ, `mark` says whether today is
 * `wrong`, or `accidental`: an answer nobody chose.
 *
 * Of two entries equally close to a payment, the one entered last is asked about first, as the app does today. The design
 * only says that an entry comes before a waiting payment. The rows it decides carry `LAST_ENTERED`.
 *
 * `RULED_OUT` has a list for every reason the rule can give, so a new reason without a row does not compile.
 * `mayAnswerBoth` for a payment no notice made is reached only when an entry is submitted, and is left to
 * `duplicate.test.ts`.
 *
 * Two limits are outside what pure functions see, so they have no row: payments past the first page of the list are
 * compared with nothing, and a monthly series may be suggested on either of two payments until they are told apart.
 */
import { shiftDay } from './reviewDates'
import type { NotSame, Staying } from './sameMoney'
import type { SuggestedType } from './types'

type Part = `${number} ${'min' | 'h' | 'day' | 'days'}`
/** A time after the first item: `2 h`, `1 day 30 min`, `-5 days`. */
export type Span = Part | `${Part} ${Part}` | `${Part} ${Part} ${Part}`

const MINUTES = { min: 1, h: 60, day: 1440, days: 1440 } as const

export const minutes = (span: Span): number =>
  [...span.matchAll(/(-?\d+) (min|h|days?)/g)].reduce(
    (sum, [, n, unit]) => sum + Number(n) * MINUTES[unit as keyof typeof MINUTES],
    0,
  )

/** The bank's own words, for the rows about wordings the app has never seen. */
export interface NoticeText {
  app: string
  title: string
  body: string
}

/** A notice, or an entry typed by hand. Two notices of one `kind` are worded alike. */
export interface Item {
  id: string
  kind: 'payment' | 'offer' | 'balance' | 'otherApp' | 'hold' | 'bill' | 'typed' | 'unseen'
  /** Minutes after the first item. */
  at: number
  /** Already in the app, from this notice. */
  added?: boolean
  cents?: number | null
  type?: SuggestedType | null
  currency?: string
  /** How many days after its arrival the notice says the money will move. */
  named?: number
  /** Written with a minus on its amount, where its kind is not. */
  minus?: boolean
  /** Stored in UTC, from before the Worker kept the phone's clock. */
  utc?: boolean
  /** The account of an entry. */
  account?: number
  /** The item the person said is another payment, which may be gone since. The screens have no button for it yet. */
  differentFrom?: string
  /** How many questions about it were answered "different" before, about items that are gone. */
  askedBefore?: number
  /** What the person corrected when adding it: the amount, or the day, so many days away from the notice's. */
  enteredCents?: number
  enteredDay?: number
  text?: NoticeText
  /** Arrived together with the notice before it, before the app had learned that one's wording. */
  together?: boolean
}

type Change = Omit<Partial<Item>, 'id' | 'kind' | 'at'>

const item =
  (
    kind: Item['kind'],
    fixed: Change = {},
  ) =>
  (
    id: string,
    at: Span = '0 min',
    change: Change = {},
  ): Item => ({ id, kind, at: minutes(at), ...fixed, ...change })

/** A card payment. */
export const payment = item('payment')
/** The bank offering to split a purchase. */
export const offer = item('offer')
/** A balance notice: the only one written with a minus on its amount. */
export const balance = item('balance')
/** A payment as another bank app words it. */
const otherApp = item('otherApp')
/** A card hold, charged later. */
export const hold = item('hold')
/** A bill announced for two days later. */
const bill = item('bill', { named: 2 })
/** An entry typed by hand. */
export const typed = item('typed')
const added = (notice: Item): Item => ({ ...notice, added: true })

export type Mark = 'wrong' | 'accidental'

export interface Row {
  name: string
  items: readonly Item[]
  today: string
  wanted: string
  mark?: Mark
  /** Why this outcome stays though it is not always right. */
  leftOut?: string
  /** A test elsewhere that checks the same case: its file and title. */
  testedIn?: ExistingTest
}
export type Rows = readonly [Row, ...Row[]]

type More = Pick<Row, 'mark' | 'leftOut' | 'testedIn'>
const row = (
  name: string,
  items: readonly Item[],
  today: string,
  wanted: string,
  more: Mark | More = {},
): Row => ({ name, items, today, wanted, ...(typeof more === 'string' ? { mark: more } : more) })

const JOINED_SILENTLY = 'Joined without a word: right for one payment told twice, a lost payment when they are two.'

/** A test that existed before this table, found by reading it. */
export interface ExistingTest {
  file: string
  title: string
}
const inFile =
  (file: string) =>
  (title: string): ExistingTest => ({ file, title })
const grouping = inFile('src/domain/capture/grouping.test.ts')
const pairs = inFile('src/domain/capture/pairs.test.ts')
const duplicate = inFile('src/domain/capture/duplicate.test.ts')
const announced = inFile('workers/capture/src/announcedBill.test.ts')
const billFlow = inFile('functions/api/recommendations/announcedBillFlow.integration.test.ts')

const EXISTING = {
  ONE_TEMPLATE: grouping('keeps apart two pushes of one template, however close'),
  JOINS_ALERT: grouping('joins a payment and the balance alert of the same amount seconds later'),
  JOIN_WINDOW: grouping('reaches exactly the window, and not a millisecond past it'),
  JOIN_SIGNS: grouping('keeps apart a push with a minus on its amount and one without, in either order'),
  PAIR_TWO_CHARGES: pairs('keeps two charges of one price apart, and two announcements'),
  PAIR_WEEK: pairs('takes a charge on the named day and up to a week after it, and none before or later'),
  PAIR_ORDER: pairs('needs the announcement to have arrived first'),
  PAIR_CENT: pairs('needs the same amount to the cent'),
  PAIR_DIRECTION: pairs('needs money moving the same way'),
  ONE_PAIR_ONLY: pairs('puts a payment in one pair only, with the charge closest to the named day'),
  CAN_MATCH: duplicate('needs a type, an amount above zero and euros (or no currency)'),
  TYPED_WINDOW: duplicate('takes a row 14 days before and not 15, and 3 days after and not 4'),
  TYPED_DAY: duplicate('finds a typed row of the same price, direction and day'),
  TYPED_CENT: duplicate('does not match a price that differs by a cent, or the same price the other way round'),
  TYPED_UNMATCHABLE: duplicate('matches nothing for a payment that cannot be matched'),
  TYPED_CLOSEST: duplicate('picks the closest by date, and the highest id on a tie'),
  ONE_ROW_ONE_PAYMENT: duplicate(
    'gives a row to the payment it is closest to, and the other payment of that price gets none',
  ),
  SAVED_WEEK: duplicate('pairs a report dated on the named day up to seven days later, and no earlier or later'),
  SAVED_CHARGE_WEEK: duplicate(
    'reaches seven days forward from an announcement for the row of its charge, and three for any other',
  ),
  SAVED_RULES: duplicate('is matched by that rule and the usual ones: amount, window and direction'),
  SAVED_ORDER: duplicate('never pairs an announcement that arrived after the report'),
  SAVED_CHARGE: announced('never offer the first charge’s row to a second charge of the same price'),
  SAVED_COFFEE: announced('never offer a coffee added from its card to the next coffee, at the same or another cafe'),
  SAVED_OTHER_WORDING: announced(
    'never offer a row added from a card payment to a charge of the same price under another wording',
  ),
  SAVED_TWO_BILLS: announced('never offer one announced bill’s row to a second announcement of the same price'),
  SAVED_BILL_EARLY: announced('never offer a saved bill to a payment of its price made before the day it named'),
  SAVED_BILL_LATE: announced(
    'never offer a saved bill whose charge was dismissed to a charge of its price eight days later',
  ),
  SAVED_BILL_OFFERED: billFlow('offers the added announcement’s expense to its charge: $name'),
  BILL_JOINED: billFlow('keeps a charge within two minutes of the announcement as one payment, which is then not tied'),
  BILL_MINUS: billFlow('keeps a charge with a minus a minute after the announcement apart, and does not tie the two'),
} as const

/** How the second notice is worded, next to the first. */
export type Wordings = 'the same wording' | 'another wording' | 'another wording, one with a minus' | 'another bank app'
export type Gap = '1 min' | '2 min' | '3 min' | '2 h' | '1 day' | '3 days' | '5 days' | '6 days' | '14 days' | '21 days'
export type BillOrder = 'a charge after the notice' | 'a charge before the notice' | 'two notices'
export type Waiting = 'a payment' | 'an announced bill'
/** Two bank notices of one price: how the second is worded, how long after the first it came, and what was done with each. */
export const TWO_NOTICES: Record<Wordings, Record<Gap, Rows>> = {
  'the same wording': {
    '1 min': [
      row('both waiting', [payment('A'), payment('B', '1 min')], 'nothing', 'nothing', {
        testedIn: EXISTING.ONE_TEMPLATE,
      }),
      row('the earlier already added', [added(payment('A')), payment('B', '1 min')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(payment('B', '1 min'))], 'nothing', 'nothing'),
    ],
    '2 min': [
      row('both waiting', [payment('A'), payment('B', '2 min')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), payment('B', '2 min')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(payment('B', '2 min'))], 'nothing', 'nothing'),
    ],
    '3 min': [
      row('both waiting', [payment('A'), payment('B', '3 min')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), payment('B', '3 min')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(payment('B', '3 min'))], 'nothing', 'nothing'),
    ],
    '2 h': [
      row('both waiting', [payment('A'), payment('B', '2 h')], 'nothing', 'nothing', {
        testedIn: EXISTING.PAIR_TWO_CHARGES,
      }),
      row('the earlier already added', [added(payment('A')), payment('B', '2 h')], 'nothing', 'nothing', {
        testedIn: EXISTING.SAVED_CHARGE,
      }),
      row('the later already added', [payment('A'), added(payment('B', '2 h'))], 'nothing', 'nothing'),
    ],
    '1 day': [
      row('both waiting', [payment('A'), payment('B', '1 day')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), payment('B', '1 day')], 'nothing', 'nothing', {
        testedIn: EXISTING.SAVED_COFFEE,
      }),
      row('the later already added', [payment('A'), added(payment('B', '1 day'))], 'nothing', 'nothing'),
    ],
    '3 days': [
      row('both waiting', [payment('A'), payment('B', '3 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), payment('B', '3 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(payment('B', '3 days'))], 'nothing', 'nothing'),
    ],
    '5 days': [
      row('both waiting', [payment('A'), payment('B', '5 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), payment('B', '5 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(payment('B', '5 days'))], 'nothing', 'nothing'),
    ],
    '6 days': [
      row('both waiting', [payment('A'), payment('B', '6 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), payment('B', '6 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(payment('B', '6 days'))], 'nothing', 'nothing'),
    ],
    '14 days': [
      row('both waiting', [payment('A'), payment('B', '14 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), payment('B', '14 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(payment('B', '14 days'))], 'nothing', 'nothing'),
    ],
    '21 days': [
      row('both waiting', [payment('A'), payment('B', '21 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), payment('B', '21 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(payment('B', '21 days'))], 'nothing', 'nothing'),
    ],
  },
  'another wording': {
    '1 min': [
      row('both waiting', [payment('A'), offer('B', '1 min')], 'join A+B', 'join A+B', {
        leftOut: JOINED_SILENTLY,
        testedIn: EXISTING.JOINS_ALERT,
      }),
      row('the earlier already added', [added(payment('A')), offer('B', '1 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(offer('B', '1 min'))], 'join A+B', 'join A+B', {
        leftOut: JOINED_SILENTLY,
      }),
    ],
    '2 min': [
      row('both waiting', [payment('A'), offer('B', '2 min')], 'join A+B', 'join A+B', {
        leftOut: JOINED_SILENTLY,
        testedIn: EXISTING.JOIN_WINDOW,
      }),
      row('the earlier already added', [added(payment('A')), offer('B', '2 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(offer('B', '2 min'))], 'join A+B', 'join A+B', {
        leftOut: JOINED_SILENTLY,
      }),
    ],
    '3 min': [
      row('both waiting', [payment('A'), offer('B', '3 min')], 'nothing', 'ask A+B', {
        mark: 'wrong',
        testedIn: EXISTING.JOIN_WINDOW,
      }),
      row('the earlier already added', [added(payment('A')), offer('B', '3 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(offer('B', '3 min'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '2 h': [
      row('both waiting', [payment('A'), offer('B', '2 h')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(payment('A')), offer('B', '2 h')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(offer('B', '2 h'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '1 day': [
      row('both waiting', [payment('A'), offer('B', '1 day')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(payment('A')), offer('B', '1 day')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(offer('B', '1 day'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '3 days': [
      row('both waiting', [payment('A'), offer('B', '3 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(payment('A')), offer('B', '3 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(offer('B', '3 days'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '5 days': [
      row('both waiting', [payment('A'), offer('B', '5 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(payment('A')), offer('B', '5 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(offer('B', '5 days'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '6 days': [
      row('both waiting', [payment('A'), offer('B', '6 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), offer('B', '6 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(offer('B', '6 days'))], 'nothing', 'nothing'),
    ],
    '14 days': [
      row('both waiting', [payment('A'), offer('B', '14 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), offer('B', '14 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(offer('B', '14 days'))], 'nothing', 'nothing'),
    ],
    '21 days': [
      row('both waiting', [payment('A'), offer('B', '21 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), offer('B', '21 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(offer('B', '21 days'))], 'nothing', 'nothing'),
    ],
  },
  'another wording, one with a minus': {
    '1 min': [
      row('both waiting', [hold('A'), balance('B', '1 min')], 'nothing', 'ask A+B', {
        mark: 'wrong',
        testedIn: EXISTING.JOIN_SIGNS,
      }),
      row('the earlier already added', [added(hold('A')), balance('B', '1 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [hold('A'), added(balance('B', '1 min'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '2 min': [
      row('both waiting', [hold('A'), balance('B', '2 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(hold('A')), balance('B', '2 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [hold('A'), added(balance('B', '2 min'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '3 min': [
      row('both waiting', [hold('A'), balance('B', '3 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(hold('A')), balance('B', '3 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [hold('A'), added(balance('B', '3 min'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '2 h': [
      row('both waiting', [hold('A'), balance('B', '2 h')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(hold('A')), balance('B', '2 h')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [hold('A'), added(balance('B', '2 h'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '1 day': [
      row('both waiting', [hold('A'), balance('B', '1 day')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(hold('A')), balance('B', '1 day')], 'nothing', 'ask A+B', {
        mark: 'wrong',
        testedIn: EXISTING.SAVED_OTHER_WORDING,
      }),
      row('the later already added', [hold('A'), added(balance('B', '1 day'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '3 days': [
      row('both waiting', [hold('A'), balance('B', '3 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(hold('A')), balance('B', '3 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [hold('A'), added(balance('B', '3 days'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '5 days': [
      row('both waiting', [hold('A'), balance('B', '5 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(hold('A')), balance('B', '5 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [hold('A'), added(balance('B', '5 days'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '6 days': [
      row('both waiting', [hold('A'), balance('B', '6 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(hold('A')), balance('B', '6 days')], 'nothing', 'nothing'),
      row('the later already added', [hold('A'), added(balance('B', '6 days'))], 'nothing', 'nothing'),
    ],
    '14 days': [
      row('both waiting', [hold('A'), balance('B', '14 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(hold('A')), balance('B', '14 days')], 'nothing', 'nothing'),
      row('the later already added', [hold('A'), added(balance('B', '14 days'))], 'nothing', 'nothing'),
    ],
    '21 days': [
      row('both waiting', [hold('A'), balance('B', '21 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(hold('A')), balance('B', '21 days')], 'nothing', 'nothing'),
      row('the later already added', [hold('A'), added(balance('B', '21 days'))], 'nothing', 'nothing'),
    ],
  },
  'another bank app': {
    '1 min': [
      row('both waiting', [payment('A'), otherApp('B', '1 min')], 'join A+B', 'join A+B', { leftOut: JOINED_SILENTLY }),
      row('the earlier already added', [added(payment('A')), otherApp('B', '1 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(otherApp('B', '1 min'))], 'join A+B', 'join A+B', {
        leftOut: JOINED_SILENTLY,
      }),
    ],
    '2 min': [
      row('both waiting', [payment('A'), otherApp('B', '2 min')], 'join A+B', 'join A+B', { leftOut: JOINED_SILENTLY }),
      row('the earlier already added', [added(payment('A')), otherApp('B', '2 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(otherApp('B', '2 min'))], 'join A+B', 'join A+B', {
        leftOut: JOINED_SILENTLY,
      }),
    ],
    '3 min': [
      row('both waiting', [payment('A'), otherApp('B', '3 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(payment('A')), otherApp('B', '3 min')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(otherApp('B', '3 min'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '2 h': [
      row('both waiting', [payment('A'), otherApp('B', '2 h')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(payment('A')), otherApp('B', '2 h')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(otherApp('B', '2 h'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '1 day': [
      row('both waiting', [payment('A'), otherApp('B', '1 day')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(payment('A')), otherApp('B', '1 day')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(otherApp('B', '1 day'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '3 days': [
      row('both waiting', [payment('A'), otherApp('B', '3 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(payment('A')), otherApp('B', '3 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(otherApp('B', '3 days'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '5 days': [
      row('both waiting', [payment('A'), otherApp('B', '5 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the earlier already added', [added(payment('A')), otherApp('B', '5 days')], 'nothing', 'ask A+B', 'wrong'),
      row('the later already added', [payment('A'), added(otherApp('B', '5 days'))], 'nothing', 'ask A+B', 'wrong'),
    ],
    '6 days': [
      row('both waiting', [payment('A'), otherApp('B', '6 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), otherApp('B', '6 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(otherApp('B', '6 days'))], 'nothing', 'nothing'),
    ],
    '14 days': [
      row('both waiting', [payment('A'), otherApp('B', '14 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), otherApp('B', '14 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(otherApp('B', '14 days'))], 'nothing', 'nothing'),
    ],
    '21 days': [
      row('both waiting', [payment('A'), otherApp('B', '21 days')], 'nothing', 'nothing'),
      row('the earlier already added', [added(payment('A')), otherApp('B', '21 days')], 'nothing', 'nothing'),
      row('the later already added', [payment('A'), added(otherApp('B', '21 days'))], 'nothing', 'nothing'),
    ],
  },
}

/** A bill the bank announces for two days later, and the charge it then reports. */
export const ANNOUNCED_BILLS: Record<BillOrder, Rows> = {
  'a charge after the notice': [
    row('a charge a day before the named day, both waiting', [bill('A'), balance('B', '1 day')], 'nothing', 'nothing', {
      testedIn: EXISTING.PAIR_WEEK,
    }),
    row('a charge on the named day, both waiting', [bill('A'), balance('B', '2 days')], 'ask A+B', 'ask A+B', {
      testedIn: EXISTING.PAIR_WEEK,
    }),
    row('a charge 1 day after it, both waiting', [bill('A'), balance('B', '3 days')], 'ask A+B', 'ask A+B'),
    row('a charge 7 days after it, both waiting', [bill('A'), balance('B', '9 days')], 'ask A+B', 'ask A+B', {
      testedIn: EXISTING.PAIR_WEEK,
    }),
    row('a charge 8 days after it, both waiting', [bill('A'), balance('B', '10 days')], 'nothing', 'nothing', {
      testedIn: EXISTING.PAIR_WEEK,
    }),
    row('a charge 21 days after it, both waiting', [bill('A'), balance('B', '23 days')], 'nothing', 'nothing'),
    row(
      'a charge a day before the named day, the notice already added',
      [added(bill('A')), balance('B', '1 day')],
      'nothing',
      'nothing',
      { testedIn: EXISTING.SAVED_BILL_EARLY },
    ),
    row(
      'a charge on the named day, the notice already added',
      [added(bill('A')), balance('B', '2 days')],
      'ask A+B',
      'ask A+B',
      { testedIn: EXISTING.SAVED_BILL_OFFERED },
    ),
    row(
      'a charge 1 day after it, the notice already added',
      [added(bill('A')), balance('B', '3 days')],
      'ask A+B',
      'ask A+B',
    ),
    row(
      'a charge 7 days after it, the notice already added',
      [added(bill('A')), balance('B', '9 days')],
      'ask A+B',
      'ask A+B',
      { testedIn: EXISTING.SAVED_WEEK },
    ),
    row(
      'a charge 8 days after it, the notice already added',
      [added(bill('A')), balance('B', '10 days')],
      'nothing',
      'nothing',
      { testedIn: EXISTING.SAVED_BILL_LATE },
    ),
    row(
      'a charge 21 days after it, the notice already added',
      [added(bill('A')), balance('B', '23 days')],
      'nothing',
      'nothing',
    ),
    row(
      'a charge a day before the named day, the charge already added',
      [bill('A'), added(balance('B', '1 day'))],
      'nothing',
      'nothing',
    ),
    row(
      'a charge on the named day, the charge already added',
      [bill('A'), added(balance('B', '2 days'))],
      'ask A+B',
      'ask A+B',
      { testedIn: EXISTING.SAVED_RULES },
    ),
    row(
      'a charge 1 day after it, the charge already added',
      [bill('A'), added(balance('B', '3 days'))],
      'ask A+B',
      'ask A+B',
    ),
    row(
      'a charge 7 days after it, the charge already added',
      [bill('A'), added(balance('B', '9 days'))],
      'ask A+B',
      'ask A+B',
      { testedIn: EXISTING.SAVED_CHARGE_WEEK },
    ),
    row(
      'a charge 8 days after it, the charge already added',
      [bill('A'), added(balance('B', '10 days'))],
      'nothing',
      'nothing',
      { testedIn: EXISTING.SAVED_CHARGE_WEEK },
    ),
    row(
      'a charge 21 days after it, the charge already added',
      [bill('A'), added(balance('B', '23 days'))],
      'nothing',
      'nothing',
    ),
  ],
  'a charge before the notice': [
    row('the notice 1 h after the charge, both waiting', [balance('B'), bill('A', '1 h')], 'nothing', 'nothing', {
      testedIn: EXISTING.PAIR_ORDER,
    }),
    row('the notice 1 day after the charge, both waiting', [balance('B'), bill('A', '1 day')], 'nothing', 'nothing'),
    row('the notice 3 days after the charge, both waiting', [balance('B'), bill('A', '3 days')], 'nothing', 'nothing'),
    row(
      'the notice 1 h after the charge, the charge already added',
      [added(balance('B')), bill('A', '1 h')],
      'nothing',
      'nothing',
      { testedIn: EXISTING.SAVED_ORDER },
    ),
    row(
      'the notice 1 day after the charge, the charge already added',
      [added(balance('B')), bill('A', '1 day')],
      'nothing',
      'nothing',
    ),
    row(
      'the notice 3 days after the charge, the charge already added',
      [added(balance('B')), bill('A', '3 days')],
      'nothing',
      'nothing',
    ),
  ],
  'two notices': [
    row('1 h apart, both waiting', [bill('A'), bill('B', '1 h')], 'nothing', 'nothing', {
      testedIn: EXISTING.PAIR_TWO_CHARGES,
    }),
    row('1 day apart, both waiting', [bill('A'), bill('B', '1 day')], 'nothing', 'nothing'),
    row('5 days apart, both waiting', [bill('A'), bill('B', '5 days')], 'nothing', 'nothing'),
    row('1 h apart, the first already added', [added(bill('A')), bill('B', '1 h')], 'nothing', 'nothing', {
      testedIn: EXISTING.SAVED_TWO_BILLS,
    }),
    row('1 day apart, the first already added', [added(bill('A')), bill('B', '1 day')], 'nothing', 'nothing'),
    row('5 days apart, the first already added', [added(bill('A')), bill('B', '5 days')], 'nothing', 'nothing'),
  ],
}

/** An entry typed by hand, and a waiting payment of its price. The bill is named for two days after its notice. */
export const TYPED_ENTRIES: Record<Waiting, Rows> = {
  'a payment': [
    row('dated 21 days before it', [payment('A'), typed('T', '-21 days')], 'nothing', 'nothing'),
    row('dated 15 days before it', [payment('A'), typed('T', '-15 days')], 'nothing', 'nothing', {
      testedIn: EXISTING.TYPED_WINDOW,
    }),
    row('dated 14 days before it', [payment('A'), typed('T', '-14 days')], 'ask A+T', 'nothing', {
      mark: 'wrong',
      testedIn: EXISTING.TYPED_WINDOW,
    }),
    row('dated 6 days before it', [payment('A'), typed('T', '-6 days')], 'ask A+T', 'nothing', 'wrong'),
    row('dated 5 days before it', [payment('A'), typed('T', '-5 days')], 'ask A+T', 'ask A+T'),
    row('dated 3 days before it', [payment('A'), typed('T', '-3 days')], 'ask A+T', 'ask A+T'),
    row('dated 1 day before it', [payment('A'), typed('T', '-1 day')], 'ask A+T', 'ask A+T'),
    row('dated the same day', [payment('A'), typed('T')], 'ask A+T', 'ask A+T', { testedIn: EXISTING.TYPED_DAY }),
    row('dated 1 day after it', [payment('A'), typed('T', '1 day')], 'ask A+T', 'ask A+T'),
    row('dated 3 days after it', [payment('A'), typed('T', '3 days')], 'ask A+T', 'ask A+T', {
      testedIn: EXISTING.TYPED_WINDOW,
    }),
    row('dated 4 days after it', [payment('A'), typed('T', '4 days')], 'nothing', 'ask A+T', {
      mark: 'wrong',
      testedIn: EXISTING.TYPED_WINDOW,
    }),
    row('dated 5 days after it', [payment('A'), typed('T', '5 days')], 'nothing', 'ask A+T', 'wrong'),
    row('dated 6 days after it', [payment('A'), typed('T', '6 days')], 'nothing', 'nothing'),
    row('dated 14 days after it', [payment('A'), typed('T', '14 days')], 'nothing', 'nothing'),
  ],
  'an announced bill': [
    row('dated 21 days before the day the notice names', [bill('A'), typed('T', '-19 days')], 'nothing', 'nothing'),
    row(
      'dated 13 days before the day the notice names',
      [bill('A'), typed('T', '-11 days')],
      'ask A+T',
      'nothing',
      'wrong',
    ),
    row(
      'dated 8 days before the day the notice names',
      [bill('A'), typed('T', '-6 days')],
      'ask A+T',
      'nothing',
      'wrong',
    ),
    row('dated 7 days before the day the notice names', [bill('A'), typed('T', '-5 days')], 'ask A+T', 'ask A+T'),
    row('dated 2 days before the day the notice names', [bill('A'), typed('T')], 'ask A+T', 'ask A+T'),
    row('dated on the day the notice names', [bill('A'), typed('T', '2 days')], 'ask A+T', 'ask A+T'),
    row('dated 3 days after the day the notice names', [bill('A'), typed('T', '5 days')], 'ask A+T', 'ask A+T'),
    row('dated 4 days after the day the notice names', [bill('A'), typed('T', '6 days')], 'nothing', 'ask A+T', {
      mark: 'wrong',
      testedIn: EXISTING.SAVED_CHARGE_WEEK,
    }),
    row(
      'dated 7 days after the day the notice names',
      [bill('A'), typed('T', '9 days')],
      'nothing',
      'ask A+T',
      'wrong',
    ),
    row('dated 8 days after the day the notice names', [bill('A'), typed('T', '10 days')], 'nothing', 'nothing'),
  ],
}

/** Pairs the new question is for. Every row of `RULED_OUT` changes one thing about one of these. */
export const SAME_PAYMENT: Rows = [
  row('hold and charge waiting', [hold('A'), balance('B', '1 day')], 'nothing', 'ask A+B', 'wrong'),
  row('bill notice and charge waiting', [bill('A'), balance('B', '2 days')], 'ask A+B', 'ask A+B'),
  row('hold waiting, charge already added', [hold('A'), added(balance('B', '1 day'))], 'nothing', 'ask A+B', 'wrong'),
  row('payment and typed entry', [typed('T'), payment('A', '1 h')], 'ask A+T', 'ask A+T'),
]

/** A charge dated days after it arrived. Only one stored in UTC can be: with a phone clock it would be an announcement. */
const EARLY = (named: number): Change => ({ named, utc: true })

export const RULED_OUT: Record<NotSame, Rows> = {
  'other-amount': [
    row(
      'hold and charge waiting: 1 cent more',
      [hold('A'), balance('B', '1 day', { cents: 1251 })],
      'nothing',
      'nothing',
    ),
    row(
      'hold and charge waiting: 1 cent less',
      [hold('A'), balance('B', '1 day', { cents: 1249 })],
      'nothing',
      'nothing',
    ),
    row(
      'bill notice and charge waiting: 1 cent more',
      [bill('A'), balance('B', '2 days', { cents: 1251 })],
      'nothing',
      'nothing',
      { testedIn: EXISTING.PAIR_CENT },
    ),
    row(
      'bill notice and charge waiting: 1 cent less',
      [bill('A'), balance('B', '2 days', { cents: 1249 })],
      'nothing',
      'nothing',
    ),
    row(
      'hold waiting, charge already added: 1 cent more',
      [hold('A'), added(balance('B', '1 day', { cents: 1251 }))],
      'nothing',
      'nothing',
    ),
    row(
      'hold waiting, charge already added: 1 cent less',
      [hold('A'), added(balance('B', '1 day', { cents: 1249 }))],
      'nothing',
      'nothing',
    ),
    row(
      'payment and typed entry: 1 cent more',
      [typed('T'), payment('A', '1 h', { cents: 1251 })],
      'nothing',
      'nothing',
    ),
    row(
      'payment and typed entry: 1 cent less',
      [typed('T'), payment('A', '1 h', { cents: 1249 })],
      'nothing',
      'nothing',
      { testedIn: EXISTING.TYPED_CENT },
    ),
  ],
  // The Worker stores no notice without an amount above zero. The rules do not count on that.
  'no-amount': [
    row(
      'hold and charge waiting: no amount',
      [hold('A'), balance('B', '1 day', { cents: null })],
      'nothing',
      'nothing',
    ),
    row('hold and charge waiting: amount zero', [hold('A'), balance('B', '1 day', { cents: 0 })], 'nothing', 'nothing'),
    row(
      'bill notice and charge waiting: no amount',
      [bill('A'), balance('B', '2 days', { cents: null })],
      'nothing',
      'nothing',
    ),
    row(
      'bill notice and charge waiting: amount zero',
      [bill('A'), balance('B', '2 days', { cents: 0 })],
      'nothing',
      'nothing',
    ),
    row(
      'payment and typed entry: no amount',
      [typed('T'), payment('A', '1 h', { cents: null })],
      'nothing',
      'nothing',
      { testedIn: EXISTING.TYPED_UNMATCHABLE },
    ),
    row('payment and typed entry: amount zero', [typed('T'), payment('A', '1 h', { cents: 0 })], 'nothing', 'nothing', {
      testedIn: EXISTING.CAN_MATCH,
    }),
    row(
      'a payment and an offer a minute later, neither with an amount',
      [payment('A', '0 min', { cents: null }), offer('B', '1 min', { cents: null })],
      'nothing',
      'nothing',
    ),
    row(
      'a payment without an amount and an offer of zero a minute later',
      [payment('A', '0 min', { cents: null }), offer('B', '1 min', { cents: 0 })],
      'nothing',
      'nothing',
    ),
    row(
      'a payment and an offer a minute later, both of zero',
      [payment('A', '0 min', { cents: 0 }), offer('B', '1 min', { cents: 0 })],
      'join A+B',
      'join A+B',
    ),
    row(
      'a bill notice and its charge, both of zero',
      [bill('A', '0 min', { cents: 0 }), balance('B', '2 days', { cents: 0 })],
      'nothing',
      'nothing',
    ),
    row(
      'a payment and a typed entry, both of zero',
      [payment('A', '0 min', { cents: 0 }), typed('T', '5 min', { cents: 0 })],
      'nothing',
      'nothing',
    ),
  ],
  'other-direction': [
    row(
      'hold and charge waiting: money the other way',
      [hold('A'), balance('B', '1 day', { type: 'income' })],
      'nothing',
      'nothing',
    ),
    row(
      'bill notice and charge waiting: money the other way',
      [bill('A'), balance('B', '2 days', { type: 'income' })],
      'nothing',
      'nothing',
      { testedIn: EXISTING.PAIR_DIRECTION },
    ),
    row(
      'hold waiting, charge already added: money the other way',
      [hold('A'), added(balance('B', '1 day', { type: 'income' }))],
      'nothing',
      'nothing',
    ),
    row(
      'payment and typed entry: money the other way',
      [typed('T'), payment('A', '1 h', { type: 'income' })],
      'nothing',
      'nothing',
      { testedIn: EXISTING.TYPED_CENT },
    ),
  ],
  'no-direction': [
    row(
      'hold and charge waiting: no type known',
      [hold('A'), balance('B', '1 day', { type: null })],
      'nothing',
      'nothing',
    ),
    row(
      'bill notice and charge waiting: no type known',
      [bill('A'), balance('B', '2 days', { type: null })],
      'nothing',
      'nothing',
    ),
    row(
      'payment and typed entry: no type known',
      [typed('T'), payment('A', '1 h', { type: null })],
      'nothing',
      'nothing',
      { testedIn: EXISTING.TYPED_UNMATCHABLE },
    ),
  ],
  'other-currency': [
    row(
      'hold and charge waiting: in dollars',
      [hold('A'), balance('B', '1 day', { currency: 'USD' })],
      'nothing',
      'nothing',
    ),
    row(
      'bill notice and charge waiting: in dollars',
      [bill('A'), balance('B', '2 days', { currency: 'USD' })],
      'nothing',
      'nothing',
    ),
    row(
      'payment and typed entry: in dollars',
      [typed('T'), payment('A', '1 h', { currency: 'USD' })],
      'nothing',
      'nothing',
      { testedIn: EXISTING.TYPED_UNMATCHABLE },
    ),
    row(
      'a payment in euros and an offer in dollars a minute later',
      [payment('A'), offer('B', '1 min', { currency: 'USD' })],
      'nothing',
      'nothing',
    ),
    row(
      'a payment and an offer a minute later, both in dollars',
      [payment('A', '0 min', { currency: 'USD' }), offer('B', '1 min', { currency: 'USD' })],
      'join A+B',
      'join A+B',
      { leftOut: JOINED_SILENTLY },
    ),
  ],
  'worded-alike': [
    row('two holds', [hold('A'), hold('B', '1 day')], 'nothing', 'nothing'),
    row('a hold, and the next one already added', [hold('A'), added(hold('B', '1 day'))], 'nothing', 'nothing'),
  ],
  'too-far': [
    row('a hold and a charge 6 days later', [hold('A'), balance('B', '6 days')], 'nothing', 'nothing'),
    row('a bill notice and a charge 8 days after its day', [bill('A'), balance('B', '10 days')], 'nothing', 'nothing'),
    row(
      'a payment and an entry typed for 6 days before it',
      [payment('A'), typed('T', '-6 days')],
      'ask A+T',
      'nothing',
      'wrong',
    ),
  ],
  'bill-after-charge': [
    row('a charge, and a bill announced the next day', [balance('B'), bill('A', '1 day')], 'nothing', 'nothing'),
    row(
      'a charge dated on the named day, before the notice arrived',
      [balance('B', '0 min', EARLY(2)), bill('A', '1 h')],
      'nothing',
      'nothing',
    ),
    row(
      'a charge dated 7 days after the named day, before the notice arrived',
      [balance('B', '0 min', EARLY(9)), bill('A', '1 h')],
      'nothing',
      'nothing',
    ),
    row(
      'a charge dated on the named day, at the same moment as the notice',
      [balance('B', '0 min', EARLY(2)), bill('A')],
      'nothing',
      'nothing',
    ),
    row(
      'a charge dated on the named day, already added before the notice arrived',
      [added(balance('B', '0 min', EARLY(2))), bill('A', '1 h')],
      'nothing',
      'nothing',
      { testedIn: EXISTING.SAVED_ORDER },
    ),
  ],
  'both-in-the-app': [
    row('a hold and its charge, both added', [added(hold('A')), added(balance('B', '1 day'))], 'nothing', 'nothing'),
    row('two entries typed by hand', [typed('T1'), typed('T2')], 'nothing', 'nothing', {
      leftOut:
        'Entries already in the app are never compared with each other, and the past is not searched for double ones.',
    }),
  ],
  'said-different': [
    row('a hold and its charge', [hold('A'), balance('B', '1 day', { differentFrom: 'A' })], 'nothing', 'nothing'),
    row(
      'a bill notice and its charge',
      [bill('A'), balance('B', '2 days', { differentFrom: 'A' })],
      'ask A+B',
      'nothing',
      'wrong',
    ),
    row(
      'a payment and a typed entry',
      [payment('A', '0 min', { differentFrom: 'T' }), typed('T', '5 min')],
      'ask A+T',
      'nothing',
      'wrong',
    ),
  ],
  'two-bills': [
    row('two bills announced in other words', [bill('A'), otherApp('B', '1 h', { named: 2 })], 'nothing', 'nothing'),
    row(
      'two bills announced in other words, the first already added',
      [added(bill('A')), otherApp('B', '1 h', { named: 2 })],
      'nothing',
      'nothing',
    ),
  ],
  'asked-twice': [
    row(
      'a payment asked about twice',
      [payment('A', '0 min', { askedBefore: 2 }), typed('T', '5 min')],
      'ask A+T',
      'nothing',
      'wrong',
    ),
    row(
      'an entry asked about twice',
      [payment('A'), typed('T', '5 min', { askedBefore: 2 })],
      'ask A+T',
      'nothing',
      'wrong',
    ),
    row('a charge asked about twice', [hold('A'), balance('B', '1 day', { askedBefore: 2 })], 'nothing', 'nothing'),
  ],
}

export type Spacing = 'an hour apart' | 'a day apart'
export type GroupWording = 'one wording' | 'all worded differently' | 'two wordings in turn'
type Saved = 'nothing saved' | `${1 | 2 | 3} ${'typed by hand' | 'added from notices'}`
export interface Group extends Omit<Row, 'name' | 'items'> {
  waiting: number
  saved: Saved
}
const group = (
  waiting: number,
  saved: Saved,
  today: string,
  wanted: string,
  more: Mark | More = {},
): Group => ({ waiting, saved, today, wanted, ...(typeof more === 'string' ? { mark: more } : more) })

const IN_TURN: Record<GroupWording, ReadonlyArray<typeof payment>> = {
  'one wording': [payment],
  'all worded differently': [payment, hold, balance, offer],
  'two wordings in turn': [payment, hold],
}

/** The items of a group: A, B, C and D waiting, T1 to T3 typed by hand, S1 to S3 added from notices worded as A is. */
export function itemsOf(
  { waiting, saved }: Group,
  wording: GroupWording,
  spacing: Spacing,
): Item[] {
  const step = spacing === 'a day apart' ? 1440 : 60
  const each = (
    n: number,
    make: (i: number) => Item,
    offset: number,
  ) => Array.from({ length: n }, (_, i) => ({ ...make(i), at: i * step + offset }))
  const kinds = IN_TURN[wording]
  const notices = each(waiting, (i) => kinds[i % kinds.length]!('ABCD'[i]!), 10)
  const count = saved === 'nothing saved' ? 0 : Number(saved[0])
  return saved.endsWith('typed by hand')
    ? [...notices, ...each(count, (i) => typed(`T${i + 1}`), 20)]
    : [...notices, ...each(count, (i) => added(payment(`S${i + 1}`)), 40)]
}

/** One to four payments of one price waiting, against none to three entries of it. */
export const GROUPS: Record<Spacing, Record<GroupWording, readonly Group[]>> = {
  'an hour apart': {
    'one wording': [
      group(1, '1 typed by hand', 'ask A+T1', 'ask A+T1'),
      group(1, '2 typed by hand', 'ask A+T2', 'ask A+T2', { testedIn: EXISTING.TYPED_CLOSEST }),
      group(1, '3 typed by hand', 'ask A+T3', 'ask A+T3'),
      group(1, '1 added from notices', 'nothing', 'nothing'),
      group(1, '2 added from notices', 'nothing', 'nothing'),
      group(1, '3 added from notices', 'nothing', 'nothing'),
      group(2, 'nothing saved', 'nothing', 'nothing'),
      group(2, '1 typed by hand', 'ask B+T1', 'ask B+T1'),
      group(2, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(2, '3 typed by hand', 'ask A+T2, ask B+T3', 'ask A+T2, ask B+T3'),
      group(2, '1 added from notices', 'nothing', 'nothing'),
      group(2, '2 added from notices', 'nothing', 'nothing'),
      group(2, '3 added from notices', 'nothing', 'nothing'),
      group(3, 'nothing saved', 'nothing', 'nothing'),
      group(3, '1 typed by hand', 'ask C+T1', 'ask C+T1'),
      group(3, '2 typed by hand', 'ask B+T1, ask C+T2', 'ask B+T1, ask C+T2'),
      group(3, '3 typed by hand', 'ask A+T1, ask B+T2, ask C+T3', 'ask A+T1, ask B+T2, ask C+T3'),
      group(3, '1 added from notices', 'nothing', 'nothing'),
      group(3, '2 added from notices', 'nothing', 'nothing'),
      group(3, '3 added from notices', 'nothing', 'nothing'),
      group(4, 'nothing saved', 'nothing', 'nothing'),
      group(4, '1 typed by hand', 'ask D+T1', 'ask D+T1'),
      group(4, '2 typed by hand', 'ask C+T1, ask D+T2', 'ask C+T1, ask D+T2'),
      group(4, '3 typed by hand', 'ask B+T1, ask C+T2, ask D+T3', 'ask B+T1, ask C+T2, ask D+T3'),
      group(4, '1 added from notices', 'nothing', 'nothing'),
      group(4, '2 added from notices', 'nothing', 'nothing'),
      group(4, '3 added from notices', 'nothing', 'nothing'),
    ],
    'all worded differently': [
      group(2, 'nothing saved', 'nothing', 'ask A+B', 'wrong'),
      group(2, '1 typed by hand', 'ask B+T1', 'ask B+T1'),
      group(2, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(2, '3 typed by hand', 'ask A+T2, ask B+T3', 'ask A+T2, ask B+T3'),
      group(2, '1 added from notices', 'nothing', 'ask B+S1', 'wrong'),
      group(2, '2 added from notices', 'nothing', 'ask B+S2', 'wrong'),
      group(2, '3 added from notices', 'nothing', 'ask B+S3', 'wrong'),
      group(3, 'nothing saved', 'nothing', 'ask B+C', 'wrong'),
      group(3, '1 typed by hand', 'ask C+T1', 'ask A+B, ask C+T1', 'wrong'),
      group(3, '2 typed by hand', 'ask B+T1, ask C+T2', 'ask B+T1, ask C+T2'),
      group(3, '3 typed by hand', 'ask A+T1, ask B+T2, ask C+T3', 'ask A+T1, ask B+T2, ask C+T3'),
      group(3, '1 added from notices', 'nothing', 'ask A+B, ask C+S1', 'wrong'),
      group(3, '2 added from notices', 'nothing', 'ask B+S1, ask C+S2', 'wrong'),
      group(3, '3 added from notices', 'nothing', 'ask B+S2, ask C+S3', 'wrong'),
      group(4, 'nothing saved', 'nothing', 'ask A+B, ask C+D', 'wrong'),
      group(4, '1 typed by hand', 'ask D+T1', 'ask B+C, ask D+T1', 'wrong'),
      group(4, '2 typed by hand', 'ask C+T1, ask D+T2', 'ask A+B, ask C+T1, ask D+T2', 'wrong'),
      group(4, '3 typed by hand', 'ask B+T1, ask C+T2, ask D+T3', 'ask B+T1, ask C+T2, ask D+T3'),
      group(4, '1 added from notices', 'nothing', 'ask B+C, ask D+S1', 'wrong'),
      group(4, '2 added from notices', 'nothing', 'ask A+B, ask C+S1, ask D+S2', 'wrong'),
      group(4, '3 added from notices', 'nothing', 'ask B+S1, ask C+S2, ask D+S3', 'wrong'),
    ],
    'two wordings in turn': [
      group(3, 'nothing saved', 'nothing', 'ask B+C', 'wrong'),
      group(3, '1 typed by hand', 'ask C+T1', 'ask A+B, ask C+T1', 'wrong'),
      group(3, '2 typed by hand', 'ask B+T1, ask C+T2', 'ask B+T1, ask C+T2'),
      group(3, '3 typed by hand', 'ask A+T1, ask B+T2, ask C+T3', 'ask A+T1, ask B+T2, ask C+T3'),
      group(3, '1 added from notices', 'nothing', 'ask B+S1', 'wrong'),
      group(3, '2 added from notices', 'nothing', 'ask B+S2', 'wrong'),
      group(3, '3 added from notices', 'nothing', 'ask B+S3', 'wrong'),
      group(4, 'nothing saved', 'nothing', 'ask A+B, ask C+D', 'wrong'),
      group(4, '1 typed by hand', 'ask D+T1', 'ask B+C, ask D+T1', 'wrong'),
      group(4, '2 typed by hand', 'ask C+T1, ask D+T2', 'ask A+B, ask C+T1, ask D+T2', 'wrong'),
      group(4, '3 typed by hand', 'ask B+T1, ask C+T2, ask D+T3', 'ask B+T1, ask C+T2, ask D+T3'),
      group(4, '1 added from notices', 'nothing', 'ask B+C, ask D+S1', 'wrong'),
      group(4, '2 added from notices', 'nothing', 'ask B+S1, ask D+S2', 'wrong'),
      group(4, '3 added from notices', 'nothing', 'ask B+S2, ask D+S3', 'wrong'),
    ],
  },
  'a day apart': {
    'one wording': [
      group(1, '1 typed by hand', 'ask A+T1', 'ask A+T1'),
      group(1, '2 typed by hand', 'ask A+T1', 'ask A+T1'),
      group(1, '3 typed by hand', 'ask A+T1', 'ask A+T1'),
      group(1, '1 added from notices', 'nothing', 'nothing'),
      group(1, '2 added from notices', 'nothing', 'nothing'),
      group(1, '3 added from notices', 'nothing', 'nothing'),
      group(2, 'nothing saved', 'nothing', 'nothing'),
      group(2, '1 typed by hand', 'ask A+T1', 'ask A+T1', { testedIn: EXISTING.ONE_ROW_ONE_PAYMENT }),
      group(2, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(2, '3 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(2, '1 added from notices', 'nothing', 'nothing'),
      group(2, '2 added from notices', 'nothing', 'nothing'),
      group(2, '3 added from notices', 'nothing', 'nothing'),
      group(3, 'nothing saved', 'nothing', 'nothing'),
      group(3, '1 typed by hand', 'ask A+T1', 'ask A+T1'),
      group(3, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(3, '3 typed by hand', 'ask A+T1, ask B+T2, ask C+T3', 'ask A+T1, ask B+T2, ask C+T3'),
      group(3, '1 added from notices', 'nothing', 'nothing'),
      group(3, '2 added from notices', 'nothing', 'nothing'),
      group(3, '3 added from notices', 'nothing', 'nothing'),
      group(4, 'nothing saved', 'nothing', 'nothing'),
      group(4, '1 typed by hand', 'ask A+T1', 'ask A+T1'),
      group(4, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(4, '3 typed by hand', 'ask A+T1, ask B+T2, ask C+T3', 'ask A+T1, ask B+T2, ask C+T3'),
      group(4, '1 added from notices', 'nothing', 'nothing'),
      group(4, '2 added from notices', 'nothing', 'nothing'),
      group(4, '3 added from notices', 'nothing', 'nothing'),
    ],
    'all worded differently': [
      group(2, 'nothing saved', 'nothing', 'ask A+B', 'wrong'),
      group(2, '1 typed by hand', 'ask A+T1', 'ask A+T1'),
      group(2, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(2, '3 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(2, '1 added from notices', 'nothing', 'ask B+S1', 'wrong'),
      group(2, '2 added from notices', 'nothing', 'ask B+S2', 'wrong'),
      group(2, '3 added from notices', 'nothing', 'ask B+S2', 'wrong'),
      group(3, 'nothing saved', 'nothing', 'ask B+C', 'wrong'),
      group(3, '1 typed by hand', 'ask A+T1', 'ask A+T1, ask B+C', 'wrong'),
      group(3, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(3, '3 typed by hand', 'ask A+T1, ask B+T2, ask C+T3', 'ask A+T1, ask B+T2, ask C+T3'),
      group(3, '1 added from notices', 'nothing', 'ask A+C, ask B+S1', 'wrong'),
      group(3, '2 added from notices', 'nothing', 'ask B+S2, ask C+S1', 'wrong'),
      group(3, '3 added from notices', 'nothing', 'ask B+S2, ask C+S3', 'wrong'),
      group(4, 'nothing saved', 'nothing', 'ask A+B, ask C+D', 'wrong'),
      group(4, '1 typed by hand', 'ask A+T1', 'ask A+T1, ask C+D', 'wrong'),
      group(4, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2, ask C+D', 'wrong'),
      group(4, '3 typed by hand', 'ask A+T1, ask B+T2, ask C+T3', 'ask A+T1, ask B+T2, ask C+T3'),
      group(4, '1 added from notices', 'nothing', 'ask B+S1, ask C+D', 'wrong'),
      group(4, '2 added from notices', 'nothing', 'ask B+S2, ask C+D', 'wrong'),
      group(4, '3 added from notices', 'nothing', 'ask B+S2, ask C+S3, ask D+S1', 'wrong'),
    ],
    'two wordings in turn': [
      group(3, 'nothing saved', 'nothing', 'ask B+C', 'wrong'),
      group(3, '1 typed by hand', 'ask A+T1', 'ask A+T1, ask B+C', 'wrong'),
      group(3, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2'),
      group(3, '3 typed by hand', 'ask A+T1, ask B+T2, ask C+T3', 'ask A+T1, ask B+T2, ask C+T3'),
      group(3, '1 added from notices', 'nothing', 'ask B+S1', 'wrong'),
      group(3, '2 added from notices', 'nothing', 'ask B+S2', 'wrong'),
      group(3, '3 added from notices', 'nothing', 'ask B+S2', 'wrong'),
      group(4, 'nothing saved', 'nothing', 'ask A+B, ask C+D', 'wrong'),
      group(4, '1 typed by hand', 'ask A+T1', 'ask A+T1, ask C+D', 'wrong'),
      group(4, '2 typed by hand', 'ask A+T1, ask B+T2', 'ask A+T1, ask B+T2, ask C+D', 'wrong'),
      group(4, '3 typed by hand', 'ask A+T1, ask B+T2, ask C+T3', 'ask A+T1, ask B+T2, ask C+T3'),
      group(4, '1 added from notices', 'nothing', 'ask B+S1, ask C+D', 'wrong'),
      group(4, '2 added from notices', 'nothing', 'ask B+S2, ask C+D', 'wrong'),
      group(4, '3 added from notices', 'nothing', 'ask B+S2, ask D+S3', 'wrong'),
    ],
  },
}

/** Mixes the other tables do not reach. */
export const MIXES: Rows = [
  row(
    'a bill notice, its charge and a typed entry on the notice day',
    [bill('A'), balance('B', '2 days'), typed('T')],
    'ask A+B, ask B+T',
    'ask A+B',
    'accidental',
  ),
  row(
    'two bill notices and one charge',
    [bill('A'), bill('B', '30 min'), balance('C', '2 days')],
    'ask A+C or ask B+C',
    'ask B+C',
    'accidental',
  ),
  row(
    'one bill notice and two charges of one price',
    [bill('A'), balance('B', '2 days'), balance('C', '3 days')],
    'ask A+B',
    'ask A+B',
    { testedIn: EXISTING.ONE_PAIR_ONLY },
  ),
  row(
    'two holds and their two charges (two gym visits)',
    [hold('A'), hold('B', '30 min'), balance('C', '1 day'), balance('E', '1 day 30 min')],
    'nothing',
    'ask A+C, ask B+E',
    'wrong',
  ),
  row(
    'two holds and one charge so far',
    [hold('A'), hold('B', '30 min'), balance('C', '1 day')],
    'nothing',
    'ask B+C',
    'wrong',
  ),
  row(
    'a hold, its charge and an instalment offer',
    [hold('A'), balance('B', '1 day'), offer('C', '1 day 1 h 30 min')],
    'nothing',
    'ask B+C',
    'wrong',
  ),
  row(
    'a hold, its charge and an unrelated payment of one price in another app',
    [hold('A'), balance('B', '1 day'), otherApp('C', '1 day 10 h')],
    'nothing',
    'ask B+C',
    'wrong',
  ),
  row(
    'two shops, two apps, one price, a minute apart',
    [payment('A'), otherApp('B', '1 min')],
    'join A+B',
    'join A+B',
    { leftOut: JOINED_SILENTLY },
  ),
  row(
    'a payment and its refund the next day',
    [payment('A'), offer('B', '1 day', { type: 'income' })],
    'nothing',
    'nothing',
    { leftOut: 'A refund is linked to its payment by the refund link, not by this question.' },
  ),
  row(
    'a payment, its refund and the same payment again',
    [payment('A'), offer('B', '40 min', { type: 'income' }), payment('C', '44 min')],
    'nothing',
    'nothing',
  ),
  row(
    'two payments and one refund, one payment already added',
    [added(payment('A')), offer('B', '1 day', { type: 'income' }), payment('C', '1 day 5 min')],
    'nothing',
    'nothing',
  ),
  row(
    'a payment joined by a second notice, and a typed entry',
    [payment('A'), offer('B', '1 min'), typed('T', '5 min')],
    'join A+B, ask A+T',
    'join A+B, ask A+T',
  ),
  row(
    'the first notice added within a minute, then its balance notice arrives',
    [added(payment('A')), balance('B', '1 min')],
    'nothing',
    'ask A+B',
    'wrong',
  ),
  row(
    'last month’s bill added, this month’s waiting',
    [added(balance('A')), balance('B', '30 days')],
    'nothing',
    'nothing',
  ),
  row(
    'a bill typed in on the day of its notice, five days before its day',
    [bill('A', '0 min', { named: 5 }), typed('T')],
    'ask A+T',
    'ask A+T',
  ),
  row(
    'a bill notice and a charge of one sign a minute later',
    [bill('A'), payment('B', '1 min')],
    'join A+B',
    'join A+B',
    { leftOut: JOINED_SILENTLY, testedIn: EXISTING.BILL_JOINED },
  ),
  row(
    'a bill notice and a charge with a minus a minute later',
    [bill('A'), balance('B', '1 min')],
    'nothing',
    'nothing',
    { testedIn: EXISTING.BILL_MINUS },
  ),
  row(
    'two payments worded alike that reached the server at the same instant, and one entry',
    [payment('A'), payment('B'), typed('T', '5 min')],
    'ask A+T or ask B+T',
    'ask A+T or ask B+T',
  ),
  row(
    'money received, and an investment taken back out, stored below zero',
    [payment('A', '0 min', { type: 'income' }), typed('T', '5 min', { type: 'investment', cents: -1250 })],
    'ask A+T',
    'ask A+T',
  ),
  row(
    'money paid, and an investment taken back out, stored below zero',
    [payment('A'), typed('T', '5 min', { type: 'investment', cents: -1250 })],
    'nothing',
    'nothing',
  ),
]

const COFFEES = 'The bank sends each wording once per payment, so two alike are two payments.'
const OTHER_PRICE = 'Only equal amounts are compared. The person says it by hand, or does not add one.'

/** Pairs that may be one payment, or may not, and are left as they are on purpose. */
export const LEFT_OUT: Rows = [
  row(
    'a fuel hold, charged for less',
    [hold('A', '0 min', { cents: 9000 }), balance('B', '1 day', { cents: 5730 })],
    'nothing',
    'nothing',
    { leftOut: OTHER_PRICE },
  ),
  row(
    'a payment, entered with its tip',
    [payment('A', '0 min', { cents: 2400 }), typed('T', '5 min', { cents: 2700 })],
    'nothing',
    'nothing',
    { leftOut: OTHER_PRICE },
  ),
  row('two identical notices of one payment', [payment('A'), payment('B', '1 min')], 'nothing', 'nothing', {
    leftOut: COFFEES,
  }),
  row(
    'one entry covering two payments',
    [
      payment('A', '0 min', { cents: 1000 }),
      payment('B', '10 min', { cents: 1500 }),
      typed('T', '20 min', { cents: 2500 }),
    ],
    'nothing',
    'nothing',
    { leftOut: OTHER_PRICE },
  ),
  row(
    'a payment and its refund within minutes',
    [payment('A'), otherApp('B', '9 min', { type: 'refund' })],
    'nothing',
    'nothing',
    { leftOut: 'A refund is linked to its payment by the refund link, not by this question.' },
  ),
  row(
    'a hold and its charge, both in dollars',
    [hold('A', '0 min', { currency: 'USD' }), balance('B', '1 day', { currency: 'USD' })],
    'nothing',
    'nothing',
    { leftOut: 'Only euros are compared: the app keeps entries in euros.' },
  ),
  row(
    'a payment and an entry on another account',
    [payment('A'), typed('T', '5 min', { account: 2 })],
    'ask A+T',
    'ask A+T',
    { leftOut: 'The account rules nothing out, since an entry typed by hand is often on the wrong one.' },
  ),
  row(
    'a wallet app that repeats a purchase an hour later',
    [payment('A'), otherApp('B', '1 h')],
    'nothing',
    'ask A+B',
    {
      mark: 'wrong',
      leftOut: 'A second source that repeats every purchase would ask on every one. It needs joining, not asking.',
    },
  ),
]

const READ_AS_SPENT =
  'A received-money notice without a sign counts as spent until one is added. Treating it as unknown would also stop the question about a card hold.'

/** An entry edited or deleted, money received that reads as spent, and an offer that reads as a payment. */
export const ODD_READINGS: Rows = [
  row(
    'a payment asked about once, and another entry that fits',
    [payment('A', '0 min', { askedBefore: 1 }), typed('T', '5 min')],
    'ask A+T',
    'ask A+T',
  ),
  row(
    'told apart from an entry that was then deleted',
    [payment('A', '0 min', { differentFrom: 'gone' })],
    'nothing',
    'nothing',
  ),
  row(
    'told apart from an entry that was then deleted and typed again',
    [payment('A', '0 min', { differentFrom: 'gone' }), typed('T', '10 min')],
    'ask A+T',
    'ask A+T',
  ),
  row(
    'an entry whose notice came 7 days later than the day the person gave it',
    [balance('A'), added(offer('B', '7 days', { enteredDay: -7 }))],
    'nothing',
    'nothing',
  ),
  row(
    'an entry the person gave a day 20 days before its notice',
    [hold('A'), added(balance('B', '1 day', { enteredDay: -20 }))],
    'nothing',
    'ask A+B',
    'wrong',
  ),
  row(
    'an entry whose amount the person corrected',
    [hold('A'), added(balance('B', '1 day', { enteredCents: 1300 }))],
    'nothing',
    'nothing',
  ),
  row(
    'an entry whose amount the person corrected to the one waiting',
    [hold('A'), added(balance('B', '1 day', { cents: 1300, enteredCents: 1250 }))],
    'nothing',
    'ask A+B',
    'wrong',
  ),
  row(
    'money received but read as spent, and an expense',
    [balance('A'), otherApp('B', '1 day')],
    'nothing',
    'ask A+B',
    {
      mark: 'wrong',
      leftOut: READ_AS_SPENT,
    },
  ),
  row(
    'money received, its wording learned, and an expense',
    [balance('A'), otherApp('B', '1 day', { type: 'income' })],
    'nothing',
    'nothing',
  ),
  row(
    'money received but read as spent, and its own signed notice',
    [otherApp('A'), offer('B', '1 h', { type: 'income' })],
    'nothing',
    'nothing',
    { leftOut: READ_AS_SPENT },
  ),
  row(
    'money received, its wording learned, and its own signed notice',
    [otherApp('A', '0 min', { type: 'income' }), offer('B', '1 h', { type: 'income' })],
    'nothing',
    'ask A+B',
    'wrong',
  ),
  row(
    'money received but read as spent, and a typed income',
    [otherApp('A'), typed('T', '5 min', { type: 'income' })],
    'nothing',
    'nothing',
    { leftOut: READ_AS_SPENT },
  ),
  row(
    'a payment of 1,00 and an offer of 1,00 read as one, 5 days apart',
    [balance('A', '0 min', { cents: 100 }), offer('B', '5 days', { cents: 100 })],
    'nothing',
    'ask A+B',
    { mark: 'wrong', leftOut: 'Nothing tells an offer with a price in it from a payment.' },
  ),
  row(
    'a payment of 1,00 and an offer of 1,00 read as one, 6 days apart',
    [balance('A', '0 min', { cents: 100 }), offer('B', '6 days', { cents: 100 })],
    'nothing',
    'nothing',
  ),
]

/** Which of two items "Yes, same" keeps, and the line that will say so under the question. */
export interface StaysRow {
  stays: string
  why: Staying['why']
  items: readonly [Item, Item]
  line: string
}
const keeps = (
  items: readonly [Item, Item],
  stays: string,
  why: Staying['why'],
  line: string,
): StaysRow => ({ items, stays, why, line })

/** The first item is told on 10 June at 14:00. */
export const WHICH_STAYS: Record<string, StaysRow> = {
  'a hold and a charge with a minus': keeps(
    [hold('A'), balance('B', '1 day')],
    'B',
    'minus',
    'Keeps the charge of 11 Jun',
  ),
  'a bill notice and its charge two days after its day': keeps(
    [bill('A'), balance('B', '4 days')],
    'B',
    'charge',
    'Keeps the charge of 14 Jun',
  ),
  'a bill notice and its charge on its day': keeps(
    [bill('A'), balance('B', '2 days')],
    'B',
    'charge',
    'Keeps the charge of 12 Jun',
  ),
  'a charge with a minus, and a later notice without one that day': keeps(
    [balance('A'), offer('B', '1 h 30 min')],
    'A',
    'minus',
    'Keeps the charge of 10 Jun, 14:00',
  ),
  'neither with a minus': keeps([hold('A'), offer('B', '1 day')], 'B', 'later', 'Keeps the charge of 11 Jun'),
  'both with a minus': keeps(
    [hold('A', '0 min', { minus: true }), balance('B', '1 day')],
    'B',
    'later',
    'Keeps the charge of 11 Jun',
  ),
  'money received': keeps(
    [otherApp('A', '0 min', { type: 'income' }), offer('B', '1 day', { type: 'income' })],
    'B',
    'later',
    'Keeps the payment of 11 Jun',
  ),
  'an entry typed by hand': keeps(
    [payment('A'), typed('Groceries')],
    'Groceries',
    'entry',
    'Keeps your entry Groceries',
  ),
  'an entry that came from another notice': keeps(
    [balance('A', '1 day'), added(hold('Groceries'))],
    'Groceries',
    'entry',
    'Keeps your entry Groceries',
  ),
}

const LAST_ENTERED = 'Two entries are equally close, and the one entered last is asked about first.'

/** One of the items added, or not added, with the plain buttons once all had arrived, instead of answering the question. */
export const DECIDED_BY_HAND: Record<string, Rows> = {
  'a hold and its charge': [
    row('A added', [added(hold('A')), balance('B', '1 day')], 'nothing', 'ask A+B', 'wrong'),
    row('A not added', [balance('B', '1 day')], 'nothing', 'nothing'),
    row('B added', [hold('A'), added(balance('B', '1 day'))], 'nothing', 'ask A+B', 'wrong'),
    row('B not added', [hold('A')], 'nothing', 'nothing'),
  ],
  'a bill notice and its charge': [
    row('A added', [added(bill('A')), balance('B', '2 days')], 'ask A+B', 'ask A+B'),
    row('A not added', [balance('B', '2 days')], 'nothing', 'nothing'),
    row('B added', [bill('A'), added(balance('B', '2 days'))], 'ask A+B', 'ask A+B'),
    row('B not added', [bill('A')], 'nothing', 'nothing'),
  ],
  'a payment and a typed entry': [
    row('A added', [added(payment('A')), typed('T', '5 min')], 'nothing', 'nothing'),
    row('A not added', [typed('T', '5 min')], 'nothing', 'nothing'),
  ],
  'a hold, its charge already added': [
    row('A added', [added(hold('A')), added(balance('B', '1 day'))], 'nothing', 'nothing'),
    row('A not added', [added(balance('B', '1 day'))], 'nothing', 'nothing'),
  ],
  'two coffees and two typed entries': [
    row(
      'A added',
      [added(payment('A')), payment('B', '10 min'), typed('T1', '1 min'), typed('T2', '11 min')],
      'ask B+T2',
      'ask B+T2',
    ),
    row('A not added', [payment('B', '10 min'), typed('T1', '1 min'), typed('T2', '11 min')], 'ask B+T2', 'ask B+T2'),
    row(
      'B added',
      [payment('A'), added(payment('B', '10 min')), typed('T1', '1 min'), typed('T2', '11 min')],
      'ask A+T2',
      'ask A+T2',
    ),
    row('B not added', [payment('A'), typed('T1', '1 min'), typed('T2', '11 min')], 'ask A+T2', 'ask A+T2'),
  ],
  'one coffee and three typed entries': [
    row(
      'A added',
      [added(payment('A')), typed('T1'), typed('T2', '1 min'), typed('T3', '2 min')],
      'nothing',
      'nothing',
    ),
    row('A not added', [typed('T1'), typed('T2', '1 min'), typed('T3', '2 min')], 'nothing', 'nothing'),
  ],
  'a hold, its charge and a typed entry': [
    row('A added', [added(hold('A')), balance('B', '1 day'), typed('T', '1 day')], 'ask B+T', 'ask B+T'),
    row('A not added', [balance('B', '1 day'), typed('T', '1 day')], 'ask B+T', 'ask B+T'),
    row('B added', [hold('A'), added(balance('B', '1 day')), typed('T', '1 day')], 'ask A+T', 'ask A+B', {
      mark: 'accidental',
      leftOut: LAST_ENTERED,
    }),
    row('B not added', [hold('A'), typed('T', '1 day')], 'ask A+T', 'ask A+T'),
  ],
  'a bill notice, its charge and a typed entry': [
    row('A added', [added(bill('A')), balance('B', '2 days'), typed('T', '2 days')], 'ask A+B', 'ask A+B', {
      leftOut: LAST_ENTERED,
    }),
    row('A not added', [balance('B', '2 days'), typed('T', '2 days')], 'ask B+T', 'ask B+T'),
    row('B added', [bill('A'), added(balance('B', '2 days')), typed('T', '2 days')], 'ask A+B', 'ask A+B', {
      leftOut: LAST_ENTERED,
    }),
    row('B not added', [bill('A'), typed('T', '2 days')], 'ask A+T', 'ask A+T'),
  ],
  'a hold, its charge and an instalment offer': [
    row(
      'A added',
      [added(hold('A')), balance('B', '1 day'), offer('C', '1 day 1 h 30 min')],
      'nothing',
      'ask B+C',
      'wrong',
    ),
    row('A not added', [balance('B', '1 day'), offer('C', '1 day 1 h 30 min')], 'nothing', 'ask B+C', 'wrong'),
    row(
      'B added',
      [hold('A'), added(balance('B', '1 day')), offer('C', '1 day 1 h 30 min')],
      'nothing',
      'ask B+C',
      'wrong',
    ),
    row('B not added', [hold('A'), offer('C', '1 day 1 h 30 min')], 'nothing', 'ask A+C', 'wrong'),
  ],
  'two holds and their two charges': [
    row(
      'A added',
      [added(hold('A')), hold('B', '30 min'), balance('C', '1 day'), balance('E', '1 day 30 min')],
      'nothing',
      'ask A+E, ask B+C',
      'wrong',
    ),
    row(
      'A not added',
      [hold('B', '30 min'), balance('C', '1 day'), balance('E', '1 day 30 min')],
      'nothing',
      'ask B+E',
      'wrong',
    ),
    row(
      'B added',
      [hold('A'), added(hold('B', '30 min')), balance('C', '1 day'), balance('E', '1 day 30 min')],
      'nothing',
      'ask A+C, ask B+E',
      'wrong',
    ),
    row('B not added', [hold('A'), balance('C', '1 day'), balance('E', '1 day 30 min')], 'nothing', 'ask A+E', 'wrong'),
  ],
}

/** The answers one after the other, each to the question about those two: `A+B same` or `A+B different`. */
export type Answer = `${string}+${string} ${'same' | 'different'}`
export interface Path extends Pick<Row, 'today' | 'wanted' | 'mark'> {
  answers: readonly Answer[]
}
const path = (
  answers: readonly Answer[],
  today: string,
  wanted: string,
  mark?: Mark,
): Path => ({ answers, today, wanted, ...(mark ? { mark } : {}) })

const ONE_EURO: Change = { cents: 100 }
const SIX = [
  balance('A', '0 min', ONE_EURO),
  balance('B', '30 min', ONE_EURO),
  balance('C', '1 h', ONE_EURO),
  balance('D', '1 h 30 min', ONE_EURO),
  balance('E', '2 h', ONE_EURO),
  balance('F', '2 h 30 min', ONE_EURO),
]

/**
 * A said to be different from B, which then becomes one payment with C. All three are worded differently, so only the
 * earlier no keeps A apart from what B became.
 */
export const NO_THEN_JOINED: Record<string, { items: readonly Item[]; paths: readonly [Path] }> = {
  'a no about a payment that then takes in another': {
    items: [hold('A'), balance('B', '1 h'), offer('C', '1 day')],
    paths: [path(['A+B different', 'B+C same'], 'not asked about A+B', 'left to review: A+B', 'wrong')],
  },
  'a no about a payment that then goes into another': {
    items: [hold('A'), offer('B', '1 h'), balance('C', '1 day')],
    paths: [path(['A+B different', 'B+C same'], 'not asked about A+B', 'left to review: A+C', 'wrong')],
  },
}

/**
 * Every order of answers until nothing is asked. Today "same" is Dismiss duplicate for a bill told twice and Link instead
 * for an entry, and there is no "different". `today` stops at the first answer the app has no way to take.
 */
export const ANSWERS: Record<string, { items: readonly Item[]; paths: readonly Path[] }> = {
  'a hold and its charge': {
    items: [hold('A'), balance('B', '1 day')],
    paths: [
      path(['A+B same'], 'not asked about A+B', 'left to review: B', 'wrong'),
      path(['A+B different'], 'not asked about A+B', 'left to review: A+B', 'wrong'),
    ],
  },
  'a bill notice and its charge': {
    items: [bill('A'), balance('B', '2 days')],
    paths: [
      path(['A+B same'], 'left to review: B', 'left to review: B'),
      path(['A+B different'], 'no way to say A+B are different', 'left to review: A+B', 'wrong'),
    ],
  },
  'a payment and a typed entry': {
    items: [payment('A'), typed('T', '5 min')],
    paths: [
      path(['A+T same'], 'nothing left to review', 'nothing left to review'),
      path(['A+T different'], 'no way to say A+T are different', 'left to review: A', 'wrong'),
    ],
  },
  'a hold, its charge already added': {
    items: [hold('A'), added(balance('B', '1 day'))],
    paths: [
      path(['A+B same'], 'not asked about A+B', 'nothing left to review', 'wrong'),
      path(['A+B different'], 'not asked about A+B', 'left to review: A', 'wrong'),
    ],
  },
  'two coffees and two typed entries': {
    items: [payment('A'), payment('B', '10 min'), typed('T1', '1 min'), typed('T2', '11 min')],
    paths: [
      path(['A+T1 same', 'B+T2 same'], 'nothing left to review', 'nothing left to review'),
      path(['A+T1 same', 'B+T2 different'], 'no way to say B+T2 are different', 'left to review: B', 'wrong'),
      path(['A+T1 different', 'B+T2 same'], 'no way to say A+T1 are different', 'left to review: A', 'wrong'),
      path(
        ['A+T1 different', 'B+T2 different', 'A+T2 same', 'B+T1 same'],
        'no way to say A+T1 are different',
        'nothing left to review',
        'wrong',
      ),
      path(
        ['A+T1 different', 'B+T2 different', 'A+T2 same', 'B+T1 different'],
        'no way to say A+T1 are different',
        'left to review: B',
        'wrong',
      ),
      path(
        ['A+T1 different', 'B+T2 different', 'A+T2 different', 'B+T1 same'],
        'no way to say A+T1 are different',
        'left to review: A',
        'wrong',
      ),
      path(
        ['A+T1 different', 'B+T2 different', 'A+T2 different', 'B+T1 different'],
        'no way to say A+T1 are different',
        'left to review: A+B',
        'wrong',
      ),
    ],
  },
  'one coffee and three typed entries': {
    items: [payment('A'), typed('T1'), typed('T2', '1 min'), typed('T3', '2 min')],
    paths: [
      path(['A+T3 same'], 'nothing left to review', 'nothing left to review'),
      path(['A+T3 different', 'A+T2 same'], 'no way to say A+T3 are different', 'nothing left to review', 'wrong'),
      path(['A+T3 different', 'A+T2 different'], 'no way to say A+T3 are different', 'left to review: A', 'wrong'),
    ],
  },
  'a hold, its charge and a typed entry': {
    items: [hold('A'), balance('B', '1 day'), typed('T', '1 day')],
    paths: [
      path(['B+T same', 'A+T same'], 'not asked about A+T', 'nothing left to review', 'wrong'),
      path(['B+T same', 'A+T different'], 'not asked about A+T', 'left to review: A', 'wrong'),
      path(['B+T different', 'A+T same'], 'no way to say B+T are different', 'left to review: B', 'wrong'),
      path(
        ['B+T different', 'A+T different', 'A+B same'],
        'no way to say B+T are different',
        'left to review: B',
        'wrong',
      ),
      path(
        ['B+T different', 'A+T different', 'A+B different'],
        'no way to say B+T are different',
        'left to review: A+B',
        'wrong',
      ),
    ],
  },
  'a bill notice, its charge and a typed entry': {
    items: [bill('A'), balance('B', '2 days'), typed('T', '2 days')],
    paths: [
      path(['B+T same', 'A+T same'], 'nothing left to review', 'nothing left to review'),
      path(['B+T same', 'A+T different'], 'no way to say A+T are different', 'left to review: A', 'wrong'),
      path(['B+T different', 'A+T same'], 'no way to say B+T are different', 'left to review: B', 'wrong'),
      path(
        ['B+T different', 'A+T different', 'A+B same'],
        'no way to say B+T are different',
        'left to review: B',
        'wrong',
      ),
      path(
        ['B+T different', 'A+T different', 'A+B different'],
        'no way to say B+T are different',
        'left to review: A+B',
        'wrong',
      ),
    ],
  },
  'a hold, its charge and an instalment offer': {
    items: [hold('A'), balance('B', '1 day'), offer('C', '1 day 1 h 30 min')],
    paths: [
      path(['B+C same', 'A+B same'], 'not asked about B+C', 'left to review: B', 'wrong'),
      path(['B+C same', 'A+B different'], 'not asked about B+C', 'left to review: A+B', 'wrong'),
      path(['B+C different', 'A+C same'], 'not asked about B+C', 'left to review: B+C', 'wrong'),
      path(['B+C different', 'A+C different', 'A+B same'], 'not asked about B+C', 'left to review: B+C', 'wrong'),
      path(
        ['B+C different', 'A+C different', 'A+B different'],
        'not asked about B+C',
        'left to review: A+B+C',
        'wrong',
      ),
    ],
  },
  'two holds and their two charges': {
    items: [hold('A'), hold('B', '30 min'), balance('C', '1 day'), balance('E', '1 day 30 min')],
    paths: [
      path(['A+C same', 'B+E same'], 'not asked about A+C', 'left to review: C+E', 'wrong'),
      path(['A+C same', 'B+E different'], 'not asked about A+C', 'left to review: B+C+E', 'wrong'),
      path(['A+C different', 'B+E same'], 'not asked about A+C', 'left to review: A+C+E', 'wrong'),
      path(
        ['A+C different', 'B+E different', 'A+E same', 'B+C same'],
        'not asked about A+C',
        'left to review: C+E',
        'wrong',
      ),
      path(
        ['A+C different', 'B+E different', 'A+E same', 'B+C different'],
        'not asked about A+C',
        'left to review: B+C+E',
        'wrong',
      ),
      path(
        ['A+C different', 'B+E different', 'A+E different', 'B+C same'],
        'not asked about A+C',
        'left to review: A+C+E',
        'wrong',
      ),
      path(
        ['A+C different', 'B+E different', 'A+E different', 'B+C different'],
        'not asked about A+C',
        'left to review: A+B+C+E',
        'wrong',
      ),
    ],
  },
  ...NO_THEN_JOINED,
  // At most two questions about one item: the rows below stop there, with the rest still to review.
  'six payments of 1,00 and an offer read as one, four days later': {
    items: [...SIX, offer('X', '4 days', ONE_EURO)],
    paths: [path(['F+X different', 'E+X different'], 'not asked about F+X', 'left to review: A+B+C+D+E+F+X', 'wrong')],
  },
  'six payments of 1,00 already added, and an offer read as one': {
    items: [...SIX.map(added), offer('X', '4 days', ONE_EURO)],
    paths: [path(['F+X different', 'E+X different'], 'not asked about F+X', 'left to review: X', 'wrong')],
  },
  'an offer added by mistake, and six payments of 1,00': {
    items: [...SIX, added(offer('X', '4 days', ONE_EURO))],
    paths: [path(['F+X different', 'E+X different'], 'not asked about F+X', 'left to review: A+B+C+D+E+F', 'wrong')],
  },
  'four coffees and one typed entry': {
    items: [payment('A'), payment('B', '10 min'), payment('C', '20 min'), payment('D', '30 min'), typed('T')],
    paths: [
      path(['D+T different', 'C+T different'], 'no way to say D+T are different', 'left to review: A+B+C+D', 'wrong'),
    ],
  },
  'four payments of one price, all worded differently': {
    items: [hold('A'), balance('B', '3 h'), offer('C', '5 h'), otherApp('E', '7 h')],
    paths: [
      path(
        ['A+B different', 'C+E different', 'B+E different', 'A+C different'],
        'not asked about A+B',
        'left to review: A+B+C+E',
        'wrong',
      ),
      path(
        ['C+E different', 'B+E different', 'B+C different'],
        'not asked about C+E',
        'left to review: A+B+C+E',
        'wrong',
      ),
      path(['A+B same', 'C+E same', 'B+E same'], 'not asked about A+B', 'left to review: B', 'wrong'),
      // The third question about B would have been the right one. That is what the limit of two gives up.
      path(['C+E same', 'B+E same'], 'not asked about C+E', 'left to review: A+B', 'wrong'),
    ],
  },
}

const CARD = (body: string): NoticeText => ({ app: 'bank', title: 'Card payment', body })
const text = (
  title: string,
  body: string,
  app = 'bank',
): NoticeText => ({ app, title, body })
const outcome = (
  today: string,
  wanted: string,
  more: Mark | More = {},
) => ({ today, wanted, ...(typeof more === 'string' ? { mark: more } : more) })

/** Two notices of wordings the app had never seen, neither of them added yet. */
export interface UnseenPair {
  first: NoticeText
  second: NoticeText
  together?: boolean
  /** Whether the app takes the two for one wording. It only has their words to go by. */
  readAs: 'alike' | 'unlike'
  aMinuteLater: ReturnType<typeof outcome>
  anHourLater: ReturnType<typeof outcome>
}
export const unseenItems = (
  { first, second, together = false }: UnseenPair,
  later: Span,
): Item[] => [
  { id: 'A', kind: 'unseen', at: 0, text: first },
  { id: 'B', kind: 'unseen', at: minutes(later), text: second, together },
]

const ALIKE = {
  aMinuteLater: outcome('nothing', 'nothing'),
  anHourLater: outcome('nothing', 'nothing'),
}
const ONLY_THE_SHOP =
  'Accepted as it is: two notices the app has never seen, which differ only by the shop, may be read as two wordings.'
const OTHER_SHOP_READ_UNLIKE = {
  aMinuteLater: outcome('join A+B', 'join A+B', { leftOut: `${JOINED_SILENTLY} ${ONLY_THE_SHOP}` }),
  anHourLater: outcome('nothing', 'ask A+B', { mark: 'accidental', leftOut: ONLY_THE_SHOP }),
}
const TWO_PAYMENTS_READ_UNLIKE = {
  aMinuteLater: outcome('join A+B', 'join A+B', { leftOut: JOINED_SILENTLY }),
  anHourLater: outcome('nothing', 'ask A+B', { mark: 'accidental', leftOut: READ_AS_SPENT }),
}
const ONE_PAYMENT_READ_UNLIKE = {
  aMinuteLater: outcome('join A+B', 'join A+B', { leftOut: JOINED_SILENTLY }),
  anHourLater: outcome('nothing', 'ask A+B', 'wrong'),
}

export const UNSEEN_WORDINGS: Record<string, UnseenPair> = {
  'two payments, the same words and shop': {
    first: CARD('You paid 12,50 EUR at Example Cafe with your card *1111'),
    second: CARD('You paid 12,50 EUR at Example Cafe with your card *1111'),
    readAs: 'alike',
    ...ALIKE,
  },
  'two payments, the same sentence at another shop': {
    first: CARD('You paid 12,50 EUR at Example Cafe with your card *1111'),
    second: CARD('You paid 12,50 EUR at Invented Books with your card *1111'),
    readAs: 'alike',
    ...ALIKE,
  },
  // Fewer than three words are left once the shop, the amount and the card are taken out.
  'two payments, a short notice at another shop': {
    first: CARD('Example Cafe *1111 12,50 EUR'),
    second: CARD('Invented Books *1111 12,50 EUR'),
    readAs: 'unlike',
    ...OTHER_SHOP_READ_UNLIKE,
  },
  // A wording is only looked for among notices of the same title.
  'two payments, the shop in the title': {
    first: text('Example Cafe', 'You paid 12,50 EUR with your card *1111'),
    second: text('Invented Books', 'You paid 12,50 EUR with your card *1111'),
    readAs: 'unlike',
    ...OTHER_SHOP_READ_UNLIKE,
  },
  'two payments at other shops, told at the same moment': {
    first: CARD('You paid 12,50 EUR at Example Cafe with your card *1111'),
    second: CARD('You paid 12,50 EUR at Invented Books with your card *1111'),
    together: true,
    readAs: 'unlike',
    ...OTHER_SHOP_READ_UNLIKE,
  },
  // Neither has found the other's wording yet, so only their equal words say they are alike.
  'two payments at one shop, told at the same moment': {
    first: CARD('You paid 12,50 EUR at Example Cafe with your card *1111'),
    second: CARD('You paid 12,50 EUR at Example Cafe with your card *1111'),
    together: true,
    readAs: 'alike',
    ...ALIKE,
  },
  // Without a sign, a wording never added reads as money out.
  'money sent and the same amount received, neither with a sign': {
    first: text('Transfer sent', 'You sent 12,50 EUR to a friend'),
    second: text('Transfer received', 'You received 12,50 EUR from a friend'),
    readAs: 'unlike',
    ...TWO_PAYMENTS_READ_UNLIKE,
  },
  'money sent and the same amount received, with their signs': {
    first: text('Transfer sent', 'A transfer of -12,50 EUR to a friend'),
    second: text('Transfer received', 'A transfer of +12,50 EUR from a friend'),
    readAs: 'unlike',
    ...ALIKE,
  },
  'one payment, told in two ways': {
    first: CARD('You paid 12,50 EUR at Example Cafe with your card *1111'),
    second: text('Account movement', 'A movement of 12,50 EUR on your account **5512'),
    readAs: 'unlike',
    ...ONE_PAYMENT_READ_UNLIKE,
  },
  'one payment, told by two bank apps in the same words': {
    first: text('Card payment', 'You paid 12,50 EUR at Example Cafe', 'bank'),
    second: text('Card payment', 'You paid 12,50 EUR at Example Cafe', 'other bank'),
    readAs: 'unlike',
    ...ONE_PAYMENT_READ_UNLIKE,
  },
  // One word apart, so the app takes that word for the shop's name.
  'one payment, its hold and its charge told in nearly the same words': {
    first: text('Your card', 'Hold of 12,50 EUR at Example Cafe with your card *1111'),
    second: text('Your card', 'Charge of 12,50 EUR at Example Cafe with your card *1111'),
    readAs: 'alike',
    aMinuteLater: outcome('nothing', 'nothing', { leftOut: COFFEES }),
    anHourLater: outcome('nothing', 'nothing', { leftOut: COFFEES }),
  },
}

export type Button =
  | 'Add'
  | 'Link instead'
  | 'Don’t add'
  | 'Dismiss duplicate'
  | 'Mark paid'
  | 'Not a card bill'
  | 'Yes, same: an entry typed by hand'
  | 'Yes, same: an entry from another notice'
  | 'Yes, same: another waiting payment'
  | 'No, different'

/** What a button leaves behind: what the wording and the merchant learned, and what the sender's card became. */
export interface Taught {
  wording: string
  merchant: string
  card: string
}
const NOTHING: Taught = { wording: 'nothing', merchant: 'nothing', card: 'nothing' }

/** The buttons pressed one after the other, each on a new notice of one wording and one merchant. */
export interface Lesson {
  buttons: readonly Button[]
  today: Taught
  wanted: Taught
  mark?: Mark
  testedIn?: ExistingTest
}

const ACCEPTED = 'amountSlot 4, amountMark comma, type expense, accountId 1'
const ONE_ADD: Taught = { wording: `accepts 1, ${ACCEPTED}`, merchant: 'Example Cafe is Coffee', card: 'nothing' }
const lessons = inFile('functions/api/recommendations/recommendationLearning.integration.test.ts')
const dismissals = inFile('functions/api/recommendations/dismissDuplicate.integration.test.ts')
const cardBills = inFile('functions/api/recommendations/cardBillRoutes.integration.test.ts')

export const WHAT_BUTTONS_TEACH: Record<Exclude<Button, 'Don’t add'>, Lesson> = {
  Add: { buttons: ['Add'], today: ONE_ADD, wanted: ONE_ADD },
  'Link instead': {
    buttons: ['Link instead'],
    today: ONE_ADD,
    wanted: ONE_ADD,
    testedIn: lessons('learns from the row it was linked to and records linked'),
  },
  'Dismiss duplicate': {
    buttons: ['Dismiss duplicate', 'Dismiss duplicate', 'Dismiss duplicate'],
    today: NOTHING,
    wanted: NOTHING,
    testedIn: dismissals('three times never mutes the announcements, and the next bill announced is still stored'),
  },
  'Mark paid': {
    buttons: ['Mark paid', 'Mark paid', 'Mark paid'],
    today: { ...NOTHING, card: 'example cafe pays card 7' },
    wanted: { ...NOTHING, card: 'example cafe pays card 7' },
    testedIn: cardBills('three times never mutes the notices'),
  },
  'Not a card bill': {
    buttons: ['Not a card bill'],
    today: { ...NOTHING, card: 'example cafe pays no card' },
    wanted: { ...NOTHING, card: 'example cafe pays no card' },
    testedIn: cardBills(
      'keeps the payment waiting, stops the list asking, remembers a named merchant, and leaves the revision alone',
    ),
  },
  // No screen has the four below yet, so their `today` is what the routes teach.
  'Yes, same: an entry typed by hand': {
    buttons: ['Yes, same: an entry typed by hand'],
    today: ONE_ADD,
    wanted: ONE_ADD,
  },
  'Yes, same: an entry from another notice': {
    buttons: ['Yes, same: an entry from another notice'],
    today: NOTHING,
    wanted: NOTHING,
  },
  'Yes, same: another waiting payment': {
    buttons: ['Yes, same: another waiting payment'],
    today: NOTHING,
    wanted: NOTHING,
  },
  'No, different': { buttons: ['No, different'], today: NOTHING, wanted: NOTHING },
}

const NEVER_TEACHES = lessons('teaches a wording $wording nothing, ten times in a row, and its next push still appears')

/** "Don't add" teaches nothing, however often and whatever came before it. */
export const WHAT_DONT_ADD_TEACHES: Record<string, Lesson> = {
  once: { buttons: ['Don’t add'], today: NOTHING, wanted: NOTHING },
  'three times on a wording never added': {
    buttons: ['Don’t add', 'Don’t add', 'Don’t add'],
    today: NOTHING,
    wanted: NOTHING,
    testedIn: NEVER_TEACHES,
  },
  'twice, then Add': { buttons: ['Don’t add', 'Don’t add', 'Add'], today: ONE_ADD, wanted: ONE_ADD },
  'three times after one Add': {
    buttons: ['Add', 'Don’t add', 'Don’t add', 'Don’t add'],
    today: ONE_ADD,
    wanted: ONE_ADD,
    testedIn: NEVER_TEACHES,
  },
}

// 10 June 2026 at 14:00 on the phone, so no row crosses midnight by its hours alone.
export const START = Date.parse('2026-06-10T12:00:00Z')
export const instant = (item: Item) => START + item.at * 60_000
export const arrival = (item: Item) => new Date(instant(item) + 2 * 3_600_000).toISOString().replace('Z', '+02:00')
export const dayOf = (item: Item) => shiftDay(arrival(item).slice(0, 10), item.named ?? 0)
export const centsOf = ({ cents = 1250 }: Item) => cents
export const push = (item: Item) => ({
  occurredAt: item.utc ? new Date(instant(item)).toISOString() : arrival(item),
  localDate: dayOf(item),
})

/** The row of an entry, as the person left it. */
export const enteredAs = (e: Item) => ({
  date: shiftDay(dayOf(e), e.enteredDay ?? 0),
  description: e.id,
  type: e.type ?? 'expense',
  amountCents: e.enteredCents ?? centsOf(e) ?? 0,
})

export const both = (
  a: string,
  b: string,
) => [a, b].sort().join('+')

export type Keyed<T> = Array<[string, T]>
export const named = (
  prefix: string,
  rows: readonly Row[],
): Keyed<Row> => rows.map((r) => [prefix ? `${prefix}: ${r.name}` : r.name, r])
export const eachIn = (table: Record<string, readonly Row[]>): Keyed<Row> =>
  Object.entries(table).flatMap(([key, rows]) => named(key, rows))
export const entriesOf = <K extends string, V>(table: Record<K, V>) => Object.entries(table) as Array<[K, V]>

export const unseen = entriesOf(UNSEEN_WORDINGS).flatMap(([name, pair]): Row[] => [
  { ...pair.aMinuteLater, name: `${name}, a minute apart`, items: unseenItems(pair, '1 min') },
  { ...pair.anHourLater, name: `${name}, an hour apart`, items: unseenItems(pair, '1 h') },
])

export const PARTS: Record<string, Keyed<Row>> = {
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
  'odd readings': named('', ODD_READINGS),
  'left out on purpose': named('', LEFT_OUT),
  'decided by hand': eachIn(DECIDED_BY_HAND),
  'wordings never seen before': named('', unseen),
}
export const PATHS = Object.entries(ANSWERS).flatMap(([name, { items, paths }]) =>
  paths.map((p): [string, Path & { items: readonly Item[] }] => [
    `${name}: ${p.answers.join(', then ')}`,
    { ...p, items },
  ]),
)
export const ROWS = Object.values(PARTS).flat()
