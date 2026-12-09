import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import {
  formatCursor,
  listRecommendations,
  parseCursor,
  parsePageLimit,
} from '#src/domain/application/recommendationService.ts'
import { json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'

/** The signed-in person's open recommendations, newest day first, a page at a time. */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  try {
    const url = new URL(context.request.url)
    const page = await listRecommendations(
      createD1CaptureRepository(context.env),
      context.data.owner,
      parsePageLimit(url.searchParams.get('limit')),
      parseCursor(url.searchParams.get('after')),
      new Date(),
    )
    return json({
      recommendations: page.recommendations,
      next: page.next ? formatCursor(page.next) : null,
      openCount: page.openCount,
      dueCount: page.dueCount,
    })
  } catch (error) {
    mapAppError(error)
  }
}
