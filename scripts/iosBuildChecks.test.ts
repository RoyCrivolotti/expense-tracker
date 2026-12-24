/**
 * The checks the iPhone app's build runs before anything else (the "Check the address" phase of
 * ios/Keel.xcodeproj), run here with the settings of each slip they are there to stop. Xcode hands a phase its build
 * settings as the environment, and so does each case here.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const project = readFileSync(new URL('../ios/Keel.xcodeproj/project.pbxproj', import.meta.url), 'utf8')
const quoted = /name = "Check the address";[\s\S]*?shellScript = ("(?:[^"\\]|\\.)*");/.exec(project)?.[1]
// The project file quotes a script with the same escapes as JSON: \n, \" and \\.
const script = JSON.parse(quoted ?? '""') as string

/** An archive for the App Store, as it should be set up. The names and the address are invented. */
const ARCHIVE = {
  CONFIGURATION: 'Release',
  ACTION: 'install',
  ENABLE_TESTABILITY: 'NO',
  KEEL_SCHEME: 'https',
  KEEL_HOST: 'keel.example.com',
  KEEL_PORT: '',
  KEEL_PRODUCT_IDS: 'org.invented.keel.monthly,org.invented.keel.yearly',
  KEEL_BUNDLE_ID: 'org.invented.keel',
  CODE_SIGN_ENTITLEMENTS: 'Keel.entitlements',
  SWIFT_ACTIVE_COMPILATION_CONDITIONS: '',
  OTHER_SWIFT_FLAGS: '',
}

/** An everyday build for the simulator, with the tracked settings. */
const SIMULATOR = {
  ...ARCHIVE,
  CONFIGURATION: 'Debug',
  ACTION: 'build',
  ENABLE_TESTABILITY: 'YES',
  KEEL_SCHEME: 'http',
  KEEL_HOST: 'localhost',
  KEEL_PORT: ':8790',
  KEEL_PRODUCT_IDS: 'test_monthly,test_yearly',
  KEEL_BUNDLE_ID: 'com.example.keel',
  CODE_SIGN_ENTITLEMENTS: '',
  SWIFT_ACTIVE_COMPILATION_CONDITIONS: 'DEBUG',
  OTHER_SWIFT_FLAGS: '-DDEBUG',
}

/** What the phase says when it stops the build, or null when the build goes on. */
function stops(settings: Record<string, string>): string | null {
  const run = spawnSync('/bin/sh', ['-c', script], { env: { PATH: process.env.PATH, ...settings }, encoding: 'utf8' })
  return run.status === 0 ? null : run.stdout.trim()
}

describe("the iPhone build's own checks", () => {
  it('were found in the project', () => {
    expect(script).toContain('KEEL_SCHEME')
  })

  it('let a plain Release archive and an everyday simulator build through', () => {
    expect(stops(ARCHIVE)).toBeNull()
    expect(stops(SIMULATOR)).toBeNull()
  })

  it.each([
    [
      'a Debug archive',
      { CONFIGURATION: 'Debug' },
      "error: an archive must use the Release configuration, not 'Debug'",
    ],
    [
      'Release under another name',
      { CONFIGURATION: 'AppStore' },
      "error: an archive must use the Release configuration, not 'AppStore'",
    ],
    [
      'DEBUG as a condition',
      { SWIFT_ACTIVE_COMPILATION_CONDITIONS: 'DEBUG' },
      'error: an archive must not have DEBUG in SWIFT_ACTIVE_COMPILATION_CONDITIONS',
    ],
    [
      'DEBUG among other conditions',
      { SWIFT_ACTIVE_COMPILATION_CONDITIONS: 'EXTRA DEBUG' },
      'error: an archive must not have DEBUG in SWIFT_ACTIVE_COMPILATION_CONDITIONS',
    ],
    ['-DDEBUG', { OTHER_SWIFT_FLAGS: '-DDEBUG' }, 'error: an archive must not have -DDEBUG in OTHER_SWIFT_FLAGS'],
    ['-D DEBUG', { OTHER_SWIFT_FLAGS: '-D DEBUG' }, 'error: an archive must not have -DDEBUG in OTHER_SWIFT_FLAGS'],
    [
      '-DDEBUG among other flags, quoted',
      { OTHER_SWIFT_FLAGS: '-Onone  "-DDEBUG"' },
      'error: an archive must not have -DDEBUG in OTHER_SWIFT_FLAGS',
    ],
  ])('stop %s', (_, slip, says) => {
    expect(stops({ ...ARCHIVE, ...slip })).toBe(says)
  })

  it('take only DEBUG itself for DEBUG', () => {
    expect(
      stops({ ...ARCHIVE, SWIFT_ACTIVE_COMPILATION_CONDITIONS: 'DEBUG_MENU', OTHER_SWIFT_FLAGS: '-DDEBUG_MENU' }),
    ).toBeNull()
  })
})

describe('the stand-in bundle id', () => {
  it.each(['com.example.keel', 'Com.Example.keel', 'COM.EXAMPLE.KEEL'])('stops a release build that has %s', (id) => {
    expect(stops({ ...ARCHIVE, KEEL_BUNDLE_ID: id })).toBe(
      `error: KEEL_BUNDLE_ID must be the app's own identifier in a release build, not '${id}'`,
    )
  })
})
