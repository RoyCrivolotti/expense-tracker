import { fileURLToPath } from 'node:url'
import { build, type Plugin, type Rolldown } from 'vite'

const PLACE = '<!-- start-guard -->'

/**
 * Writes `src/boot/startGuard.entry.ts` into `index.html` as a script of the page's own, so that it runs when no file of
 * the app loads. It goes where the page marks it, ahead of every file it has to hear fail.
 */
export function startGuard(buildId: string): Plugin {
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
      // A function, since `$&` and its like in a replacement string mean something.
      return html.replace(PLACE, () => `<script>${result.output[0].code.trim()}</script>`)
    },
  }
}
