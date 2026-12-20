import { takeProviderAnswer } from '#functions/_shared/auth/providerAnswer.ts'
import { signInFailed } from '#functions/_shared/auth/tripReturn.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { readCappedText } from '#functions/_shared/http.ts'

/** Apple's form holds a code, the state, and at most an ID token and a name: far less than this. */
const MAX_FORM_BYTES = 16 * 1024

function isForm(contentType: string | null): boolean {
  return (contentType ?? '').split(';', 1)[0]?.trim().toLowerCase() === 'application/x-www-form-urlencoded'
}

/**
 * `POST /api/auth/apple/callback`: Apple sends the person back by posting a form from its own site, the one route
 * exempt from the rule that a write is same-origin JSON (`requestHygiene.ts`). The `code`, `state` and `error` fields
 * are read; the `id_token` and `user` fields Apple also posts are not, since the ID token that counts is the one the
 * server gets from Apple's token endpoint itself.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request } = context
  if (!isForm(request.headers.get('content-type'))) return signInFailed('failed')
  let params: URLSearchParams
  try {
    params = new URLSearchParams(await readCappedText(request, MAX_FORM_BYTES))
  } catch {
    return signInFailed('failed')
  }
  if (['code', 'state', 'error'].some((name) => params.getAll(name).length > 1)) return signInFailed('failed')
  return takeProviderAnswer(request, context.env, 'apple', {
    code: params.get('code'),
    state: params.get('state'),
    error: params.get('error'),
  })
}
