import { vi } from 'vitest'

type Batch = D1Database['batch']

/**
 * Runs `around` in place of each batch that saves rows under a request key, and leaves every other batch alone. `run`
 * runs the batch, or the statements it is given in its place.
 */
export function aroundSavingBatches(
  d1: D1Database,
  around: (
    run: (instead?: D1PreparedStatement[]) => ReturnType<Batch>,
    statements: D1PreparedStatement[],
  ) => ReturnType<Batch>,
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
    guards.has(statements[0]!) ? around((instead = statements) => batch(instead), statements) : batch(statements),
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

/**
 * Has the next saving batch fail once `after` of its statements have run, and leaves later ones alone. Returns how many
 * statements it had.
 */
export function stopSavingAfter(
  d1: D1Database,
  after: number,
): () => number {
  let had = 0
  const failing = [d1.prepare("SELECT json('{')")]
  aroundSavingBatches(d1, (run, statements) => {
    had = statements.length
    return run([...statements.slice(0, after), ...failing.splice(0), ...statements.slice(after)])
  })
  return () => had
}

/** Runs `act` once, right before the next statement that `sql` matches reads or writes. */
export function beforeStatement(
  d1: D1Database,
  sql: RegExp,
  act: () => Promise<unknown>,
): void {
  const acts = [act]
  const first = async () => {
    for (const now of acts.splice(0)) await now()
  }
  const prepare = d1.prepare.bind(d1)
  vi.spyOn(d1, 'prepare').mockImplementation((text) => {
    const statement = prepare(text)
    if (!sql.test(text)) return statement
    const bind = statement.bind.bind(statement)
    statement.bind = (...values) => {
      const bound = bind(...values)
      const one = bound.first.bind(bound) as () => Promise<never>
      const all = bound.all.bind(bound) as () => Promise<never>
      bound.first = () => first().then(one)
      bound.all = () => first().then(all)
      return bound
    }
    return statement
  })
}
