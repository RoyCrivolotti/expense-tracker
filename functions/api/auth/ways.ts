import { devSignInOn } from '#functions/_shared/auth/devSignIn.ts'
import { configuredProviders } from '#functions/_shared/auth/providers/providerSettings.ts'
import { reviewSignInOn } from '#functions/_shared/auth/reviewSignIn.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { json } from '#functions/_shared/http.ts'

/**
 * `GET /api/auth/ways`: which ways to sign in this host offers, before anyone is signed in, so the page draws only
 * buttons that work. A provider is offered when every one of its settings is present, and none is while the counter of
 * sign-in starts has no key. `review` is Apple's reviewer's code, true only while one is set (`reviewSignIn.ts`). `test`
 * is the local test sign-in, never true on a deployed host. Nothing about any person, and nothing from the database, is
 * read.
 */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = (context) => {
  const counted = (context.env.SIGN_IN_RATE_KEY ?? '').trim() !== ''
  return json({
    providers: counted ? configuredProviders(context.env) : [],
    review: reviewSignInOn(context.env),
    test: devSignInOn(context.request, context.env),
  })
}
