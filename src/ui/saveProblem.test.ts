import { describe, expect, it } from 'vitest'
import { ApiError, NOT_SAVED, SignInWantedError } from '#src/data/apiClient.ts'
import { saveProblem } from './saveProblem'

describe('what a form says when its save failed', () => {
  it('is the reason it was given, or the form’s own words', () => {
    expect(saveProblem(new ApiError('Name is required', 400), 'Could not save')).toBe('Name is required')
    expect(saveProblem('no error', 'Could not save')).toBe('Could not save')
  })

  it('is nothing when the sign-in had ended, which is said over the form', () => {
    expect(saveProblem(new SignInWantedError(true, NOT_SAVED), 'Could not save')).toBeNull()
  })
})
