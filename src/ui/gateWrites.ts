import { notSubscribed } from '#src/data/apiClient.ts'
import type { ExpenseActions } from './actions'
import { askForPlans } from './subscription/plansAsk'

/** What the person opens, and the one call that writes nothing: neither needs a subscription. */
const OPENS_ONLY = new Set<keyof ExpenseActions>(['onEdit', 'statementMarked'])
/** What opens a form to add something: the form comes once she may write. */
const ADDS = new Set<keyof ExpenseActions>(['onAdd', 'onDuplicate'])

/**
 * The actions of an account that may read and not write: everything is there to press, and what would change the ledger
 * brings up the plans first (`askForPlans`). Adding opens its form once she may write; a change goes through once she
 * may, and is refused as the server would refuse it (a 402, said once by the subscription's line) when she does not.
 * A payment opens as ever, to read: its Save is what asks.
 */
export function gateWrites(actions: ExpenseActions): ExpenseActions {
  const gated = Object.entries(actions).map(([key, act]: [string, unknown]): [string, unknown] => {
    const name = key as keyof ExpenseActions
    if (typeof act !== 'function' || OPENS_ONLY.has(name)) return [key, act]
    const run = act as (...args: unknown[]) => unknown
    if (ADDS.has(name))
      return [
        key,
        (...args: unknown[]) =>
          void askForPlans('open').then((may) => {
            if (may) run(...args)
          }),
      ]
    return [
      key,
      async (...args: unknown[]) => {
        if (await askForPlans('change')) return run(...args)
        throw notSubscribed()
      },
    ]
  })
  return Object.fromEntries(gated) as unknown as ExpenseActions
}
