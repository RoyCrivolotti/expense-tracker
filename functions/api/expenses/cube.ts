import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { cubeRange, readMonthCube } from '#src/domain/application/ledgerPartsService.ts'
import { monthRangeParams } from '#functions/_shared/ledgerPartParams.ts'
import { servePart } from '#functions/_shared/ledgerPartResponse.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'

/**
 * The per-month sums of the unpinned rows in a range of budget months: `?from=YYYY-MM&to=YYYY-MM`, both
 * inclusive. A cell is what `buildCells` makes of the rows (see docs/API.md).
 */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { repo, owner } = context.data
  try {
    const range = cubeRange(monthRangeParams(new URL(context.request.url)))
    return await servePart({
      db: context.env.DB,
      owner,
      request: context.request,
      part: 'cube',
      scope: `${range.from}..${range.to}`,
      read: () => readMonthCube(repo, owner, range),
    })
  } catch (error) {
    mapAppError(error)
  }
}
