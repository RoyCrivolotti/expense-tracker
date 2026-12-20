/**
 * The lines a person sees when they start a ledger, sign in again or sign out, written out as they were approved. The other tests compare
 * with the same constants the app shows, so only this one fails when a word changes.
 */
import { describe, expect, it } from 'vitest'
import { NOT_SAVED } from '#src/data/apiClient.ts'
import * as account from '../settings/sessionWords'
import * as ledger from './newLedgerWords'
import { SIGN_IN_AGAIN, SIGN_IN_ENDED } from './signInEnded'
import { AGAIN_LOSES_FORM, AGAIN_WHY, NOT_NOW, OFFLINE, reasonLine } from './signInWords'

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

  it.each([
    [ledger.NEW_LEDGER, 'A new ledger'],
    [
      `${ledger.OTHER_ACCOUNT} ${ledger.WAY_BACK}`,
      'Already use Keel? This is a different account. Sign out, then sign in the way you did before.',
    ],
    [ledger.START, 'Start my ledger'],
    [ledger.STARTING, 'Starting…'],
    [
      ledger.TERMS_SENTENCE[0] + ledger.TERMS + ledger.TERMS_SENTENCE[1] + ledger.PRIVACY + ledger.TERMS_SENTENCE[2],
      'By starting, you accept the Terms of use and the Privacy policy.',
    ],
    [ledger.CANT_START, "Can't reach Keel. Check your connection and try again."],
    [ledger.START_FAILED, 'Something went wrong in Keel. Try again in a few minutes.'],
    [ledger.OFFLINE_START.join(' '), "You're offline. Connect to the internet to start your ledger or sign out."],
  ])('starting a ledger: %s', (shown, approved) => {
    expect(shown.replaceAll('’', "'")).toBe(approved)
  })

  it.each([
    [
      reasonLine('unused'),
      "Keel wasn't opened on this computer for 7 days, so you were signed out. Everything you saved is still in your account.",
    ],
    [
      reasonLine('copy-hidden'),
      "Keel wasn't opened on this computer for 7 days, so the copy saved here is hidden. Connect to the internet to continue.",
    ],
  ])('after 7 days on a computer: %s', (shown, approved) => {
    expect(shown.replaceAll('’', "'")).toBe(approved)
  })

  it.each([
    [account.signedInWith('google'), 'Signed in with Google'],
    [account.signedInWith('apple'), 'Signed in with Apple'],
    [account.APPLE_HIDES, "Apple didn't share an email address."],
    [account.SIGNED_IN_AS, 'Signed in as'],
    [account.SIGNED_IN, 'Signed in'],
    [account.SIGN_OUT, 'Sign out'],
    [account.SIGNING_OUT, 'Signing out…'],
    [account.STILL_SIGNED_IN, "You're still signed in: Keel couldn't be reached. Try again."],
    [account.OFFLINE_SIGN_OUT.join(' '), "You're offline. Connect to the internet to sign out."],
    [account.signedInOn(3), "You're signed in on 3 devices or browsers, this one included."],
    [account.signedInOn(1), "You're signed in only here."],
    [
      account.LAST_DAYS,
      'On a computer, Keel signs you out after 7 days without opening it and removes the copy saved here. Opening Keel starts the 7 days again.',
    ],
    [account.SIGN_OUT_EVERYWHERE, 'Sign out everywhere'],
    [account.EVERYWHERE_TITLE, 'Sign out everywhere?'],
    [
      account.EVERYWHERE_POINTS[0],
      "You're signed out on every device and browser, this one included, and notifications stop on all of them.",
    ],
    [account.EVERYWHERE_POINTS[1], 'Each one deletes its saved copy the next time it connects to the internet.'],
    [account.EVERYWHERE_POINTS[2], 'Nothing in your account is deleted, and you sign in the same way as before.'],
    [
      account.EVERYWHERE_CAPTURE,
      'Payments captured by your Shortcut keep coming in. To stop them, delete the key in Settings, Capture.',
    ],
    [account.CANCEL, 'Cancel'],
    [account.STILL_SIGNED_IN_EVERYWHERE, "You're still signed in everywhere: Keel couldn't be reached. Try again."],
  ])('signing out: %s', (shown, approved) => {
    expect(shown?.replaceAll('’', "'")).toBe(approved)
  })
})
