import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { readMonthRows, rowsRange } from '#src/domain/application/ledgerPartsService.ts'
import { monthRangeParams } from '#functions/_shared/ledgerPartParams.ts'
import { servePart } from '#functions/_shared/ledgerPartResponse.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'

/** Every row of a range of budget months, newest first: `?from=YYYY-MM&to=YYYY-MM`, both inclusive. */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { repo, owner } = context.data
  try {
    // Checked before anything is read, so a bad range costs no query.
    const range = rowsRange(monthRangeParams(new URL(context.request.url)))
    return await servePart({
      db: context.env.DB,
      owner,
      request: context.request,
      part: 'months',
      scope: `${range.from}..${range.to}`,
      read: () => readMonthRows(repo, owner, range),
    })
  } catch (error) {
    mapAppError(error)
  }
}
