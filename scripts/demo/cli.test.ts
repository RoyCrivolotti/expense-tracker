// @vitest-environment node
/** The demo commands' shared pieces: arguments, the owner from config, migration names and today. */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { configuredOwner, migrationNames, parseArgs, readOwner, stringArg, todayUtc } from './cli'

function rootWith(access?: unknown): string {
  const root = mkdtempSync(join(tmpdir(), 'demo-cli-'))
  mkdirSync(join(root, 'config'))
  if (access !== undefined) writeFileSync(join(root, 'config/access.json'), JSON.stringify(access))
  return root
}

describe('the demo commands', () => {
  it('read --name value pairs and bare flags, and refuse anything else', () => {
    const spec = { values: ['today', 'out'], flags: ['replace-all-data'] }
    const args = parseArgs(['--today', '2026-12-07', '--replace-all-data', '--out', 'x.sql'], spec)
    expect(stringArg(args, 'today')).toBe('2026-12-07')
    expect(args.get('replace-all-data')).toBe(true)
    expect(stringArg(args, 'missing')).toBeUndefined()
    expect(() => stringArg(args, 'replace-all-data')).toThrow(/needs a value/)
    expect(() => parseArgs(['stray'], spec)).toThrow(/Unexpected/)
    expect(() => parseArgs(['--todya', '2026-12-07'], spec)).toThrow(/Unknown option "--todya"/)
    expect(() => parseArgs(['--today'], spec)).toThrow(/needs a value/)
    expect(() => parseArgs(['--today', '--out', 'x'], spec)).toThrow(/needs a value/)
    expect(() => parseArgs(['--replace-all-data', 'yes'], spec)).toThrow(/takes no value/)
    expect(() => parseArgs(['--replace-all-data=true'], spec)).toThrow(/Unknown option/)
  })

  it('take the owner from DEMO_OWNER, else from config/access.json, in lower case', () => {
    expect(readOwner({ DEMO_OWNER: ' Someone@Example.com ' }, rootWith())).toBe('someone@example.com')
    expect(readOwner({}, rootWith({ ownerEmail: 'You@Example.com' }))).toBe('you@example.com')
    expect(() => readOwner({}, rootWith())).toThrow(/config\/access.json/)
    expect(() => readOwner({}, rootWith({ ownerEmail: '' }))).toThrow(/no ownerEmail/)
  })

  it('take the operator from config/access.json alone, so no environment variable can name somebody else', () => {
    vi.stubEnv('DEMO_OWNER', 'someone@example.com')
    expect(configuredOwner(rootWith({ ownerEmail: ' You@Example.com ' }))).toBe('you@example.com')
    expect(() => configuredOwner(rootWith())).toThrow(/access.example.json/)
    vi.unstubAllEnvs()
  })

  it('name migrations as _migrations records them, and today as the server reads it', () => {
    const names = migrationNames()
    expect(names[0]).toBe('0001_init')
    expect(names.every((n) => !n.endsWith('.sql'))).toBe(true)
    expect(todayUtc(new Date('2026-12-07T23:30:00Z'))).toBe('2026-12-07')
  })
})
