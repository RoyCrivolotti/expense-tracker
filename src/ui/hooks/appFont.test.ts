import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FONT_WAIT_MS, appFontIsHere, appFontSettled } from './appFont'

/** A browser's fonts, with the app's one arriving when told. */
function fontsOf(loading: Promise<unknown>) {
  document.body.style.fontFamily = 'Theirs, serif'
  // As the two kinds of browser write the name, and with a second file that no page here needs.
  const file = { family: '"Theirs"', status: 'error' }
  const fonts = Object.assign(new Set([file, { family: 'Theirs', status: 'unloaded' }]), { load: vi.fn(() => loading) })
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  return { file, load: fonts.load }
}

describe('waiting for the app’s font', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    Reflect.deleteProperty(document, 'fonts')
    document.body.style.fontFamily = ''
  })

  it('asks for the font the page is set in, and for nothing once it is here', async () => {
    const fonts = fontsOf(Promise.resolve([]))
    await appFontSettled()
    expect(fonts.load).toHaveBeenCalledWith('600 1rem Theirs, serif')
    fonts.file.status = 'loaded'
    expect(appFontIsHere()).toBe(true)
    await appFontSettled()
    expect(fonts.load).toHaveBeenCalledTimes(1)
  })

  it('ends at the limit when it does not come', async () => {
    fontsOf(new Promise(() => undefined))
    const ended = vi.fn()
    void appFontSettled().then(ended)
    await vi.advanceTimersByTimeAsync(FONT_WAIT_MS - 1)
    expect(ended).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(ended).toHaveBeenCalled()
    expect(appFontIsHere()).toBe(false)
  })

  it('ends at once when it cannot come, and in a browser that cannot tell', async () => {
    fontsOf(Promise.reject(new Error('no file')))
    await appFontSettled()
    Reflect.deleteProperty(document, 'fonts')
    expect(appFontIsHere()).toBe(true)
    await appFontSettled()
  })
})
