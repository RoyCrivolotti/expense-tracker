import { describe, expect, it } from 'vitest'
import { ApiError, NOT_SAVED, notSubscribed, SignInWantedError } from '#src/data/apiClient.ts'
import { saveProblem, unlessSaidElsewhere } from './saveProblem'

describe('what a form says when its save failed', () => {
  it('is the reason it was given, or the form’s own words', () => {
    expect(saveProblem(new ApiError('Name is required', 400), 'Could not save')).toBe('Name is required')
    expect(saveProblem('no error', 'Could not save')).toBe('Could not save')
  })

  it('is nothing when the sign-in had ended, which is said over the form', () => {
    expect(saveProblem(new SignInWantedError(true, NOT_SAVED), 'Could not save')).toBeNull()
  })
})

describe('a change nobody waits on', () => {
  it('drops a refusal said over the form already, as when the plans were closed after a Preferences change', async () => {
    await expect(unlessSaidElsewhere(Promise.reject(notSubscribed()))).resolves.toBeUndefined()
    await expect(unlessSaidElsewhere(Promise.reject(new SignInWantedError(true, NOT_SAVED)))).resolves.toBeUndefined()
  })

  it('still lets any other failure through, to be said', async () => {
    const failure = new ApiError('Server error', 500)
    await expect(unlessSaidElsewhere(Promise.reject(failure))).rejects.toBe(failure)
  })
})
