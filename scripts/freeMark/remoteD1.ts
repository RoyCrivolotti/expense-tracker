/** The remote database through wrangler: one statement at a time, and the server's own reads on top of it. */
import { literal, type Value } from '#functions/_shared/sqlText.ts'

/** Runs a command and answers its stdout, as `execFileSync` does. */
export type Exec = (
  command: string,
  args: string[],
) => string

/** Runs one statement on the remote database and answers its rows. */
export function runSql(
  exec: Exec,
  database: string,
  sql: string,
): Record<string, unknown>[] {
  const out = exec('npx', ['wrangler', 'd1', 'execute', database, '--remote', '--json', '--command', sql])
  // wrangler can print a banner before the JSON.
  const [answer] = JSON.parse(out.slice(out.indexOf('['))) as { results: Record<string, unknown>[] }[]
  return answer.results
}

/**
 * As much of `D1Database` as the server's reads use, over wrangler, which takes no bound values: each `?` becomes the
 * value as quoted SQL text.
 */
export function remoteD1(
  exec: Exec,
  database: string,
): D1Database {
  const prepare = (
    sql: string,
    values: Value[] = [],
  ) => {
    const rows = () => {
      let next = 0
      return runSql(
        exec,
        database,
        sql.replace(/\?/g, () => literal(values[next++])),
      )
    }
    return {
      bind: (...bound: Value[]) => prepare(sql, bound),
      first: () => Promise.resolve(rows()[0] ?? null),
      all: () => Promise.resolve({ results: rows() }),
    }
  }
  return { prepare } as unknown as D1Database
}
