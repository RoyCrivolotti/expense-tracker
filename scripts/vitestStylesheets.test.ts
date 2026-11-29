import { describe, expect, it } from 'vitest'
import { cutDownStylesheet, testStylesheets } from './vitestStylesheets.mjs'

describe('cutDownStylesheet', () => {
  it('keeps the kept properties where they were written and drops every other declaration', () => {
    const css = [
      '._a_1 { display: flex; color: red; font-size: 1rem }',
      '._b_1 { color: blue }',
      '@media (max-width: 899px) { ._a_1 { display: none !important; margin: 0 } ._b_1 { padding: 0 } }',
      '@keyframes _spin_1 { from { opacity: 0 } to { opacity: 1 } }',
      '._c_1 { pointer-events: none; visibility: hidden; opacity: 0; all: unset }',
    ].join('\n')
    expect(cutDownStylesheet(css)).toBe(
      [
        '._a_1 { display: flex }',
        '@media (max-width: 899px) { ._a_1 { display: none !important } }',
        '._c_1 { pointer-events: none; visibility: hidden; opacity: 0; all: unset }',
      ].join('\n'),
    )
  })

  it('keeps custom properties, so a kept value written with var() resolves the same', () => {
    expect(cutDownStylesheet('._a_1 { --edge: 8px; top: var(--edge); color: var(--ink) }')).toBe(
      '._a_1 { --edge: 8px; top: var(--edge) }',
    )
  })

  it('keeps a shorthand that sets a kept property, and drops one that cannot', () => {
    expect(cutDownStylesheet('._a_1 { inset: 0; gap: 4px 8px; margin: 0; scroll-padding: 2rem }')).toBe(
      '._a_1 { inset: 0; gap: 4px 8px; scroll-padding: 2rem }',
    )
  })
})

describe('testStylesheets', () => {
  const transform = (
    code: string,
    id: string,
  ) =>
    (
      testStylesheets().transform as (
        code: string,
        id: string,
      ) => { code: string } | undefined
    )(code, id)
  const viteModule = (css: string) =>
    [
      'import { updateStyle as __vite__updateStyle, removeStyle as __vite__removeStyle } from "/@vite/client"',
      'const __vite__id = "/src/ui/Card.module.css"',
      `const __vite__css = ${JSON.stringify(css)}`,
      '__vite__updateStyle(__vite__id, __vite__css)',
      'export const card = "_card_1";',
    ].join('\n')

  it('hands the page the cut-down text unless the file asked for the full one', () => {
    const out = transform(viteModule('._card_1 { display: none; color: red }'), '/src/ui/Card.module.css')
    expect(out?.code).toContain(
      '__vite__updateStyle(__vite__id, globalThis.__fullStylesheets ? __vite__css : "._card_1 { display: none }")',
    )
    expect(out?.code).toContain('export const card = "_card_1";')
  })

  it('leaves other modules, CSS imported as text and a module that puts nothing on the page alone', () => {
    expect(transform('export default 1', '/src/ui/Card.tsx')).toBeUndefined()
    expect(transform('export const card = "_card_1";', '/src/ui/Card.module.css')).toBeUndefined()
    expect(transform('export default "a{}"', '/src/ui/Card.module.css?inline')).toBeUndefined()
    expect(transform('export default "a{}"', '/src/ui/theme.css?raw')).toBeUndefined()
  })

  it('fails loudly when Vite stops emitting the shape it rewrites', () => {
    const renamed = viteModule('._card_1 { display: none }').replace('const __vite__css', 'let __vite__css')
    expect(() => transform(renamed, '/src/ui/Card.module.css')).toThrow(/no longer has the shape/)
  })
})
