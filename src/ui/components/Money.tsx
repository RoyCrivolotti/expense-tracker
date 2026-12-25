import { formatCents } from '#src/engine/money.ts'
import type { TxnType } from '#src/types.ts'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { figureParts, type FigureParts } from './figureParts'
import styles from './Money.module.css'

/** Money in is green; everything else is the text colour. A refund or an investment is named by a word beside it
    where the kind matters, not by a colour of its own. */
const COLOR_BY_TYPE: Record<TxnType, string> = {
  income: 'var(--exp-income)',
  refund: 'var(--color-text)',
  investment: 'var(--color-text)',
  expense: 'var(--color-text)',
}

interface MoneyProps {
  cents: number
  /** Colour + sign convention by transaction type. */
  type?: TxnType | undefined
  /** Force a leading sign even for neutral values. */
  signed?: boolean | undefined
  /**
   * A figure that stands alone rather than in a column: the font's own digit widths, with the cents and the
   * currency sign smaller. Leave it off wherever amounts sit under one another or change under a finger,
   * where equal-width digits keep them lined up and still.
   */
  figure?: boolean | undefined
  className?: string | undefined
}

function signFor(
  cents: number,
  type?: TxnType,
  signed?: boolean,
): string {
  if (cents === 0) return ''
  if (type === 'income') return '+'
  if (type === 'expense') return '−'
  // A negative investment is money back out of the portfolio, so it reads as a credit.
  if (type === 'investment') return cents < 0 ? '+' : '−'
  if (type === 'refund') return cents >= 0 ? '+' : '−'
  if (signed) return cents >= 0 ? '+' : '−'
  return ''
}

/**
 * The parts drawn as one run of text, so copying it or reading it aloud gives the whole amount. The minus and the
 * whole units carry the size; a currency sign before the number is small, and so are the cents and a sign after it.
 */
function FigureRun({ parts }: { parts: FigureParts }) {
  const tail = `${parts.minor}${parts.symbolAfter}`
  return (
    <>
      {parts.sign}
      {parts.symbolBefore && <span className={styles.minor}>{parts.symbolBefore}</span>}
      {parts.whole}
      {tail && <span className={styles.minor}>{tail}</span>}
    </>
  )
}

/**
 * An amount that is already text (a short form like "8,08M €" or whole units like "3.200 €"), set as a figure.
 * `steady` keeps equal-width digits for a figure that changes while a control is dragged, so it does not jitter.
 */
export function FigureText({
  text,
  steady = false,
  className,
}: {
  text: string
  steady?: boolean | undefined
  className?: string | undefined
}) {
  const format = useMoneyFormat()
  return (
    <span className={`${steady ? styles.money : styles.figure} ${className ?? ''}`}>
      <FigureRun parts={figureParts(text, format)} />
    </span>
  )
}

export function Money({ cents, type, signed, figure, className }: MoneyProps) {
  const format = useMoneyFormat()
  const color = type ? COLOR_BY_TYPE[type] : undefined
  const sign = signFor(cents, type, signed)
  const magnitude = formatCents(Math.abs(cents), format)
  return (
    <span
      className={`${figure ? styles.figure : styles.money} ${className ?? ''}`}
      style={color ? { color } : undefined}
    >
      {figure ? (
        <FigureRun parts={{ ...figureParts(magnitude, format), sign }} />
      ) : (
        <>
          {sign}
          {magnitude}
        </>
      )}
    </span>
  )
}
