/**
 * A copy of a build whose service worker takes `ms` longer to answer each script and style. That is what a slow phone,
 * or a busy runner, looks like to a page: the scripts the app asks for after it starts are still on their way when the
 * page is drawn, which a fast machine never shows.
 */
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function buildSlowWorkerSite(
  dist,
  dir,
  ms,
) {
  rmSync(dir, { recursive: true, force: true })
  cpSync(dist, dir, { recursive: true })
  // Ends with a semicolon: the worker's own code starts with a bracket, which would otherwise read as a call of this.
  const late = `;(() => {
  const respond = FetchEvent.prototype.respondWith
  FetchEvent.prototype.respondWith = function (answer) {
    const late = new URL(this.request.url).pathname.startsWith('/assets/')
    return respond.call(this, late ? new Promise((resolve) => setTimeout(() => resolve(answer), ${ms})) : answer)
  }
})();
`
  writeFileSync(join(dir, 'sw.js'), late + readFileSync(join(dir, 'sw.js'), 'utf8'))
  return dir
}
