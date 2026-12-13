// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appleSettings, configuredProviders, googleSettings } from './providerSettings'

const GOOGLE = {
  GOOGLE_CLIENT_ID: 'test-client.apps.example',
  GOOGLE_CLIENT_SECRET: ['test', 'client', 'secret', 'value'].join('-'),
}
const APPLE = {
  APPLE_SERVICES_ID: 'com.example.keel.web',
  APPLE_TEAM_ID: 'TESTTEAM01',
  APPLE_KEY_ID: 'TESTKEY001',
  APPLE_PRIVATE_KEY: ['test', 'private', 'key', 'text'].join('-'),
}

let logged: string[]

beforeEach(() => {
  logged = []
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

const caught = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return error as { status: number; message: string }
  }
  throw new Error('expected a throw')
}

describe('which providers are configured', () => {
  it('is both when every setting of each is set', () => {
    expect(configuredProviders({ ...GOOGLE, ...APPLE })).toEqual(['google', 'apple'])
  })

  it('is neither with nothing set, which is how every deployment starts', () => {
    expect(configuredProviders({})).toEqual([])
  })

  it.each(Object.keys({ ...GOOGLE, ...APPLE }))('leaves a provider out when %s is missing', (name) => {
    const env: Record<string, string> = { ...GOOGLE, ...APPLE }
    delete env[name]
    const expected = name.startsWith('GOOGLE_') ? ['apple'] : ['google']

    expect(configuredProviders(env)).toEqual(expected)
    expect(configuredProviders({ ...env, [name]: '  ' })).toEqual(expected)
  })
})

describe('Google settings', () => {
  it('are read, trimmed', () => {
    expect(googleSettings({ GOOGLE_CLIENT_ID: ' id ', GOOGLE_CLIENT_SECRET: ' secret ' })).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
    })
  })

  it.each(Object.keys(GOOGLE))('answer 503 naming %s when it is missing, never a value', (name) => {
    const error = caught(() => googleSettings({ ...GOOGLE, [name]: '' }))

    expect(error).toMatchObject({ status: 503 })
    expect(error.message).toContain(name)
    for (const value of Object.values(GOOGLE)) expect(error.message).not.toContain(value)
    expect(logged.join('\n')).toContain(name)
    for (const value of Object.values(GOOGLE)) expect(logged.join('\n')).not.toContain(value)
  })
})

describe('Apple settings', () => {
  it('are read, with the Services ID as the one accepted audience', () => {
    expect(appleSettings(APPLE)).toEqual({
      servicesId: APPLE.APPLE_SERVICES_ID,
      teamId: APPLE.APPLE_TEAM_ID,
      keyId: APPLE.APPLE_KEY_ID,
      privateKey: APPLE.APPLE_PRIVATE_KEY,
      audiences: [APPLE.APPLE_SERVICES_ID],
    })
  })

  it.each(Object.keys(APPLE))('answer 503 naming %s when it is missing, never a value', (name) => {
    const error = caught(() => appleSettings({ ...APPLE, [name]: undefined }))

    expect(error).toMatchObject({ status: 503 })
    expect(error.message).toContain(name)
    for (const value of Object.values(APPLE)) expect(error.message).not.toContain(value)
    expect(logged.join('\n')).toContain(name)
    for (const value of Object.values(APPLE)) expect(logged.join('\n')).not.toContain(value)
  })

  it('never falls back to Google, or Google to Apple', () => {
    expect(caught(() => appleSettings(GOOGLE))).toMatchObject({ status: 503 })
    expect(caught(() => googleSettings(APPLE))).toMatchObject({ status: 503 })
  })
})
