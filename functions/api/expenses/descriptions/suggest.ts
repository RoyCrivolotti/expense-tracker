import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { suggestDescriptions } from '#src/domain/application/descriptionSuggestService.ts'
import { parseDescriptionSuggest } from '#functions/_shared/descriptionSuggestParams.ts'
import { json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'

/**
 * Descriptions that start with `q` among the owner's rows booked in months before `before`, newest row of
 * each, in the browser's order (docs/API.md, "GET /descriptions/suggest"). Not cached, and not allowed
 * to be: a request is one prefix, the answer follows every write, and a shared cache would keep it.
 */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { repo, owner } = context.data
  try {
    const response = json(await suggestDescriptions(repo, owner, parseDescriptionSuggest(new URL(context.request.url))))
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    mapAppError(error)
  }
}
