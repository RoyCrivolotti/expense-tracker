// @vitest-environment node
// One file removes people, `functions/_shared/auth/removeUser.ts`, because every rule about who may be removed is in
// it: a second one would skip them all. Staging alone has another way, in a reset that refuses production. The server,
// the Workers and the scripts are read as text, so these tests catch the plain cases, and SQL whose table is worked out
// when it runs has to be listed here with why it may be.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const REMOVER = 'functions/_shared/auth/removeUser.ts'
const CODE = /\.(ts|tsx|js|mjs|cjs|sql|sh)$/

/** Files that delete from `users` or `user_identities` and remove nobody, each with why. */
const REMOVES_NOBODY = new Map([
  ['functions/_shared/systemRestoreSql.ts', 'fills a new, empty database: clears what its migrations seeded'],
])

/** Files that delete from a table named when they run, each with which tables those are. */
const TABLE_FROM_A_VARIABLE = new Map([
  [REMOVER, 'the tables of a ledger, after the rules'],
  ['functions/_shared/leftBehind.ts', 'rows of people already removed, never `users` or `user_identities`'],
  ['scripts/gen-seed-sql.ts', 'ledger tables, in a file of SQL that replaces one owner’s ledger'],
  ['scripts/gen-demo-seed-sql.ts', 'ledger tables, in a file of SQL that replaces the demo owner’s ledger'],
  ['scripts/demo/sql.ts', 'empties the staging database for the demo ledger, refusing production'],
  [
    'scripts/demo/forgetPeople.ts',
    'removes people for real, sign-ins and all, but only from staging: the reset it is part of refuses production',
  ],
  ['scripts/scaling/cleanup.ts', 'ledger tables, for the owner a measurement made up'],
  [
    'scripts/rehearse-capture-move.ts',
    'capture tables and payments, for the one owner it makes up, never in production',
  ],
])

/** Who may call the two ways in. */
const CALLERS = new Map([
  [
    'removeAtOldAddress',
    ['functions/_shared/access/accessGroupService.ts', 'functions/_shared/access/accessService.ts'],
  ],
  [
    'removeUser',
    ['functions/_shared/sweep/sweepPerson.ts', 'functions/api/account/index.ts', 'scripts/remove-user.ts'],
  ],
])

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return /^(node_modules|dist|testing)$/.test(entry.name) ? [] : sourceFiles(path)
    return CODE.test(entry.name) && !/\.test\.\w+$/.test(entry.name) ? [path] : []
  })
}

const files = ['functions', 'workers', 'scripts', 'src', 'migrations'].flatMap(sourceFiles)
const textOf = (file: string) => readFileSync(join(ROOT, file), 'utf8')
const filesWhere = (test: (text: string) => boolean) => files.filter((file) => test(textOf(file)))

const DELETES = String.raw`\bDELETE\s+FROM\s+(?:(?:main|temp)\s*\.\s*)?["'\x60[]?`
const deletesPerson = (text: string) => new RegExp(`${DELETES}(users|user_identities)\\b`, 'i').test(text)
const deletesFromVariable = (text: string) => new RegExp(`${DELETES}\\$\\{`, 'i').test(text)
/** Everything an owner has in `transactions`, the table no other code empties for an owner. */
const deletesLedger = (text: string) =>
  new RegExp(
    `${DELETES}transactions["'\\x60\\]]?\\s+WHERE\\s+owner\\s*=\\s*[^\\s"'\\x60]+\\s*(?:["'\\x60;]|$)`,
    'im',
  ).test(text)

describe('removing a person', () => {
  it('reads the files it guards', () => {
    expect(files).toContain(REMOVER)
    expect(files).toContain('workers/backup-cron/src/index.ts')
    expect(deletesPerson(textOf(REMOVER))).toBe(true)
  })

  it('happens in one file: no other deletes a person or a sign-in', () => {
    expect(filesWhere(deletesPerson).filter((file) => file !== REMOVER && !REMOVES_NOBODY.has(file))).toEqual([])
  })

  it('cannot hide behind a table named when it runs', () => {
    expect(filesWhere(deletesFromVariable).filter((file) => !TABLE_FROM_A_VARIABLE.has(file))).toEqual([])
  })

  it('and no other file deletes the whole ledger of an owner', () => {
    expect(filesWhere(deletesLedger)).toEqual([])
  })

  it('keeps the deletion of a ledger without the rules to itself', () => {
    const exported = [...textOf(REMOVER).matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm)].map(
      (m) => m[1],
    )
    expect(exported).toEqual(['removeUser', 'removeAtOldAddress'])
  })

  it.each([...CALLERS])('%s is called only by the files listed here', (name, callers) => {
    const calling = filesWhere((text) => new RegExp(`\\b${name}\\(`).test(text)).filter((file) => file !== REMOVER)
    expect(calling).toEqual(callers)
  })
})

describe('what counts as deleting', () => {
  it('a person or a sign-in, however it is written', () => {
    for (const sql of [
      'DELETE FROM users WHERE id = ?',
      'delete\n  from user_identities where user_id = 1',
      'DELETE FROM "users"',
      'DELETE FROM main.users',
    ]) {
      expect(deletesPerson(sql), sql).toBe(true)
    }
    expect(deletesPerson('DELETE FROM users_archive; DELETE FROM user_group_grants')).toBe(false)
  })

  it('a whole ledger, and not one row of it', () => {
    expect(deletesLedger("'DELETE FROM transactions WHERE owner = ?'")).toBe(true)
    expect(deletesLedger('DELETE FROM transactions WHERE owner = ? AND id = ?')).toBe(false)
  })
})
