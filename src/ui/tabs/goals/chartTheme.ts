import { applySymbol, formatCents, type MoneyFormat } from '#src/engine/index.ts'

/** The minus goes in front of the whole amount, symbol included, as `formatCents` puts it. */
function withSign(
  cents: number,
  compact: string,
): string {
  return cents < 0 ? `-${compact}` : compact
}

/** A number printed by `toFixed`, with the decimal mark the owner's format uses: "8.2" is "8,2" beside "8.179.020 €". */
function withMark(
  fixed: string,
  format: MoneyFormat,
): string {
  return fixed.replace('.', format.decimalSeparator)
}

const THOUSAND_CENTS = 1_000_00
const MILLION_CENTS = 1_000_000_00

/**
 * `abs` in a unit, to `decimals` places. Rounded while still a count of the last place shown: 1,005,000 is
 * "1.01M", and `toFixed` on 1.005, which a float holds as slightly less, would write "1.00M".
 */
function inUnit(
  abs: number,
  unitCents: number,
  decimals: number,
): number {
  const scale = 10 ** decimals
  return Math.round((abs * scale) / unitCents) / scale
}

/** An amount as "340k" or "1.24M" in the owner's currency, with the places asked for, or in full below a thousand. */
function compact(
  cents: number,
  format: MoneyFormat,
  thousandDecimals: number,
  millionDecimals: number,
): string {
  // Infinity is larger than the millions threshold, so without this it took the
  // compact branch and rendered "InfinityM". formatCents already has the answer for
  // a non-finite amount, and an infinite FI target reaches here whenever a scenario's
  // withdrawal rate is zero.
  if (!Number.isFinite(cents)) return formatCents(cents, format)
  // By size, not by sign: a negative amount used to skip the compact forms and print in full,
  // which is wider than the axis' margin, so a tick such as -5M lost the start of its label.
  const abs = Math.abs(cents)
  if (abs < THOUSAND_CENTS) return formatCents(cents, format)
  const thousands = inUnit(abs, THOUSAND_CENTS, thousandDecimals)
  // 999,600 is "1.00M", not "1000k": the thousands round up into the next unit before they are printed.
  const body =
    thousands >= 1000
      ? `${inUnit(abs, MILLION_CENTS, millionDecimals).toFixed(millionDecimals)}M`
      : `${thousands.toFixed(thousandDecimals)}k`
  return withSign(cents, applySymbol(withMark(body, format), format))
}

/** Places in an amount of a million or more. With one, 1,040,000 and 1,000,000 are both "1.0M". */
const MILLION_DECIMALS = 2

/**
 * An amount to be read, short: 1.24M / 340k. Millions have two decimals on every screen, so an amount is never
 * more than 5,000 from what it says. An axis uses {@link formatMoneyAxis}, whose precision follows its ticks.
 */
export function formatMoneyShort(
  cents: number,
  format: MoneyFormat,
): string {
  return compact(cents, format, 0, MILLION_DECIMALS)
}

/**
 * Axis variant of {@link formatMoneyShort}: shows as many decimals as it takes to tell
 * ticks `stepCents` apart. A year of a plan spans a few percent of the balance, and
 * "1.0M" five times down the axis says nothing.
 */
export function formatMoneyAxis(
  cents: number,
  format: MoneyFormat,
  stepCents: number,
): string {
  const decimalsFor = (
    unit: number,
    floor: number,
    cap: number,
  ) => Math.min(cap, Math.max(floor, Math.ceil(-Math.log10(Math.max(stepCents, 1) / unit))))
  return compact(cents, format, decimalsFor(THOUSAND_CENTS, 0, 2), decimalsFor(MILLION_CENTS, 1, 3))
}

export function formatSignedMoneyShort(
  cents: number,
  format: MoneyFormat,
  /** How the amount itself is written, short unless told otherwise. */
  write: typeof formatMoneyShort = formatMoneyShort,
): string {
  const abs = write(Math.abs(cents), format)
  if (cents > 0) return `+${abs}`
  if (cents < 0) return `−${abs}`
  return abs
}
