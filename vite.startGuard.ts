import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin, type Rolldown } from 'vite'

const PLACE = '<!-- start-guard -->'
/** Where the policy in `public/_headers` names the script. */
const POLICY_PLACE = "'{start-guard}'"

/**
 * Writes `src/boot/startGuard.entry.ts` into `index.html` as a script of the page's own, so that it runs when no file of
 * the app loads. It goes where the page marks it, ahead of every file it has to hear fail.
 *
 * The page's Content-Security-Policy allows no script written in the page but this one, by its hash. The hash changes
 * with every build, so it is put in the built `_headers` here. Only this script's: one that came from anywhere else stays
 * refused, and `scripts/check-content-policy.mjs` fails the build over it.
 */
export function startGuard(buildId: string): Plugin {
  let hash = ''
  return {
    name: 'start-guard',
    apply: 'build',
    async transformIndexHtml(html) {
      if (!html.includes(PLACE)) throw new Error(`index.html has no ${PLACE}`)
      const result = (await build({
        configFile: false,
        logLevel: 'error',
        publicDir: false,
        define: { 'import.meta.env.VITE_BUILD_ID': JSON.stringify(buildId) },
        build: {
          write: false,
          modulePreload: false,
          rolldownOptions: {
            input: fileURLToPath(new URL('./src/boot/startGuard.entry.ts', import.meta.url)),
            output: { format: 'iife' },
          },
        },
      })) as Rolldown.RolldownOutput
      const script = result.output[0].code.trim()
      hash = createHash('sha256').update(script).digest('base64')
      // A function, since `$&` and its like in a replacement string mean something.
      return html.replace(PLACE, () => `<script>${script}</script>`)
    },
    // By now Vite has copied `public/` into the output.
    writeBundle({ dir }) {
      const file = join(dir!, '_headers')
      const headers = readFileSync(file, 'utf8')
      if (!hash || !headers.includes(POLICY_PLACE))
        throw new Error(`_headers has no ${POLICY_PLACE}, or no script for it`)
      writeFileSync(file, headers.replace(POLICY_PLACE, `'sha256-${hash}'`))
    },
  }
}
