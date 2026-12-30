/**
 * Invented payments for looking at the "To review" card in a browser. Nothing here comes from a real bank, merchant
 * or person: the names are placeholders and the bank's sentences are made up for this file.
 * "Today" is Thu 15 Oct 2026, inside the demo data's last month.
 */
export const NOW = '2026-10-15T12:00:00'

const pad = (n) => String(n).padStart(2, '0')
const at = (
  day,
  h = 9,
  m = 41,
) => `2026-10-${pad(day)}T${pad(h)}:${pad(m)}:07+02:00`
const day = (d) => `2026-10-${pad(d)}`
let n = 0
const id = () => `0b0c0d0e-1111-4222-8333-${String(++n).padStart(12, '0')}`

/** What the person's history says of a payment; its amount and type follow the payment's. */
const said = (
  description,
  categoryId,
  over = {},
) => ({
  description,
  categoryId,
  type: 'expense',
  accountId: 1,
  amountCents: 0,
  sightings: 4,
  settled: true,
  reasons: [],
  ...over,
})

/** One payment. `s` is what the person's history says of it. */
function pay(
  cents,
  d,
  h,
  m,
  over = {},
) {
  const { s, ...rest } = over
  const type = rest.suggestedType === undefined ? 'expense' : rest.suggestedType
  const base = {
    id: id(),
    accountId: 1,
    amountCents: cents,
    currency: 'EUR',
    localDate: day(d),
    occurredAt: at(d, h, m),
    createdAt: new Date(Date.UTC(2026, 9, d, h - 2, m, 9)).toISOString(),
    merchantRaw: 'TIENDA EJEMPLO',
    descriptionSuggested: null,
    suggestedType: type,
    card: null,
    samePayment: null,
    message: null,
    ...rest,
  }
  // What the server would say of the text: every whole message in this file shows an amount with its currency.
  const named = base.merchantRaw !== null && !/\d EUR\b/.test(base.merchantRaw)
  return { ...base, named, suggestion: s ? { ...s, amountCents: base.amountCents, type: base.suggestedType } : null }
}

const ALERT = (amount) => `Example Bank alert: ${amount} EUR today. Thank you for banking with us`
const CARD = (
  amount,
  shop,
) => `Card used: ${amount} EUR, ${shop}`
const match = (
  transactionId,
  description,
  d,
  amountCents,
  accountId = 1,
) => ({ transactionId, description, date: day(d), amountCents, type: 'expense', accountId })

/** What the server says of two waiting payments that may be one: a yes keeps the first. */
const together = (
  kept,
  goes,
  why = 'charge',
) => [
  { ...kept, samePayment: { other: { payment: goes.id }, stays: 'this', why } },
  { ...goes, samePayment: { other: { payment: kept.id }, stays: 'other', why } },
]
/** And of a payment that may be an entry already in the app. */
const asEntry = (entry) => ({ other: { entry }, stays: 'other', why: 'entry' })

const coffee = () =>
  pay(340, 15, 8, 14, {
    merchantRaw: 'CAFE EJEMPLO 0042',
    message: CARD('3,40', 'CAFE EJEMPLO 0042'),
    s: said('Coffee', 2),
  })
const unnamed = () =>
  pay(4380, 15, 3, 50, {
    merchantRaw: ALERT('43,80'),
    message: ALERT('43,80'),
    s: said(null, null, { sightings: 0, settled: false }),
  })
const gym = () =>
  pay(3990, 14, 7, 2, {
    merchantRaw: 'CLUB DEPORTIVO EJEMPLO',
    message: 'Taken today: 39,90 EUR for CLUB DEPORTIVO EJEMPLO',
    s: said('Gym', 6, { sightings: 1, settled: false }),
  })
const utility = () =>
  pay(6215, 13, 8, 10, {
    merchantRaw: 'EXAMPLE UTILITY SAU',
    message: 'Taken today: 62,15 EUR for EXAMPLE UTILITY SAU',
    s: said('Example Utility', 4, { sightings: 1, settled: false }),
  })
