import { describe, expect, it } from 'vitest'
import { ApiError, NOT_SAVED, SignInWantedError } from '#src/data/apiClient.ts'
import { failureText } from './failureText'

const OFFLINE = 'Can\u2019t reach Keel. Check your connection and try again.'

describe('why a request failed', () => {
  it.each([
    ['what the server said', new ApiError('the most keys allowed', 409), 'the most keys allowed'],
    ['that the sign-in ended', new SignInWantedError(true, NOT_SAVED), NOT_SAVED],
    ['plain words for what Chrome says offline', new TypeError('Failed to fetch'), OFFLINE],
    ['plain words for what Safari says offline', new TypeError('Load failed'), OFFLINE],
  ])('is %s', (_name, error, text) => {
    expect(failureText(error)).toBe(text)
  })
})
