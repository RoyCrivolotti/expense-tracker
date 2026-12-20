/**
 * The public pages (docs/PUBLIC-PAGES.md) and the marks on them: what a page says that is not settled, or not true yet.
 * None may be left on production once it has a host of the app's own sign-in. `check-public-pages.mjs` asks before a
 * deploy, of the build, and `probe-session-hosts.mjs` after it, of the hosts.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Each public page, from the one list that the service worker and the build read as well. `heading` tells the page from
 * the app, which a missing path answers with, and which has no mark.
 * @type {{ path: string, file: string, heading: string }[]}
 */
export const PUBLIC_PAGES = JSON.parse(
  readFileSync(join(import.meta.dirname, '../config/public-pages.json'), 'utf8'),
).map(({ name, heading }) => ({ path: `/${name}`, file: `${name}.html`, heading }))

/**
 * A square bracket among the words, for a mark whose `<mark>` was dropped or misspelt: every mark is written in brackets,
 * and no page has another use for one.
 */
const UNMARKED = /(?:\[|&#91;|&#x5b;|&lsqb;|&lbrack;)[^\]]*/gi

/**
 * The text of every mark in a page, as the person reads it.
 * @param {string} html
 * @returns {string[]}
 */
export function marksOf(html) {
  const shown = html.replace(/<!--[\s\S]*?--!?>/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
  const marks = [...shown.matchAll(/<mark\b[^>]*>([\s\S]*?)(?:<\/mark\s*>|$)/gi)].map(([, text]) => text)
  const rest = shown.replace(/<mark\b[^>]*>[\s\S]*?(?:<\/mark\s*>|$)/gi, '').replace(/<[^>]*>/g, '')
  return [...marks, ...(rest.match(UNMARKED) ?? [])].map((text) => text.replace(/\s+/g, ' ').trim())
}

/** Whether `html` is that page, and not the app or another page. */
export const isItsOwnPage = (
  { heading },
  html,
) => html.includes(`<h1>${heading}</h1>`)

/**
 * What a page still has open, in words, or null.
 * @param {string} html
 * @returns {string | null}
 */
export function openMarks(html) {
  const { length } = marksOf(html)
  return length === 0
    ? null
    : `still has ${length} ${length === 1 ? 'mark' : 'marks'} of something not settled or not built`
}
