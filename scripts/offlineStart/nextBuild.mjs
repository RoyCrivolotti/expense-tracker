/**
 * A copy of a build as the next deploy: the same app, whose page says `data-next` and whose worker is another script, so
 * that a browser that looks finds a new version.
 */
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function edit(
  file,
  what,
  by,
) {
  const text = readFileSync(file, 'utf8')
  if (!what.test(text)) throw new Error(`${file} has nothing that matches ${what}`)
  writeFileSync(file, text.replace(what, by))
}

export function buildNextSite(
  dist,
  dir,
) {
  rmSync(dir, { recursive: true, force: true })
  cpSync(dist, dir, { recursive: true })
  edit(join(dir, 'index.html'), /<html /, '<html data-next ')
  // Its page has a revision of its own, or the worker would keep the copy it has.
  edit(join(dir, 'sw.js'), /("revision":")[^"]+(","url":"index\.html")/, '$1next$2')
  return dir
}