const utilityNotice = () =>
  pay(6215, 13, 10, 2, {
    occurredAt: at(9, 10, 2),
    createdAt: '2026-10-09T08:02:09.000Z',
    merchantRaw: 'Heads up: 62,15 EUR for EXAMPLE UTILITY is due on 13/10',
    message: 'Heads up: 62,15 EUR for EXAMPLE UTILITY is due on 13/10. Thank you for banking with us',
    s: said(null, null, { sightings: 0, settled: false, reasons: ['new-shape'] }),
  })

/** The notice names the merchant and the charge does not, so the charge takes the name once a yes removes the notice. */
const namedByNotice = () =>
  together(
    pay(6215, 13, 8, 10, {
      merchantRaw: ALERT('62,15'),
      message: ALERT('62,15'),
      s: said(null, null, { sightings: 0, settled: false }),
    }),
    { ...utilityNotice(), merchantRaw: 'EXAMPLE UTILITY', named: true },
  )

const market = () =>
  pay(2399, 12, 12, 31, {
    merchantRaw: 'MERCADO EJEMPLO',
    message: CARD('23,99', 'MERCADO EJEMPLO'),
    s: said('Groceries', 1),
    samePayment: asEntry(match(900, 'Groceries, market', 12, 2399)),
  })
const salary = () =>
  pay(185000, 10, 8, 2, {
    suggestedType: 'income',
    merchantRaw: 'EMPRESA EJEMPLO SL',
    message: 'Good news: 1.850,00 EUR arrived from EMPRESA EJEMPLO SL',
    s: said('Salary', 1, { reasons: ['new-shape'] }),
  })
const parking = () =>
  pay(1500, 1, 9, 40, {
    accountId: null,
    card: { source: 'bank', digits: '0000' },
    merchantRaw: 'PARKING EJEMPLO',
    s: said('Parking', 3, { accountId: null }),
  })
const dollars = () =>
  pay(1820, 7, 16, 44, { currency: 'USD', merchantRaw: 'ONLINE SHOP EXAMPLE', s: said('Online shop', 5) })

/** A day ticket under the name saved for the monthly pass: the demo's "Metro pass" is 40,00 every month. */
const metroTicket = () =>
  pay(240, 14, 8, 5, {
    merchantRaw: 'METRO EJEMPLO',
    message: CARD('2,40', 'METRO EJEMPLO'),
    s: said('Metro pass', 3),
  })

/** A bakery paid through a payment company: this bank text was never saved, the shop was, as "Bakery". */
const viaCompany = () =>
  pay(420, 14, 9, 12, {
    merchantRaw: 'PAYCO*PANADERIA EJEMPLO',
    message: CARD('4,20', 'PAYCO*PANADERIA EJEMPLO'),
    s: said('Bakery', 1, { sightings: 3, settled: false, otherSpelling: true }),
  })

const named = (
  description,
  categoryId,
  exact = true,
) => ({ description, categoryId, exact })

/** A takeaway saved once as lunch and once as dinner: neither is ahead, so the form offers both. */
const takeaway = () =>
  pay(1850, 14, 21, 10, {
    merchantRaw: 'COMIDA EJEMPLO',
    message: CARD('18,50', 'COMIDA EJEMPLO'),
    s: said('Takeaway lunch', 2, {
      sightings: 2,
      settled: false,
      names: { shown: [named('Takeaway lunch', 2), named('Takeaway dinner', 2)], total: 2 },
    }),
  })

/** A market stall saved under six names over time: the form shows four and counts the rest. */
const market6 = () =>
  pay(2310, 14, 11, 30, {
    merchantRaw: 'MERCADO EJEMPLO',
    message: CARD('23,10', 'MERCADO EJEMPLO'),
    s: said('Market fruit', 1, {
      sightings: 6,
      settled: false,
      names: {
        shown: ['fruit', 'fish', 'bread', 'cheese', 'flowers', 'olives'].map((what) => named(`Market ${what}`, 1)),
        total: 6,
      },
    }),
  })

const SEVEN = () => [coffee(), unnamed(), gym(), ...together(utility(), utilityNotice()), market(), salary()]

