// @vitest-environment node
// The version of the terms kept with whoever starts a ledger, held to the page they accept, and the migration that adds
// its column to a database with people in it. Everyone is invented.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TERMS_VERSION } from '#src/domain/terms.ts'
import { applyMigration, migratedDatabase } from '#src/testing/sqliteD1.ts'

/** What `TERMS_VERSION` has to be for a terms page: `draft` while its date is still to be filled in. */
function versionOf(html: string): string {
  const date = /Last updated: (.+?)<\/p>/.exec(html)?.[1] ?? ''
  if (date.startsWith('<mark>')) return 'draft'
  const at = new Date(`${date} UTC`)
  return Number.isNaN(at.getTime()) ? `unreadable: ${date}` : at.toISOString().slice(0, 10)
}

describe('the version of the terms', () => {
  it('is the date on the terms page', () => {
    expect(TERMS_VERSION).toBe(versionOf(readFileSync(join(import.meta.dirname, '../public/terms.html'), 'utf8')))
  })

  it('is a date once the page has one, so that filling it in fails until the version is changed too', () => {
    expect(versionOf('<p class="quiet">Last updated: 3 February 2027</p>')).toBe('2027-02-03')
    expect(versionOf('<p class="quiet">Last updated: <mark>[To fill in]</mark></p>')).toBe('draft')
    expect(versionOf('<p>Nothing</p>')).toMatch(/^unreadable/)
  })
})

describe('0052_terms_version', () => {
  it('changes nobody, and says of nobody that they accepted anything', () => {
    const db = migratedDatabase('0051')
    db.exec(
      "INSERT INTO users (legacy_owner, email, free_reason, welcomed_at, created_at) VALUES ('ana@example.com', 'ana@example.com', 'founding', 'a', 'a')",
    )
    db.exec("INSERT INTO users (email, not_entitled_since, created_at) VALUES ('bo@example.com', 'b', 'b')")
    const before = db.prepare('SELECT * FROM users ORDER BY id').all()
    applyMigration(db, '0052_terms_version.sql')
    expect(db.prepare('SELECT * FROM users ORDER BY id').all()).toEqual(
      before.map((row) => ({ ...row, terms_version: null })),
    )
  })
})
