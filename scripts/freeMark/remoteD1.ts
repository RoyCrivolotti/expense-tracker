/** The remote database through wrangler: a command at a time, and as much of D1 as the operator's scripts use on top. */
import { literal, type Value } from '#functions/_shared/sqlText.ts'
import { wranglerSaid } from '../check-schema-drift.mjs'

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
 * As much of `D1Database` as the server's reads and its removal of a person use, over wrangler, which takes no bound
 * values: each `?` becomes the value as quoted SQL text. `batch` sends its statements in one command, which Cloudflare
 * says it executes as a batch. A failure carries what wrangler said and not the command, which holds the statements.
 */
export function remoteD1(
  exec: Exec,
  database: string,
): D1Database {
  const prepare = (
    sql: string,
    values: Value[] = [],
  ) => {
    const text = () => {
      let next = 0
      return sql.replace(/\?/g, () => literal(values[next++]))
    }
    const rows = () => runSql(exec, database, text())
    return {
      text,
      bind: (...bound: Value[]) => prepare(sql, bound),
      first: () => Promise.resolve(rows()[0] ?? null),
      all: () => Promise.resolve({ results: rows() }),
    }
  }
  const batch = (statements: { text: () => string }[]) => {
    try {
      runSql(exec, database, statements.map((statement) => statement.text()).join(';\n'))
      return Promise.resolve([])
    } catch (error) {
      return Promise.reject(new Error(`the write failed${wranglerSaid(error)}`))
    }
  }
  return { prepare, batch } as unknown as D1Database
}
