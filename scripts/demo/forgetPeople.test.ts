// @vitest-environment node
/** `--forget-everyone-except`: the reset also removes every person but those named, and nothing of theirs stays. */
import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { OPERATOR, OTHERS, numberOf, production } from '#scripts/seedDev/testKit.ts'
import { forgetStatements, peopleToKeep } from './forgetPeople'
import { runReset } from './reset'
import { KEPT_TABLES } from './sql'
import { fakeWrangler, resetOptions, tableNames } from './testKit'

const FRIEND = OTHERS[0]
/** Someone of the app's own sign-in: no `legacy_owner`, a sign-in and a session. */
const NEW_KEPT = 'Newcomer@example.com'
const NEW_GONE = 'passer-by@example.com'

function addNewcomer(
  db: DatabaseSync,
  id: number,
  email: string | null,
): void {
  db.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, 't')").run(id, email)
  db.prepare(
    "INSERT INTO user_identities (provider, subject, user_id, handle, email, added_at, last_used_at) VALUES ('google', ?, ?, ?, ?, 't', 't')",
  ).run(`s${id}`, id, `h${id}`, email)
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, provider, surface, created_at, last_seen_at, idle_expires_at, expires_at) VALUES (?, ?, 'google', 'web', 't', 't', 't', 't')",
  ).run(`hash${id}`, id)
}

/** Seven carried-over people in every table, two newcomers, and one whose address is not known. */
function everybody(): DatabaseSync {
  const db = production()
  addNewcomer(db, 50_001, NEW_KEPT)
  addNewcomer(db, 50_002, NEW_GONE)
  addNewcomer(db, 50_003, null)
  db.prepare('UPDATE allowed_users SET granted_by = ? WHERE email = ?').run(NEW_GONE, FRIEND)
  // A subscription outlives the person it was tied to, who was removed.
  db.prepare('UPDATE apple_subscriptions SET user_id = NULL WHERE user_id = ?').run(numberOf('u_7'))
  return db
}

const keepOnly = peopleToKeep(`${FRIEND},${NEW_KEPT}`, OPERATOR)
const whole = (db: DatabaseSync) =>
  JSON.stringify(
    tableNames(db)
      .filter((t) => !t.startsWith('sqlite_'))
      .map((t) => db.prepare(`SELECT * FROM ${t}`).all()),
  )
const run = (
  db: DatabaseSync,
  over: Parameters<typeof resetOptions>[0] = {},
) => runReset(fakeWrangler(db), resetOptions({ owner: OPERATOR, migrations: [], keepOnly, ...over }))

describe('the reset that forgets everyone but the people named', () => {
  it('leaves no address, sign-in or session of anybody else in any table', () => {
    const db = everybody()
    run(db)

    const left = whole(db)
    for (const gone of [...OTHERS.filter((o) => o !== FRIEND && o.length > 5), NEW_GONE]) {
      // In capitals the operator's address is the operator's: the app reads one in lower case.
      if (gone.toLowerCase() === OPERATOR) continue
      expect(left, gone).not.toContain(`"${gone}"`)
      expect(left, gone).not.toContain(`\\"${gone}\\"`)
    }
    const users = db.prepare('SELECT id FROM users ORDER BY id').all() as { id: number }[]
    expect(users.map(({ id }) => id).sort()).toEqual(
      [numberOf(OPERATOR), numberOf(OPERATOR.toUpperCase()), numberOf(FRIEND), 50_001].sort(),
    )
    for (const table of ['user_identities', 'sessions', 'store_tokens', 'apple_subscriptions']) {
      const holders = db.prepare(`SELECT DISTINCT user_id AS id FROM ${table}`).all() as { id: number | null }[]
      for (const { id } of holders) expect(users, table).toContainEqual({ id })
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM sign_in_flows').get()).toEqual({ n: 0 })
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('keeps the sign-in of those it names, carried over or new', () => {
    const db = everybody()
    run(db)

    for (const id of [numberOf(OPERATOR), numberOf(FRIEND), 50_001]) {
      for (const table of ['user_identities', 'sessions']) {
        expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(id), table).toEqual({ n: 1 })
      }
    }
    expect(db.prepare('SELECT granted_by FROM allowed_users WHERE email = ?').get(FRIEND)).toEqual({ granted_by: null })
  })

  it('says how many rows go and names nobody, and removes nothing, without --replace-all-data', () => {
    const db = everybody()
    const before = whole(db)
    const lines: string[] = []
    run(db, { replace: false, log: (line) => lines.push(line) })

    expect(whole(db)).toBe(before)
    const said = lines.join('\n')
    expect(said).toMatch(/everyone but the 3 people to keep goes too.*\n {2}sessions +6\n/)
    expect(said).not.toContain('@')
  })

  it('touches nobody without the option', () => {
    const db = everybody()
    const people = KEPT_TABLES.filter((t) => t !== 'sqlite_sequence')
    const before = people.map((t) => db.prepare(`SELECT * FROM ${t}`).all())
    run(db, { keepOnly: undefined })

    expect(people.map((t) => db.prepare(`SELECT * FROM ${t}`).all())).toEqual(before)
  })

  it('asks nothing of a table the database does not have', () => {
    expect(forgetStatements(['users', '_migrations'], ['a@example.com']).filter((sql) => /^DELETE/.test(sql))).toEqual([
      "DELETE FROM users WHERE NOT (lower(coalesce(legacy_owner, email, '')) IN ('a@example.com'))",
    ])
  })
})

describe('the people to keep', () => {
  it('are those named and always the owner, each once, in lower case', () => {
    expect(peopleToKeep(' Demo@Example.com ,you@example.com', 'you@example.com')).toEqual([
      'you@example.com',
      'demo@example.com',
    ])
  })

  it.each(['demo', 'a@example.com b@example.com', 'a@example.com,', ''])('cannot be "%s"', (value) => {
    expect(() => peopleToKeep(value, 'you@example.com')).toThrow(/comma between/)
  })
})
