/** The words the date reader (`messageDate.ts`) knows: month names, and the words that change what a date beside them means. */

export const MONTHS: ReadonlyMap<string, number> = new Map(
  [
    ['jan', 'january', 'ene', 'enero'],
    ['feb', 'february', 'febrero'],
    ['mar', 'march', 'marzo'],
    ['apr', 'april', 'abr', 'abril'],
    ['may', 'mayo'],
    ['jun', 'june', 'junio'],
    ['jul', 'july', 'julio'],
    ['aug', 'august', 'ago', 'agosto'],
    ['sep', 'sept', 'september', 'septiembre', 'setiembre'],
    ['oct', 'october', 'octubre'],
    ['nov', 'november', 'noviembre'],
    ['dec', 'december', 'dic', 'diciembre'],
  ].flatMap((names, month) => names.map((name) => [name, month + 1] as const)),
)

/**
 * Words that put a date before them as a limit rather than the payment's day: an offer valid until, a card that
 * expires. A push with such a date keeps its arrival day, whatever other date it names.
 */
export const LIMIT_WORDS: ReadonlySet<string> = new Set([
  'until',
  'till',
  'before',
  'expires',
  'expiry',
  'valid',
  'hasta',
  'antes',
  'valido',
  'valida',
  'caduca',
  'caducidad',
  // A due date is the last day to pay, not the day the money moved: a card statement's "fecha límite de pago".
  'vence',
  'vencimiento',
  'limite',
])

/**
 * Words that make a later date something other than the day the money moves: a purchase's value date, money available
 * from a day, a payment that shows on the statement later, the first instalment of a purchase paid in parts. The money
 * moved when the push came, so a later date after one of them keeps the arrival day. An earlier one is still read.
 */
export const NOT_THE_DAY_WORDS: ReadonlySet<string> = new Set([
  'valor',
  'disponible',
  'available',
  'appear',
  'appears',
  'statement',
  'extracto',
  'primer',
  'primera',
  'first',
  'aplazado',
  'fraccionado',
])

/** Words that join the two days of a range: `entre el 24 y el 28`, `del 24 al 28`, `from 24 to 28`. */
export const RANGE_JOINERS: ReadonlySet<string> = new Set(['y', 'al', 'a', 'and', 'to', '-', '–'])

/**
 * Words before a `d/m` that make it a count rather than a day: `Cuota 2/12` is the second of twelve instalments.
 * `24/7` is an opening hours sign whatever comes before it.
 */
export const FRACTION_WORDS: ReadonlySet<string> = new Set([
  'cuota',
  'cuotas',
  'plazo',
  'plazos',
  'mensualidad',
  'instalment',
  'installment',
  'instalments',
  'installments',
])
export const ROUND_THE_CLOCK = '24/7'
