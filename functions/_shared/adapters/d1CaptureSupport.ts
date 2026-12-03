/** D1 reports a change count on a write: 0 means the guard in the statement stopped it. */
export async function changed(
  db: D1Database,
  sql: string,
  ...params: Array<string | number | null>
): Promise<boolean> {
  const result = await db
    .prepare(sql)
    .bind(...params)
    .run()
  return (result.meta?.changes ?? 0) > 0
}

export async function rows<T>(
  db: D1Database,
  sql: string,
  ...params: Array<string | number | null>
): Promise<T[]> {
  return (
    await db
      .prepare(sql)
      .bind(...params)
      .all<T>()
  ).results
}

/** A database that has not had a capture migration yet: a read goes on as if the person had answered nothing. */
export const missingSchema = (error: unknown) => error instanceof Error && /no such (table|column)/i.test(error.message)
