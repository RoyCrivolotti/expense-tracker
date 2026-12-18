/**
 * The lines a person sees when they sign in again, written out as they were approved. The other tests compare
 * with the same constants the app shows, so only this one fails when a word changes.
 */
import { describe, expect, it } from 'vitest'
import { NOT_SAVED } from '#src/data/apiClient.ts'
import { SIGN_IN_AGAIN, SIGN_IN_ENDED } from './signInEnded'
import { AGAIN_LOSES_FORM, AGAIN_WHY, NOT_NOW, OFFLINE } from './signInWords'

describe('the approved lines', () => {
  it.each([
    [SIGN_IN_ENDED.replace('\n', ' '), 'Your sign-in has ended. Showing saved data.'],
    [SIGN_IN_AGAIN, 'Sign in again'],
    [AGAIN_WHY, "You're looking at data saved on this device. Sign in to update it and make changes."],
    [AGAIN_LOSES_FORM, 'Signing in reloads Keel, and what you typed in the open form will be lost.'],
    [NOT_NOW, 'Not now'],
    [NOT_SAVED, 'Not saved: your sign-in has ended.'],
    [OFFLINE, "You're offline. Connect to the internet to sign in."],
  ])('signing in again: %s', (shown, approved) => {
    expect(shown.replaceAll('’', "'")).toBe(approved)
  })
})
