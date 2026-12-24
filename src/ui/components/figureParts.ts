import type { MoneyFormat } from '#src/engine/money.ts'

/** An amount cut into what is set large (sign and whole units) and what is set small (cents and symbol). */
export interface FigureParts {
  sign: string
  /** The symbol when it goes first ("$"), else empty. */
  symbolBefore: string
  whole: string
  /** The decimal mark and the cents (",00"), or empty for an amount written without them. */
  minor: string
  /** The symbol when it goes last, with its space (" €"), else empty. */
  symbolAfter: string
}

/**
 * Cuts an amount already written in the owner's format ("−131,00 €", "$1,234.56", "8,08M €", "3.200 €") into the
 * parts a figure sets at two sizes. Only digits after the last decimal mark are cents: in a short form such as
 * "8,08M €" the mark belongs to the number, so it is left whole. Text that is not in this shape ("—", "∞") comes
 * back as one whole part, so nothing is ever dropped: the parts always join to the text.
 */
export function figureParts(
  text: string,
  format: MoneyFormat,
): FigureParts {
  const signMatch = /^[-−+]/.exec(text)
  const sign = signMatch ? signMatch[0] : ''
  let body = text.slice(sign.length)
  let symbolBefore = ''
  let symbolAfter = ''
  if (format.symbolPosition === 'prefix' && body.startsWith(format.symbol)) {
    symbolBefore = format.symbol
    body = body.slice(format.symbol.length)
  } else if (format.symbolPosition === 'suffix' && body.endsWith(` ${format.symbol}`)) {
    symbolAfter = ` ${format.symbol}`
    body = body.slice(0, -symbolAfter.length)
  }
  const mark = body.lastIndexOf(format.decimalSeparator)
  const hasCents = mark !== -1 && /^\d+$/.test(body.slice(mark + format.decimalSeparator.length))
  return {
    sign,
    symbolBefore,
    whole: hasCents ? body.slice(0, mark) : body,
    minor: hasCents ? body.slice(mark) : '',
    symbolAfter,
  }
}