/** A shop saved five times, from a kind of message whose saves make it a refund. */
const shoesBack = () =>
  pay(2500, 3, 10, 31, { suggestedType: 'refund', merchantRaw: 'ZAPATERIA EJEMPLO', s: said('Shoe shop', 5) })

const more = () => [
  pay(210, 9, 9, 5, { merchantRaw: 'PANADERIA EJEMPLO', s: said('Bakery', 1) }),
  pay(1820, 8, 21, 40, { merchantRaw: ALERT('18,20'), s: said(null, null, { sightings: 0, settled: false }) }),
  pay(5400, 8, 18, 12, { merchantRaw: 'GASOLINERA EJEMPLO', s: said('Fuel', 3) }),
  dollars(),
  pay(30000, 6, 11, 0, { suggestedType: null, merchantRaw: 'Moved by you: 300,00 EUR to your savings pot' }),
  pay(1299, 5, 6, 0, { merchantRaw: 'STREAMING EJEMPLO', s: said('Streaming', 5) }),
  pay(4250, 4, 13, 20, { merchantRaw: 'FARMACIA EJEMPLO', s: said('Pharmacy', 6, { settled: false }) }),
  shoesBack(),
  pay(890, 2, 8, 50, { merchantRaw: 'KIOSCO EJEMPLO', s: said('Kiosk', null) }),
  pay(7800, 2, 22, 15, { merchantRaw: 'RESTAURANTE EJEMPLO', s: said('Restaurant', 2) }),
  parking(),
  pay(990, 1, 17, 5, { merchantRaw: 'LIBRERIA EJEMPLO', s: said('Bookshop', 5) }),
  pay(3650, 1, 7, 30, { merchantRaw: 'TAXI EJEMPLO', s: said('Taxi', 3) }),
]

const LONG = () => [
  pay(6480, 15, 11, 2, {
    merchantRaw: 'SUPERMERCADOS EJEMPLO DEL BARRIO DE LA ESTACION CENTRAL',
    s: said('Supermercados Ejemplo del Barrio de la Estación Central', 1, { sightings: 1, settled: false }),
  }),
  pay(8215, 14, 19, 40, {
    merchantRaw: 'MERCADO EJEMPLO',
    s: said('Weekly groceries for the flat, shared account', 1),
  }),
  pay(12345678, 13, 10, 15, {
    suggestedType: 'income',
    merchantRaw: 'NOTARIA EJEMPLO',
    s: said('Flat sale', 1, { reasons: ['new-shape'] }),
  }),
  pay(25000000, 12, 12, 0, { merchantRaw: 'TRANSFERENCIA EJEMPLO', s: said('Flat purchase', 4) }),
  pay(25000000, 11, 12, 0, {
    merchantRaw: 'NOTARIA EJEMPLO Y ASOCIADOS, SOCIEDAD LIMITADA PROFESIONAL',
    s: said('Notaría Ejemplo y Asociados, Sociedad Limitada Profesional', null, { sightings: 1, settled: false }),
  }),
  pay(12345678, 11, 9, 0, {
    suggestedType: 'income',
    merchantRaw: 'INMOBILIARIA EJEMPLO DE LA COSTA, SOCIEDAD ANONIMA',
    s: said('Inmobiliaria Ejemplo de la Costa, Sociedad Anónima', 1, { sightings: 1, settled: false }),
  }),
]

const LONG_PAIR = () => {
  const name = 'SUPERMERCADOS EJEMPLO DEL BARRIO DE LA ESTACION CENTRAL'
  const label = 'Supermercados Ejemplo del Barrio de la Estación Central'
  return together(
    pay(12345678, 14, 11, 2, { merchantRaw: name, s: said(label, 1) }),
    pay(12345678, 14, 9, 2, { merchantRaw: `${name} SUR`, s: said(`${label} Sur`, 1) }),
  )
}

