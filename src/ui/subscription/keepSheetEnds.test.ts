import { afterEach, describe, expect, it } from 'vitest'
import { keepSheetEndsInView } from './keepSheetEnds'

/** A sheet of a given height, its content `content` tall, scrolled to `top`: jsdom lays nothing out. */
function sheet(
  top: number,
  content: number,
): HTMLElement {
  const el = document.createElement('div')
  el.setAttribute('role', 'dialog')
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 400 })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => Number(el.dataset.content) })
  el.dataset.content = String(content)
  let scrolled = top
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => scrolled,
    set: (to: number) => (scrolled = Math.min(to, Number(el.dataset.content) - 400)),
  })
  document.body.append(el)
  return el
}

/** The line arrives: the room it asks for is published on the page, and the sheet's content grows by it. */
async function roomOf(
  px: number,
  ...sheets: HTMLElement[]
) {
  for (const s of sheets) s.dataset.content = String(Number(s.dataset.content) + px)
  document.documentElement.style.setProperty('--exp-held-notice', `${px}px`)
  await Promise.resolve()
}

describe('a sheet that showed its end while a line is held over its foot', () => {
  afterEach(() => {
    document.body.replaceChildren()
    document.documentElement.style.removeProperty('--exp-held-notice')
  })

  it('keeps showing it as the line arrives and grows, and a sheet scrolled up is left where it is', async () => {
    const atEnd = sheet(200, 600)
    const scrolledUp = sheet(50, 600)
    const stop = keepSheetEndsInView()

    await roomOf(120, atEnd, scrolledUp)
    expect(atEnd.scrollTop).toBe(320)
    expect(scrolledUp.scrollTop).toBe(50)

    await roomOf(60, atEnd, scrolledUp)
    expect(atEnd.scrollTop).toBe(380)
    stop()
  })

  it('holds on through a room that grows in steps, whatever its own scrolls report on the way', async () => {
    const one = sheet(200, 600)
    const stop = keepSheetEndsInView()
    await roomOf(60, one)
    expect(one.scrollTop).toBe(260)
    // The scroll's event arrives after the end has moved on again: it is no sign of the person's.
    one.dataset.content = String(Number(one.dataset.content) + 50)
    one.dispatchEvent(new Event('scroll'))
    await roomOf(40, one)
    expect(one.scrollTop).toBe(350)
    stop()
  })

  it.each([
    ['a press', () => new Event('pointerdown')],
    ['the wheel', () => new Event('wheel')],
    ['a touch', () => new Event('touchstart')],
  ])('lets go of a sheet on the person’s own input to it: %s', async (_, input) => {
    const one = sheet(200, 600)
    const stop = keepSheetEndsInView()
    await roomOf(100, one)
    expect(one.scrollTop).toBe(300)
    one.dispatchEvent(input())
    one.scrollTop = 100
    await roomOf(50, one)
    expect(one.scrollTop).toBe(100)
    stop()
  })

  it('leaves the sheet alone while a field in it has focus, and lets go once one is focused', async () => {
    const one = sheet(200, 600)
    const field = document.createElement('input')
    one.append(field)
    field.focus()
    const stop = keepSheetEndsInView()
    await roomOf(100, one)
    // A field focused before the line came: the sheet is not scrolled while it has focus.
    expect(one.scrollTop).toBe(200)
    field.blur()
    await roomOf(10, one)
    expect(one.scrollTop).toBe(310)
    // Focused after: that is the person's, and the sheet stays theirs once the field is left.
    field.focus()
    field.blur()
    await roomOf(10, one)
    expect(one.scrollTop).toBe(310)
    stop()
  })

  it('does nothing more once stopped', async () => {
    const one = sheet(200, 600)
    const stop = keepSheetEndsInView()
    stop()
    await roomOf(100, one)
    window.dispatchEvent(new Event('resize'))
    expect(one.scrollTop).toBe(200)
  })

  it('does nothing where no sheet is open', () => {
    expect(() => keepSheetEndsInView()()).not.toThrow()
  })
})
