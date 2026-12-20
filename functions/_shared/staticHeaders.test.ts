// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Pages reads this file from the build; it is not served, so the only way to know it is right is to read it. */
const text = readFileSync(join(import.meta.dirname, '..', '..', 'public', '_headers'), 'utf8')
const rules = text
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'))

describe('public/_headers', () => {
  it('applies one set of headers to every static file', () => {
    expect(rules[0]).toBe('/*')
    expect(
      rules
        .slice(1)
        .map((rule) => rule.split(':')[0])
        .sort(),
    ).toEqual(['Content-Security-Policy', 'Referrer-Policy', 'X-Content-Type-Options', 'X-Frame-Options'])
    expect(rules).toContain('Referrer-Policy: same-origin')
    expect(rules).toContain('X-Content-Type-Options: nosniff')
    expect(rules).toContain('X-Frame-Options: DENY')
  })

  it('indents every header under its path, as Pages reads it', () => {
    const lines = text.split('\n').filter((line) => line !== '' && !line.startsWith('#'))
    expect(lines[0]).toBe('/*')
    for (const line of lines.slice(1)) expect(line).toMatch(/^ {2}\S/)
  })
})