const DUPLICATES = () => [
  pay(1250, 14, 14, 5, {
    merchantRaw: 'BAR EJEMPLO',
    message: CARD('12,50', 'BAR EJEMPLO'),
    s: said('Lunch', 2),
    samePayment: asEntry(match(901, 'Lunch', 14, 1250)),
  }),
  pay(6480, 11, 11, 2, {
    merchantRaw: 'SUPERMERCADOS EJEMPLO DEL BARRIO DE LA ESTACION CENTRAL',
    message: CARD('64,80', 'SUPERMERCADOS EJEMPLO DEL BARRIO DE LA ESTACION CENTRAL'),
    s: said('Supermercados Ejemplo del Barrio de la Estación Central', 1),
    samePayment: asEntry(match(902, 'Weekly groceries for the flat, shared account', 10, 6480, 2)),
  }),
  coffee(),
]

/**
 * Two invented deferred cards, and what the list would say of a payment against them: the statement each would pay,
 * the one marked paid lately, and what points at it. `near` names the cards the amount is close to.
 */
const card = (
  accountId,
  name,
  toPay,
  { byName = false, near = false } = {},
) => ({
  accountId,
  name,
  toPay: toPay === null ? null : { yearMonth: '2026-09', totalCents: toPay },
  paid: null,
  byName,
  amountNear: near ? 'to-pay' : null,
})
const cardBill = (
  cards,
  remembered = null,
) => ({ looked: true, remembered, moneyLeft: true, cards })
const TRAVEL = (over) => card(2, 'Travel Credit', 96930, over)
const GARDEN = (over) => card(4, 'Garden Rewards', 40015, over)

/** A bill from a sender the person said before is Travel Credit's, one asked about by amount, and one two cards fit. */
const CARD_BILLS = () => [
  pay(41260, 15, 7, 5, {
    merchantRaw: ALERT('412,60'),
    message: ALERT('412,60'),
    s: said(null, null, { sightings: 0, settled: false }),
    cardBill: cardBill([TRAVEL(), GARDEN({ near: true })]),
  }),
  // Nothing points at a card, but the person has two: the review view offers "This is a card bill".
  { ...coffee(), cardBill: cardBill([TRAVEL(), GARDEN()]) },
  pay(98250, 14, 9, 12, {
    merchantRaw: 'TRAVEL CARDS',
    message: 'Taken today: 982,50 EUR for TRAVEL CARDS',
    cardBill: cardBill([TRAVEL({ byName: true, near: true }), GARDEN()], 2),
  }),
  pay(41000, 13, 8, 30, {
    merchantRaw: 'PAGO TARJETAS EJEMPLO',
    message: 'Taken today: 410,00 EUR for PAGO TARJETAS EJEMPLO',
    cardBill: cardBill([TRAVEL(), GARDEN({ near: true })].map((c) => ({ ...c, byName: true }))),
  }),
]

/** The bank's notice of a card bill and the charge it then reported, both asked about by amount. */
const CARD_BILL_PAIR = () => {
  const bill = [TRAVEL({ near: true }), GARDEN()]
  return [
    coffee(),
    ...together(
      pay(98250, 13, 8, 10, {
        merchantRaw: ALERT('982,50'),
        message: ALERT('982,50'),
        s: said(null, null, { sightings: 0, settled: false }),
        cardBill: cardBill(bill),
      }),
      pay(98250, 13, 10, 2, {
        occurredAt: at(9, 10, 2),
        createdAt: '2026-10-09T08:02:09.000Z',
        merchantRaw: 'Heads up: 982,50 EUR is due on 13/10',
        message: 'Heads up: 982,50 EUR is due on 13/10. Thank you for banking with us',
        s: said(null, null, { sightings: 0, settled: false, reasons: ['new-shape'] }),
        cardBill: cardBill(bill),
      }),
    ),
  ]
}

const worded = (
  accepts,
  words,
  payment,
) => ({
  ...payment,
  wording: {
    templateId: '0b0c0d0e-1111-4222-8333-00000000000a',
    skeleton: `example bank ${words}`,
    accepts,
  },
})

/** One whose notification's wording was never added, then one whose wording was added 13 times. */
const WORDED = () => [
  worded(0, 'card used <N> <C> <M>', coffee()),
  worded(13, 'taken today <N> <C> for <M>', gym()),
  market(),
]

