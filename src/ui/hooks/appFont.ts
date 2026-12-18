import { within } from '#src/data/answerLimits.ts'

/** The wait mostly passes behind the opening screen, which is up for longer than this on any start. */
export const FONT_WAIT_MS = 1000

/** The fonts the page asks for, the app's own first. The theme names them and nothing here does. */
const asked = (): string => getComputedStyle(document.body).fontFamily

/** Not there in every browser, whatever its type says; such a page is then taken to have its font. */
const fonts = (): FontFaceSet | undefined => document.fonts

const bare = (family: string): string => family.replace(/["']/g, '').trim()

/**
 * Whether the app's font has arrived. Until then words are drawn in the device's, and change when it does. Read from the
 * font's files and not with `document.fonts.check`, which WebKit answers yes for one that is late.
 */
export function appFontIsHere(): boolean {
  const first = bare(asked().split(',')[0] ?? '')
  const files = [...(fonts() ?? [])].filter((file) => bare(file.family) === first)
  return files.length === 0 || files.some((file) => file.status === 'loaded')
}

/** Resolves once the app's font has arrived, or cannot, or after `FONT_WAIT_MS`. */
export async function appFontSettled(): Promise<void> {
  if (appFontIsHere()) return
  await within(
    document.fonts.load(`600 1rem ${asked()}`).then(
      () => undefined,
      () => undefined,
    ),
    FONT_WAIT_MS,
    undefined,
  )
}
