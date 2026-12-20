import { takeProviderAnswer } from '#functions/_shared/auth/providerAnswer.ts'
import { signInFailed } from '#functions/_shared/auth/tripReturn.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'

/**
 * `GET /api/auth/google/callback?code=&state=`: Google sends the person back here. A field given twice is not an
 * answer, so it is refused before anything is read.
 */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const params = new URL(context.request.url).searchParams
  const field = (name: string) => params.getAll(name)
  if (['code', 'state', 'error'].some((name) => field(name).length > 1)) return signInFailed('failed')
  return takeProviderAnswer(context.request, context.env, 'google', {
    code: params.get('code'),
    state: params.get('state'),
    error: params.get('error'),
  })
}
