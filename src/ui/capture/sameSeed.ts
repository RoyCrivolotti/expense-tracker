import type { MoneyFormat } from '#src/engine/money.ts'
import type { SeedSame, SeedSameAnswered } from '../seedSame'
import { shortDayLabel } from '../format'
import type { ReviewCore } from './reviewContext'
import type { ReviewView } from './reviewFields'
import { signedAmount, weekdayDay } from './reviewFormat'
import { rowTitle } from './reviewRowText'
import { askedKey, type Asked } from './samePair'
import { itemNames, keepsLine } from './sameText'

/** How the review view asks and answers about one payment. */
export interface SameSteps {
  /** The question about a payment as the list has it now. */
  asked: (id: string) => Asked | null
  answer: (
    asked: Asked,
    same: boolean,
  ) => ReviewView | null
  refused: ReviewCore['refused']
  sent: (id: string) => Promise<void>
  format: MoneyFormat
}

/** The other item of a question, seen from the payment `id`. */
function otherOf(
  { goes, kept, entry }: Asked,
  id: string,
  format: MoneyFormat,
) {
  if (entry)
    return {
      name: entry.description,
      amount: signedAmount(
        { ...goes, amountCents: Math.abs(entry.amountCents ?? goes.amountCents ?? 0), reasons: [] },
        format,
      ),
      detail: `Already added, ${shortDayLabel(entry.date)}`,
    }
  const other = goes.rec.id === id ? kept : goes
  return {
    name: rowTitle(other).long,
    amount: signedAmount(other, format),
    detail: `${[weekdayDay(other.date), other.time].filter(Boolean).join(', ')}, also waiting`,
  }
}

/** The question of a queued form. `leave` takes the payment off the form and hands back what it shows next. */
export function sameSeed(
  id: string,
  watch: SeedSame['watch'],
  { asked, answer, refused, sent, format }: SameSteps,
  leave: (act: () => void) => SeedSameAnswered & { leaves: true },
): SeedSame {
  const refusedFor = (a: Asked) => a.goes.rec.samePayment?.refused !== undefined
  return {
    watch,
    key: () => {
      const now = asked(id)
      return now ? `${askedKey(now)}${refusedFor(now) ? ' refused' : ''}` : ''
    },
    ask: () => {
      const now = asked(id)
      return (
        now && {
          keeps: keepsLine(now),
          other: otherOf(now, id, format),
          items: itemNames(now),
          refused: refusedFor(now),
        }
      )
    },
    answer: (same) => {
      const now = asked(id)
      if (now && same && now.goes.rec.id === id) return leave(() => answer(now, true))
      const kept = now ? answer(now, same) : null
      return {
        leaves: false,
        named: kept && !kept.unnamed ? { description: kept.description, categoryId: kept.categoryId } : null,
      }
    },
    refused: (error) => refused(id, error),
    sent: () => sent(id),
  }
}
