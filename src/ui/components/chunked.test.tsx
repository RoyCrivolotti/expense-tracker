import { Component, Suspense, type ReactNode } from 'react'
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { chunked, importAfresh, importedFile } from './chunked'

function Greeting({ name }: { name: string }) {
  return <p>Hello {name}</p>
}
const module = { Greeting }
const pick = (m: typeof module) => m.Greeting

const shown = (element: ReactNode) => render(<Suspense fallback={<p>Waiting</p>}>{element}</Suspense>)

describe('chunked', () => {
  it('suspends while the chunk is on its way, then draws the component with its props', async () => {
    const part = chunked(() => Promise.resolve(module), pick)
    shown(<part.Component name="Ana" />)
    expect(screen.getByText('Waiting')).toBeInTheDocument()
    expect(await screen.findByText('Hello Ana')).toBeInTheDocument()
  })

  it('draws a prefetched component at once, with no fallback in between', async () => {
    const load = vi.fn(() => Promise.resolve(module))
    const part = chunked(load, pick)
    part.prefetch()
    await act(() => Promise.resolve())
    shown(<part.Component name="Ana" />)
    expect(screen.queryByText('Waiting')).not.toBeInTheDocument()
    expect(screen.getByText('Hello Ana')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('asks once however often it is prefetched and drawn', async () => {
    const load = vi.fn(() => Promise.resolve(module))
    const part = chunked(load, pick)
    part.prefetch()
    part.prefetch()
    shown(<part.Component name="Ana" />)
    await screen.findByText('Hello Ana')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('keeps a failed prefetch quiet, and fails the draw the same way without asking again, as a browser does', async () => {
    const load = vi
      .fn<() => Promise<typeof module>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(module)
    const part = chunked(load, pick)
    part.prefetch()
    await act(() => Promise.resolve())
    render(
      <Caught>
        <Suspense fallback={<p>Waiting</p>}>
          <part.Component name="Ana" />
        </Suspense>
      </Caught>,
    )
    expect(await screen.findByText('Failed')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('asks once more for the same file when the import fails, and draws what that brings', async () => {
    // Fails the way WebKit does for a file whose earlier fetch failed: at once, without asking for it again.
    const load = Object.assign(() => Promise.reject(new Error('Importing a module script failed.')), {
      toString: () => '()=>A(()=>import(`./Greeting-Ab12Cd34.js`).then(e=>e.Greeting),__vite__mapDeps([1]))',
    }) as () => Promise<typeof module>
    const afresh = vi.fn(() => Promise.resolve(module))
    const part = chunked(load, pick, afresh)
    shown(<part.Component name="Ana" />)
    expect(await screen.findByText('Hello Ana')).toBeInTheDocument()
    expect(afresh).toHaveBeenCalledTimes(1)
    expect(afresh).toHaveBeenCalledWith('./Greeting-Ab12Cd34.js')
  })

  it('keeps the failure when the second ask fails too, and asks no more', async () => {
    const load = Object.assign(() => Promise.reject(new Error('offline')), {
      toString: () => '()=>import(`./Greeting-Ab12Cd34.js`)',
    }) as () => Promise<typeof module>
    const afresh = vi.fn(() => Promise.reject(new Error('offline')))
    const part = chunked(load, pick, afresh)
    render(
      <Caught>
        <Suspense fallback={<p>Waiting</p>}>
          <part.Component name="Ana" />
        </Suspense>
      </Caught>,
    )
    expect(await screen.findByText('Failed')).toBeInTheDocument()
    expect(afresh).toHaveBeenCalledTimes(1)
  })

  it('takes a failed import that resolves to nothing as a failure, which is what Vite gives once its error is cancelled', async () => {
    const part = chunked(() => Promise.resolve(undefined as unknown as typeof module), pick)
    render(
      <Caught>
        <Suspense fallback={<p>Waiting</p>}>
          <part.Component name="Ana" />
        </Suspense>
      </Caught>,
    )
    expect(await screen.findByText('Failed')).toBeInTheDocument()
  })
})

describe('importAfresh', () => {
  it('asks for the file next to this one, at an address with a fresh retry value', async () => {
    const asked: string[] = []
    vi.stubGlobal('Date', { ...Date, now: () => 1234 })
    await importAfresh('./TransactionsTab-DWPoJGTZ.js').catch((error: unknown) => asked.push(String(error)))
    vi.unstubAllGlobals()
    expect(asked.join()).toContain('TransactionsTab-DWPoJGTZ.js?retry=1234')
  })
})

describe('importedFile', () => {
  it('reads the hashed file a built import asks for', () => {
    const built = {
      toString: () =>
        '()=>A(()=>import(`./TransactionsTab-DWPoJGTZ.js`).then(e=>e.TransactionsTab),__vite__mapDeps([23,24]))',
    }
    expect(importedFile(built as unknown as () => unknown)).toBe('./TransactionsTab-DWPoJGTZ.js')
  })

  it('reads the file a dev server import asks for, and nothing from a function without one', () => {
    const dev = { toString: () => '() => import("/src/ui/tabs/TransactionsTab.tsx")' }
    expect(importedFile(dev as unknown as () => unknown)).toBe('/src/ui/tabs/TransactionsTab.tsx')
    expect(importedFile(() => Promise.resolve())).toBeNull()
  })
})

/** Shows "Failed" in place of a child that threw, as a chunk boundary does. */
class Caught extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? <p>Failed</p> : this.props.children
  }
}
