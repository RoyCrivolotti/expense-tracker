/** The requests that add a payment, make a plan or take either away, as this page and an older one send them. */
import type { PaymentWithPlan, PlanForPayment } from '#src/domain/data/planForPayment.ts'
import { REQUEST_KEY_HEADER } from '#src/domain/data/requestKey.ts'
import type { Transaction } from '#src/domain/types.ts'
import {
  onRequestDelete as deletePlan,
  onRequestPatch as patchPlan,
} from '#functions/api/expenses/installment-plans/[id].ts'
import { onRequestPost as postPlan } from '#functions/api/expenses/installment-plans/index.ts'
import { onRequestDelete as deleteOne, onRequestPatch as patchOne } from '#functions/api/expenses/transactions/[id].ts'
import { onRequestDelete as deleteMany } from '#functions/api/expenses/transactions/bulk.ts'
import { onRequestPost as postPlanOfPayment } from '#functions/api/expenses/transactions/[id]/plan.ts'
import { onRequestPost as postOne } from '#functions/api/expenses/transactions/index.ts'
import { onRequestPost as postWithPlan } from '#functions/api/expenses/transactions/with-plan.ts'
import { OWNER, type World } from './expenseWorld'

export function requestsOf(world: World) {
  const ask = (
    id: number,
    body: unknown,
    headers: Record<string, string>,
    email = OWNER,
  ) => world.call(postPlanOfPayment, { method: 'POST', params: { id: `${id}` }, body, email, headers })

  return {
    save: async (row: object) => (await world.call(postOne, { method: 'POST', body: row })).json<Transaction>(),
    send: (
      id: number,
      body: unknown,
      key: string,
      email?: string,
    ) => ask(id, body, { [REQUEST_KEY_HEADER]: key }, email),
    sendWithoutKey: (
      id: number,
      body: unknown,
    ) => ask(id, body, {}),
    /** A new payment and its plan, in one request. */
    add: (
      body: unknown,
      key: string,
      email = OWNER,
    ) => world.call(postWithPlan, { method: 'POST', body, email, headers: { [REQUEST_KEY_HEADER]: key } }),
    addWithoutKey: (body: unknown) => world.call(postWithPlan, { method: 'POST', body }),
    /** The payment alone, as an older page sends it once it has made the plan, under the same key. */
    addToPlan: (
      { payment, plan }: PaymentWithPlan,
      planId: number,
      key: string,
    ) =>
      world.call(postOne, {
        method: 'POST',
        body: { ...payment, planId, installmentIndex: plan.startInstallmentIndex },
        headers: { [REQUEST_KEY_HEADER]: key },
      }),
    /** The plan alone, as a page that is older than the one request sends it before its edit. */
    makePlan: (
      body: Pick<PlanForPayment, 'plan'>,
      key: string,
      email = OWNER,
    ) => world.call(postPlan, { method: 'POST', body: body.plan, email, headers: { [REQUEST_KEY_HEADER]: key } }),
    edit: (
      id: number,
      body: object,
      email = OWNER,
    ) => world.call(patchOne, { method: 'PATCH', params: { id: `${id}` }, body, email }),
    drop: (
      id: number,
      email = OWNER,
    ) => world.call(deleteOne, { method: 'DELETE', params: { id: `${id}` }, email }),
    dropMany: (
      ids: number[],
      email = OWNER,
    ) => world.call(deleteMany, { method: 'DELETE', body: { ids }, email }),
    editPlan: (
      id: number,
      body: object,
    ) => world.call(patchPlan, { method: 'PATCH', params: { id: `${id}` }, body }),
    dropPlan: (id: number) => world.call(deletePlan, { method: 'DELETE', params: { id: `${id}` } }),
  }
}