/**
 * One of each decision the card takes in one tap: two that are one payment, where a yes makes the one it keeps ready to add, a card
 * bill to mark paid and a coffee.
 */
const UNDO = () => {
  const [charge, notice] = namedByNotice()
  return [
    charge,
    {
      ...notice,
      suggestion: { ...charge.suggestion, description: 'Example Utility', categoryId: 4, sightings: 4, settled: true },
    },
    pay(98250, 14, 9, 12, {
      merchantRaw: 'TRAVEL CARDS',
      message: 'Taken today: 982,50 EUR for TRAVEL CARDS',
      cardBill: cardBill([TRAVEL({ byName: true, near: true })], 2),
    }),
    coffee(),
  ]
}

/** A bill the bank announced on the evening of the 14th for `d` October, still to come on the 15th. */
const announcedAhead = (
  d = 18,
  name = 'Power Co',
) =>
  pay(4715, d, 20, 15, {
    occurredAt: at(14, 20, 15),
    createdAt: '2026-10-14T18:15:09.000Z',
    merchantRaw: `${name.toUpperCase()} EXAMPLE`,
    message: `Heads up: 47,15 EUR for ${name.toUpperCase()} EXAMPLE will be charged on ${d}/10`,
    s: said(name, 4),
  })

/**
 * Two announcements still to come, listed newest day first as the server lists them, and one whose day has come,
 * beside a ready payment. Only the two still to come are left out of the count and kept apart at the card's foot.
 */
const ANNOUNCED = () => {
  const notice = utilityNotice()
  const known = { ...said('Example Utility', 4), amountCents: notice.amountCents, type: 'expense' }
  return [
    announcedAhead(18),
    announcedAhead(16, 'Water Co'),
    coffee(),
    { ...notice, merchantRaw: 'EXAMPLE UTILITY', named: true, suggestion: known },
  ]
}

/** A wording of 80 letters with no space to break at, then one with quotes of its own inside. */
const WORDED_ODD = () => [
  worded(13, `${'paymentauthorisedonyourcard'.repeat(3).slice(0, 80)} <N>`, gym()),
  worded(0, 'you "paid" <N> <C> with “contactless”, say "no" if it was not you', coffee()),
]

/** Each a fresh list, so two pages never share ids. */
export const SETS = {
  one: () => [unnamed()],
  three: () => [coffee(), unnamed(), market()],
  seven: SEVEN,
  twenty: () => [...SEVEN(), ...more()],
  long: LONG,
  pair: () => [coffee(), ...together(utility(), utilityNotice())],
  named: () => [coffee(), ...namedByNotice(), market()],
  ready: () => [coffee()],
  /** Payments one more save settles: each has Review, and could be added from its form as it is. */
  doubts: () => Array.from({ length: 14 }, gym),
  five: () => Array.from({ length: 5 }, coffee),
  longPair: LONG_PAIR,
  duplicates: DUPLICATES,
  worded: WORDED,
  wordedOdd: WORDED_ODD,
  asks: () => [parking(), dollars(), coffee()],
  cardBills: CARD_BILLS,
  cardBillPair: CARD_BILL_PAIR,
  undo: UNDO,
  usual: () => [coffee(), metroTicket()],
  spelling: () => [coffee(), viaCompany()],
  refund: () => [coffee(), shoesBack()],
  names: () => [coffee(), takeaway()],
  manyNames: () => [coffee(), market6()],
  announced: ANNOUNCED,
  announcedOnly: () => [announcedAhead()],
}

/** Whether the app counts a payment on `today`: all but one announced for a later day still to come (`countsToday`). */
export const countsOn = (
  payment,
  today,
) => !(payment.occurredAt.slice(0, 10) < payment.localDate && payment.localDate > today)

/** The entry a refused save names, for the review view after "Add". */
export const REFUSAL = {
  error: 'Possible duplicate',
  code: 'possible-duplicate',
  possibleMatch: match(903, 'Coffee, the usual', 15, 340),
}
