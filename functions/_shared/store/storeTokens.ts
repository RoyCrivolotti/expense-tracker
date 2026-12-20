/**
 * The tags a person's purchases carry. The app hands one to Apple as `appAccountToken` with each purchase, and Apple
 * gives it back in every answer about it, which is how a purchase names the Keel person who made it. A tag is a
 * random UUID (`crypto.randomUUID()`, lowercase, as `store_tokens.token` holds it), never derived from anything about
 * the person, so nobody can work out another person's tag.
 */

/**
 * The person's newest tag, made on their first ask. The insert and the read are one batch, and the insert adds a tag
 * only for a person who has none, so two first asks at once get the same one.
 */
export async function newestStoreToken(
  db: D1Database,
  userId: number,
  now: Date,
): Promise<string> {
  const [, newest] = await db.batch<{ token: string }>([
    db
      .prepare(
        `INSERT INTO store_tokens (token, user_id, created_at)
         SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?2)
           AND NOT EXISTS (SELECT 1 FROM store_tokens WHERE user_id = ?2)`,
      )
      .bind(crypto.randomUUID(), userId, now.toISOString()),
    db
      .prepare('SELECT token FROM store_tokens WHERE user_id = ? ORDER BY created_at DESC, token DESC LIMIT 1')
      .bind(userId),
  ])
  const token = newest?.results[0]?.token
  if (token === undefined) throw new Error(`store token: person ${userId} has no row`)
  return token
}

/**
 * The person whose tag `tag` is, if that tag is in a row of `store_tokens` and its person still has a `users` row;
 * null for no tag, a tag nobody holds, or the tag of someone removed. Apple's copy is lowercased first, since the
 * table holds tags lowercase and compares them exactly.
 */
export async function personOfTag(
  db: D1Database,
  tag: string | null,
): Promise<number | null> {
  if (tag === null) return null
  const row = await db
    .prepare('SELECT t.user_id FROM store_tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ?')
    .bind(tag.toLowerCase())
    .first<{ user_id: number }>()
  return row?.user_id ?? null
}

/** Every tag the person has had, lowercase as the table holds them. */
export async function tagsOf(
  db: D1Database,
  userId: number,
): Promise<ReadonlySet<string>> {
  const { results } = await db
    .prepare('SELECT token FROM store_tokens WHERE user_id = ?')
    .bind(userId)
    .all<{ token: string }>()
  return new Set(results.map((row) => row.token))
}
