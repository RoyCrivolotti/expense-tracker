/**
 * The lines a person sees when they start a ledger, sign in again, sign out or delete their account, written out as they
 * were approved. The other tests compare
 * with the same constants the app shows, so only this one fails when a word changes.
 */
import { describe, expect, it } from 'vitest'
import { NOT_SAVED } from '#src/data/apiClient.ts'
import * as deleting from '../settings/deleteWords'
import * as account from '../settings/sessionWords'
import * as ledger from './newLedgerWords'
import { SIGN_IN_AGAIN, SIGN_IN_ENDED } from './signInEnded'
import { AGAIN_LOSES_FORM, AGAIN_WHY, NOT_NOW, OFFLINE, reasonLine } from './signInWords'

/** Noon on the day, wherever the run is: the lines give the phone's own day of the renewal. */
const RENEWS = new Date(2027, 0, 12, 12).toISOString()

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
    [
      ledger.monthLine({ state: 'none' }) ?? '',
      "Your ledger starts empty. The first month is free, and you don't need a subscription for it.",
    ],
    [
      ledger.monthLine({ state: 'over', began: '2026-12-20T12:00:00.000Z', ends: '2027-01-20T12:00:00.000Z' }) ?? '',
      'Your free month ended on 20 January 2027. To add anything from now on, you need a subscription.',
    ],
    [
      ledger.monthLine({ state: 'running', began: '2026-12-20T12:00:00.000Z', ends: '2027-01-20T12:00:00.000Z' }) ?? '',
      'You deleted your account, but your free month runs until 20 January 2027. You can use Keel again until then.',
    ],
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
    [account.OFFLINE_SIGN_OUT.join(' '), "You're offline. Connect to the internet to sign out or delete your account."],
    [account.ENDED_ACCOUNT.join(' '), 'Your sign-in has ended. Sign in again to delete your account.'],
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

  it.each([
    [deleting.DELETE_ACCOUNT, 'Delete account'],
    [deleting.DELETES, 'Deletes your account and everything you saved in Keel. First you see what that means.'],
    [
      deleting.DELETES_RENEWING,
      "Deletes your account and everything you saved in Keel. It doesn't cancel your subscription: only you can, with Apple.",
    ],
    [deleting.CARRIED_OVER, "This account came from Keel's old address, so it can't be deleted here."],
    [deleting.SUBSCRIPTION_TITLE, 'First, your subscription'],
    [
      deleting.renewsLine(RENEWS),
      "Deleting your account doesn't cancel your subscription. Only you can, with Apple. If you don't, Apple charges you again on 12 January 2027.",
    ],
    [deleting.renewsLine(null), "Deleting your account doesn't cancel your subscription. Only you can, with Apple."],
    [
      deleting.PAYMENT_FAILED,
      'Apple is still trying to take a payment for your subscription. Cancel it with Apple first, or you may still be charged.',
    ],
    [
      deleting.CANT_CHECK,
      "Keel can't check your subscription right now. If you have one, cancel it with Apple first: deleting your account doesn't cancel it.",
    ],
    [deleting.MANAGE, 'Manage subscription'],
    [deleting.WITHOUT_CANCELLING, 'Continue without cancelling'],
    [deleting.BACK_CANCELLED, "Your subscription is cancelled, so Apple won't charge you again."],
    [
      deleting.backStillRenews(RENEWS),
      "As far as Keel knows, it still renews on 12 January 2027. If you've just cancelled it, go on: Keel can hear of it late.",
    ],
    [
      deleting.backStillRenews(null),
      "As far as Keel knows, it still renews. If you've just cancelled it, go on: Keel can hear of it late.",
    ],
    [deleting.CONTINUE, 'Continue'],
    [deleting.CANCEL, 'Cancel'],
    [deleting.MAIN_TITLE, 'Delete your Keel account?'],
    [deleting.POINTS[0], "Everything you saved is deleted at once, receipt photos too. You can't undo this."],
    [
      deleting.POINTS[1],
      "You're signed out everywhere, and notifications stop. Each device deletes its saved copy the next time it's online.",
    ],
    [deleting.POINTS[2], "Copies in Keel's backups go within 30 days."],
    [deleting.freeMonthPoint('google'), 'Keel remembers for one year that this Google account had its free month.'],
    [deleting.freeMonthPoint('apple'), 'Keel remembers for one year that this Apple account had its free month.'],
    [
      deleting.SHORTCUT_POINT,
      "Your Shortcut's payments are no longer saved. Delete the Shortcut on your iPhone yourself.",
    ],
    [
      deleting.alreadyCancelled(RENEWS),
      "Your subscription is already cancelled, so Apple won't charge you again. It runs until 12 January 2027, but you need a Keel account to use it.",
    ],
    [deleting.EXPORT_TITLE, 'Export your transactions first'],
    [deleting.EXPORT_DETAIL, 'A file without receipt photos or goals.'],
    [deleting.EXPORT, 'Export'],
    [
      deleting.confirmWith('google', 'name@example.com'),
      "Confirm it's you, with the Google account that opens Keel: name@example.com",
    ],
    [deleting.confirmWith('apple', null), "Confirm it's you, with the Apple account that opens Keel."],
    [deleting.LAST_TITLE, 'Delete your account now?'],
    [
      deleting.LAST_TEXT,
      "You've confirmed it's you. This deletes your account and everything in it, and you can't undo it.",
    ],
    [deleting.LAST_TEXT_UNCONFIRMED, "This deletes your account and everything in it, and you can't undo it."],
    [
      deleting.STILL_RUNNING.join(' '),
      'Your subscription is still running. Apple goes on charging until you cancel it.',
    ],
    [deleting.DELETING, 'Deleting your account…'],
    [deleting.TRY_AGAIN, 'Try again'],
    [deleting.problemLine('cancelled', 'google'), "You didn't confirm, so nothing was deleted."],
    [
      deleting.problemLine('different-account', 'google'),
      "That's a different Google account, so nothing was deleted. Choose the one that opens this Keel account.",
    ],
    [deleting.problemLine('too-long', 'google'), "That took too long, so nothing was deleted. Confirm it's you again."],
    [deleting.problemLine('failed', 'google'), "Keel couldn't confirm it's you, so nothing was deleted. Try again."],
    [
      deleting.problemLine('provider-down', 'apple'),
      "Apple sign-in isn't working right now, so nothing was deleted. Try again in a few minutes.",
    ],
    [deleting.problemLine('unreachable', 'google'), "Can't reach Keel. Check your connection and try again."],
    [deleting.problemLine('too-many', 'google'), 'Too many attempts. Wait a minute and try again.'],
    [
      deleting.problemLine('keel-error', 'google'),
      'Something went wrong in Keel, and nothing was deleted. Try again in a few minutes.',
    ],
    [deleting.problemLine('checking', 'google'), "Keel didn't answer. Checking whether your account was deleted…"],
    [
      deleting.problemLine('unclear', 'google'),
      "Can't reach Keel, so it isn't clear whether your account was deleted. Connect to the internet and try again.",
    ],
    [deleting.problemLine('not-deleted', 'google'), "Your account wasn't deleted. Try again."],
    [deleting.DELETED_TITLE, 'Your account is deleted'],
    [
      deleting.DELETED_TEXT,
      "Everything you saved is gone from the app. Copies in Keel's backups are deleted within 30 days.",
    ],
    [deleting.PHOTOS_LEFT, 'Some receipt photos are still being deleted. This takes up to a day.'],
    [
      deleting.DELETED_CANT_CHECK,
      "If you have a subscription, cancel it with Apple: deleting your account didn't cancel it.",
    ],
    [
      deleting.DELETED_SHORTCUT,
      "You also set up a Shortcut that sends your bank's notifications to Keel. Delete it in the Shortcuts app.",
    ],
    [
      deleting.APPLE_NOT_TOLD,
      'One step is left. On your iPhone, open Settings, your name, Sign in with Apple, Keel, and tap Delete.',
    ],
    [deleting.DONE, 'Done'],
  ])('deleting the account: %s', (shown, approved) => {
    expect(shown.replaceAll('’', "'")).toBe(approved)
  })
})
