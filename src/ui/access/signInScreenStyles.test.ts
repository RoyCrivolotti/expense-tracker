import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const css = read('src/ui/access/SignInScreen.module.css')
const theme = read('src/ui/theme.css') + read('node_modules/folio-shell/src/theme/tokens.css')

/** The declarations of the rule whose selector is exactly `selector`. */
const rule = (selector: string): string => {
  const at = css.indexOf(`\n${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf('}', at))
}

describe('the sign-in screen’s styles', () => {
  it('name no token that does not exist, and give none a value to fall back on, which would hide that', () => {
    const named = [...css.matchAll(/var\((--[a-z0-9-]+)([^)]?)/g)]
    expect(named.length).toBeGreaterThan(5)
    for (const [, token, after] of named) {
      expect(`${theme}${css}`, token).toMatch(new RegExp(`^\\s*${token}:`, 'm'))
      expect(after, token).not.toBe(',')
    }
  })

  it('set the two companies’ buttons in the device’s font, and nothing else by name', () => {
    expect(rule('.provider')).toContain('font-family: var(--font-device);')
    expect(rule('.provider')).not.toMatch(/font:|inherit;\s*font-size/)
    const named = [...css.matchAll(/font-family: ([^;]+);/g)].map(([, font]) => font)
    expect(new Set(named)).toEqual(new Set(['var(--font-device)']))
  })

  it('write Try again in the colour the theme pairs with its fill', () => {
    expect(rule('.again')).toContain('background: var(--color-accent);')
    expect(rule('.again')).toContain('color: var(--color-accent-contrast);')
  })

  it('draw the edge inside the button and over the logo, so the logo can be as tall as the button', () => {
    expect(rule('.provider')).toContain('border: 0;')
    expect(rule('.provider::after')).toContain('inset: 0;')
    expect(rule('.appleLogo')).toContain('height: 100%;')
  })

  it('take the edge off Apple’s button in both ways the app can be dark, and off no other', () => {
    const without = [...css.matchAll(/([^\n{}]+)\{\s*content: none;/g)].map(([, selector]) => selector!.trim())
    expect(without).toEqual([
      ":global(html:not([data-exp-theme='light'])) .provider[data-provider='apple']::after",
      ":global(html[data-exp-theme='dark']) .provider[data-provider='apple']::after",
    ])
  })
})
