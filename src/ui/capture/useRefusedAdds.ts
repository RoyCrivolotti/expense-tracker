import { useCallback, useMemo, useState } from 'react'
import type { PossibleDuplicateError, RecommendationInfo } from '#src/data/recommendationsApi.ts'

/** The payment with the question its refused add raised. */
function askedInstead(
  rec: RecommendationInfo,
  error: PossibleDuplicateError | undefined,
): RecommendationInfo {
  if (!error) return rec
  const other = { entry: error.possibleMatch }
  return { ...rec, samePayment: { other, stays: 'other', why: 'entry', refused: error.saved } }
}

/**
 * The payments, with "Same payment?" about each the server has just refused to add for an entry it may already be, until
 * the next read brings its own questions.
 */
export function useRefusedAdds(
  listed: RecommendationInfo[] | null,
  loads: number,
) {
  const [errors, setErrors] = useState<ReadonlyMap<string, PossibleDuplicateError>>(new Map())
  const [seenLoads, setSeenLoads] = useState(loads)
  if (seenLoads !== loads) {
    setSeenLoads(loads)
    setErrors(new Map())
  }
  const refused = useCallback(
    (id: string, error: PossibleDuplicateError) => setErrors((held) => new Map(held).set(id, error)),
    [],
  )
  const items = useMemo(() => (listed ?? []).map((r) => askedInstead(r, errors.get(r.id))), [listed, errors])
  return { items, refused }
}
