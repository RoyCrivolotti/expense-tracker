/** SQL written as text, for the restore scripts a person reads before applying them. */
export type Value = string | number | null

/** A value the database works out when the statement runs, written as it is. */
export interface Expression {
  sql: string
}

/** What the dataset holds as true or false, null or nothing, or a list, as its column stores it. */
export const bit = (flag: unknown): number => (flag ? 1 : 0)
export const orNull = (value: unknown): Value => (value === undefined || value === null ? null : (value as Value))
export const json = (value: unknown): string => JSON.stringify(value ?? [])

/** SQL text for a value. Strings are quoted with their quotes doubled; nothing is ever spliced in unquoted. */
export function literal(value: Value): string {
  if (value === null) return 'NULL'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Cannot restore the number ${String(value)}`)
    return String(value)
  }
  if (value.includes('\u0000')) throw new Error('Cannot restore text that holds a NUL character')
  return `'${value.replaceAll("'", "''")}'`
}

export function insert(
  table: string,
  row: Record<string, Value | Expression>,
): string {
  const columns = Object.keys(row)
  const values = columns.map((c) => {
    const value = row[c] as Value | Expression
    return typeof value === 'object' && value !== null ? value.sql : literal(value)
  })
  return `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${values.join(', ')})`
}
