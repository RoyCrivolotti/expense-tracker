import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { KEPT_PROPERTIES } from '#scripts/testStylesheetProperties.mjs'
import { cutDownStylesheet } from '#scripts/vitestStylesheets.mjs'
import './stylesheetsFixture.css'

// This file loads the cut-down stylesheets; stylesheetsFull.test.tsx is the same page in full.
describe('a test file without the full stylesheets', () => {
  const page = () =>
    render(
      <>
        <button className="fixtureHidden">Hidden</button>
        <button className="fixtureInk">Shown</button>
      </>,
    )

  it('puts only the cut-down rules on the page', () => {
    const sheet = document.querySelector('style[data-vite-dev-id$="stylesheetsFixture.css"]')
    expect(sheet?.textContent).toMatch(/display: none/)
    expect(sheet?.textContent).not.toMatch(/color/)
  })

  it('still hides what the stylesheet hides', () => {
    page()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Shown'])
    expect(getComputedStyle(screen.getByText('Hidden')).display).toBe('none')
    expect(screen.getByText('Hidden')).not.toBeVisible()
  })

  it('refuses every other property the stylesheet sets, by name or listed', () => {
    page()
    const style = getComputedStyle(screen.getByText('Shown'))
    expect(() => style.color).toThrow(/reads `color` from the page's styles.*`\/\/ @test-stylesheets full`/)
    expect(() => style.getPropertyValue('color')).toThrow(/reads `color`/)
    expect(() => style.length).toThrow(/lists every property/)
    expect(() => expect(screen.getByText('Shown')).toHaveStyle({ color: 'rgb(0, 0, 255)' })).toThrow(/reads `color`/)
  })

  it('lets through a name jsdom does not compute, which reads as nothing either way', () => {
    page()
    expect(getComputedStyle(document.documentElement).getPropertyValue('env(safe-area-inset-top)')).toBe('')
  })

  it('refuses the stylesheets themselves', () => {
    expect(() => document.styleSheets).toThrow(/reads the page's stylesheets/)
    expect(() => document.createElement('style').sheet).toThrow(/reads the page's stylesheets/)
  })
})

describe('cutDownStylesheet', () => {
  // jsdom's cascade, the one the tests run on, chooses each property on its own: these are the
  // cases where a dropped rule sits between two kept ones.
  it('leaves jsdom computing the same value for every kept property', () => {
    const css = `
      .card { display: none; color: red }
      .card.open { display: flex; font-size: 2rem }
      .wrap { visibility: hidden; padding: 4px }
      .wrap .shown { visibility: visible }
      .ghost { pointer-events: none; opacity: 0; border: 1px solid }
      .ghost > span { pointer-events: auto }
      .loud { display: block !important }
      #solo.loud { display: none; margin: 0 }
      .reset { all: unset; color: red }
      .pinned { position: sticky; top: 4px; inset: auto 0 2px; z-index: 3 }
      .pinned.low { bottom: 9px; margin-top: 2px }
      .grid { gap: 6px 2px; grid-template-columns: 1fr }
      .grid.dense { row-gap: 1px; column-gap: 7px }
      .label { display: inline; text-decoration: underline }
      @media (min-width: 1px) { .label { display: inline-block; color: blue } }
      @media (max-width: 1px) { .card.open { display: none; color: blue } }
    `
    const html = `
      <div class="card"></div><div class="card open"></div>
      <div class="wrap"><span></span><span class="shown"></span></div>
      <div class="ghost"><span></span><b></b></div>
      <div id="solo" class="loud"></div>
      <section class="reset"></section>
      <div class="pinned"></div><div class="pinned low"></div>
      <div class="grid"></div><div class="grid dense"></div>
      <span class="label"></span>`
    const computed = (sheet: string) => {
      document.body.innerHTML = `<style>${sheet}</style>${html}`
      return [...document.body.querySelectorAll('*:not(style)')].map((element) => {
        const style = getComputedStyle(element)
        return KEPT_PROPERTIES.map((p) => style.getPropertyValue(p))
      })
    }
    const cut = cutDownStylesheet(css)
    expect(cut).not.toMatch(/color|font-size|padding|border|margin|text-decoration/)
    expect(computed(cut)).toEqual(computed(css))
    expect(computed(css)).not.toEqual(computed(''))
  })
})
