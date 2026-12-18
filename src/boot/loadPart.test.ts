import { afterEach, describe, expect, it, vi } from 'vitest'
import { importAfresh, importedFile, loadPart } from './loadPart'

/** An import as the build leaves it: what it does, and the text its file is read from. */
const built = (load: () => Promise<unknown>) =>
  Object.assign(load, { toString: () => '()=>A(()=>import(`./Part-Ab12Cd34.js`),__vite__mapDeps([1]))' })
const failing = () => built(() => Promise.reject(new Error('Importing a module script failed.')))

afterEach(() => {
  document.head.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('loadPart', () => {
  it('gives the module, and asks no second time', async () => {
    const afresh = vi.fn()
    expect(await loadPart(() => Promise.resolve('module'), afresh)).toBe('module')
    expect(afresh).not.toHaveBeenCalled()
  })

  it('asks once more for the same file when the import fails', async () => {
    const afresh = vi.fn(() => Promise.resolve('module'))
    expect(await loadPart(failing(), afresh)).toBe('module')
    expect(afresh).toHaveBeenCalledExactlyOnceWith('./Part-Ab12Cd34.js')
  })

  it('fails when the second ask does, and when there is no file to ask for', async () => {
    await expect(loadPart(failing(), () => Promise.reject(new Error('still gone')))).rejects.toThrow('still gone')
    const afresh = vi.fn()
    await expect(loadPart(() => Promise.reject(new Error('no file')), afresh)).rejects.toThrow('no file')
    expect(afresh).not.toHaveBeenCalled()
  })
})

describe('loadPart, for a stylesheet that does not load', () => {
  const addStyles = () => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = '/assets/Part-Cd56.css'
    document.head.append(link)
    return link
  }
  const links = () => [...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')]
  /** The bundler's wrapper adds the stylesheet, hears it fail, and fails the import. */
  const withLostStyles = () =>
    built(() => {
      addStyles().dispatchEvent(new Event('error'))
      return Promise.reject(new Error('Unable to preload CSS'))
    })

  it('waits for it at a fresh address before the part, and leaves one of it in the page', async () => {
    const afresh = vi.fn(() => Promise.resolve('module'))
    const part = loadPart(withLostStyles(), afresh)
    await vi.waitFor(() => expect(links()).toHaveLength(2))
    expect(afresh).not.toHaveBeenCalled()
    expect(links()[1]!.href).toMatch(/\/assets\/Part-Cd56\.css\?retry=\d+$/)
    links()[1]!.dispatchEvent(new Event('load'))
    expect(await part).toBe('module')
    expect(links()).toHaveLength(1)
  })

  it('fails the part when it fails again, asks for it once more the next time, and never draws without it', async () => {
    const afresh = vi.fn(() => Promise.resolve('module'))
    const part = loadPart(withLostStyles(), afresh)
    const failed = expect(part).rejects.toThrow('A stylesheet did not load')
    await vi.waitFor(() => expect(links()).toHaveLength(2))
    links()[1]!.dispatchEvent(new Event('error'))
    await failed
    expect(afresh).not.toHaveBeenCalled()

    // The bundler does not add a stylesheet twice, so the import alone would now succeed.
    const again = loadPart(built(() => Promise.resolve('module')))
    await vi.waitFor(() => expect(links()).toHaveLength(2))
    links()[1]!.dispatchEvent(new Event('load'))
    expect(await again).toBe('module')
  })

  it('does not stop another part, which asks for it in passing in case they share it', async () => {
    const part = loadPart(withLostStyles(), () => Promise.resolve('module'))
    const failed = expect(part).rejects.toThrow()
    await vi.waitFor(() => expect(links()).toHaveLength(2))
    links()[1]!.dispatchEvent(new Event('error'))
    await failed
    expect(links()).toHaveLength(1)

    const other = Object.assign(() => Promise.resolve('other'), { toString: () => '()=>import(`./Other-1.js`)' })
    expect(await loadPart(other)).toBe('other')
    expect(links()).toHaveLength(2)
    links()[1]!.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(links()).toHaveLength(1))
  })
})

describe('importAfresh', () => {
  it('asks for the file next to this one, at an address with a fresh retry value', async () => {
    vi.stubGlobal('Date', { ...Date, now: () => 1234 })
    const error: unknown = await importAfresh('./TransactionsTab-DWPoJGTZ.js').catch((e: unknown) => e)
    expect(String(error)).toContain('TransactionsTab-DWPoJGTZ.js?retry=1234')
  })
})

describe('importedFile', () => {
  it('reads the hashed file a built import asks for, also one that waits for something else beside it', () => {
    expect(importedFile(failing())).toBe('./Part-Ab12Cd34.js')
    const beside = {
      toString: () => 'async()=>{let[e]=await Promise.all([A(()=>import(`./Screen-1.js`),[]),f()]);return e}',
    }
    expect(importedFile(beside as unknown as () => unknown)).toBe('./Screen-1.js')
  })

  it('reads the file a dev server import asks for, and nothing from a function without one', () => {
    const dev = { toString: () => '() => import("/src/ui/tabs/TransactionsTab.tsx")' }
    expect(importedFile(dev as unknown as () => unknown)).toBe('/src/ui/tabs/TransactionsTab.tsx')
    expect(importedFile(() => Promise.resolve())).toBeNull()
  })
})
