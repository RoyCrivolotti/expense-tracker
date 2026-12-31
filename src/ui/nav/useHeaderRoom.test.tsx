import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLayoutEffect, useRef } from 'react'
import { isTight, useHeaderRoom } from './useHeaderRoom'

function Header() {
  const header = useRef<HTMLElement>(null)
  useHeaderRoom(header)
  return <header ref={header} data-testid="header" />
}

/** Stands in for the browser's ResizeObserver, and hands back the callback so a test can say the header resized. */
function stubResizeObserver() {
  let report = () => {}
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        report = callback
      }
      observe() {}
      disconnect = disconnect
    },
  )
  return { resized: () => report(), disconnect }
}

const widthOf = (width: number) =>
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width } as DOMRect)

describe('the app header’s room for one row', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.documentElement.style.fontSize = ''
  })

  it('is tight at 17rem of the header or less, counted in the page’s text size', () => {
    expect(isTight(272, 16)).toBe(true)
    expect(isTight(273, 16)).toBe(false)
    // A 375px phone's header (343px inside) with the page's text at 20px and at 24px.
    expect(isTight(343, 20)).toBe(false)
    expect(isTight(343, 24)).toBe(true)
    expect(isTight(343, 0)).toBe(false)
  })

  it('marks the header when it mounts and again when its size changes, only when the room changed', () => {
    const { resized, disconnect } = stubResizeObserver()
    const width = widthOf(343)
    document.documentElement.style.fontSize = '20px'
    const { getByTestId, unmount } = render(<Header />)
    const header = getByTestId('header')
    expect(header.dataset.headerRoom).toBe('full')

    const write = vi.spyOn(header, 'setAttribute')
    resized()
    expect(write).not.toHaveBeenCalled()

    document.documentElement.style.fontSize = '24px'
    resized()
    expect(header.dataset.headerRoom).toBe('tight')

    width.mockReturnValue({ width: 1000 } as DOMRect)
    resized()
    expect(header.dataset.headerRoom).toBe('full')

    unmount()
    expect(disconnect).toHaveBeenCalled()
  })

  it('has marked the header before the first paint, so its row is never drawn loose first', () => {
    widthOf(260)
    document.documentElement.style.fontSize = '16px'
    const beforePaint: (string | undefined)[] = []
    function Page() {
      const page = useRef<HTMLDivElement>(null)
      // A parent's layout effect runs after its children's, and still before the browser paints.
      useLayoutEffect(() => {
        beforePaint.push(page.current?.querySelector('header')?.dataset.headerRoom)
      }, [])
      return (
        <div ref={page}>
          <Header />
        </div>
      )
    }
    render(<Page />)
    expect(beforePaint).toEqual(['tight'])
  })

  it('marks the header once where the browser has no ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    widthOf(260)
    document.documentElement.style.fontSize = '16px'
    expect(render(<Header />).getByTestId('header').dataset.headerRoom).toBe('tight')
  })
})
