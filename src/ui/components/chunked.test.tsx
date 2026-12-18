import { Component, Suspense, type ReactNode } from 'react'
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { chunked, forgetFailedParts } from './chunked'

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

  it('keeps a failed prefetch quiet, and asks again when the part is opened', async () => {
    const load = vi
      .fn<() => Promise<typeof module>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(module)
    const part = chunked(load, pick)
    part.prefetch()
    await act(() => Promise.resolve())
    shown(<part.Component name="Ana" />)
    expect(await screen.findByText('Hello Ana')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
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

  it('fails the same way however often it is drawn, until the person asks for the failed parts again', async () => {
    const load = vi.fn<() => Promise<typeof module>>().mockRejectedValue(new Error('offline'))
    const part = chunked(load, pick)
    const draw = () =>
      render(
        <Caught>
          <Suspense fallback={<p>Waiting</p>}>
            <part.Component name="Ana" />
          </Suspense>
        </Caught>,
      )
    draw()
    expect(await screen.findAllByText('Failed')).toHaveLength(1)
    draw()
    expect(await screen.findAllByText('Failed')).toHaveLength(2)
    expect(load).toHaveBeenCalledTimes(1)

    load.mockResolvedValue(module)
    forgetFailedParts()
    draw()
    expect(await screen.findByText('Hello Ana')).toBeInTheDocument()
  })

  it('gives a render something to wait for until it is here, and then nothing', async () => {
    const part = chunked(() => Promise.resolve(module), pick)
    await part.ready()
    expect(part.ready()).toBeNull()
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
