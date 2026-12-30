import { vi } from 'vitest'

type Batch = D1Database['batch']

/** Runs `around` in place of each batch that saves rows under a request key, and leaves every other batch alone. */
export function aroundSavingBatches(
  d1: D1Database,
  around: (run: () => ReturnType<Batch>) => ReturnType<Batch>,
): void {
  const guards = new Set<D1PreparedStatement>()
  const prepare = d1.prepare.bind(d1)
  vi.spyOn(d1, 'prepare').mockImplementation((sql) => {
    const statement = prepare(sql)
    if (!/^SELECT CASE WHEN NOT EXISTS .*request_key/.test(sql)) return statement
    const bind = statement.bind.bind(statement)
    statement.bind = (...values) => {
      const bound = bind(...values)
      guards.add(bound)
      return bound
    }
    return statement
  })
  const batch = d1.batch.bind(d1)
  vi.spyOn(d1, 'batch').mockImplementation((statements: D1PreparedStatement[]) =>
    guards.has(statements[0]!) ? around(() => batch(statements)) : batch(statements),
  )
}

/**
 * Holds every saving batch until `times` of them have come, so that all have looked the key up and found none. Returns
 * how many came.
 */
export function meetBeforeSaving(
  d1: D1Database,
  times: number,
): () => number {
  let waiting = 0
  let open = () => {}
  const all = new Promise<void>((resolve) => (open = resolve))
  aroundSavingBatches(d1, async (run) => {
    waiting += 1
    if (waiting === times) open()
    await all
    return run()
  })
  return () => waiting
}
