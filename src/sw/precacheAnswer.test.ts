import { describe, expect, it } from 'vitest'
import { isTheFile } from './precacheAnswer'

const answer = (
  type: string | null,
  status = 200,
) => new Response(null, { status, headers: type === null ? {} : { 'content-type': type } })

describe('isTheFile', () => {
  it.each([
    ['a script', '/assets/index-a.js', 'text/javascript', true],
    ['the page itself', '/index.html?__WB_REVISION__=1', 'text/html; charset=utf-8', true],
    ['a file sent without a type', '/icons/a.png', null, true],
    ['the app’s page in a script’s place', '/assets/index-a.js', 'text/html; charset=utf-8', false],
    ['the app’s page in a stylesheet’s place', '/assets/index-a.css', 'text/html', false],
  ])('%s', (_what, path, type, is) => {
    expect(isTheFile(`https://keel.example${path}`, answer(type))).toBe(is)
  })

  it.each([404, 503, 206])('not an answer with status %i', (status) => {
    expect(isTheFile('https://keel.example/assets/index-a.js', answer('text/javascript', status))).toBe(false)
  })
})
