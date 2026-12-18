import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const PACKAGE = 'node_modules/@fontsource-variable/manrope'

function read(file: string): string {
  return readFileSync(resolve(root, file), 'utf8')
}

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

const theme = withoutComments(read('src/ui/theme.css'))

/** The `@font-face` rules of a stylesheet: the font file each one names and the characters it is for. */
function faces(css: string): { file: string; range: string }[] {
  return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => ({
    file: /url\(['"]?[^)'"]*?([^/)'"]+\.woff2)/.exec(m[1]!)?.[1] ?? '',
    range: (/unicode-range:\s*([^;]+);/.exec(m[1]!)?.[1] ?? '').replace(/\s+/g, ''),
  }))
}

describe("the app's font", () => {
  it('is the first one the theme asks for', () => {
    expect(theme).toMatch(/--font-sans:\s*'Manrope',\s*var\(--font-device\)/)
  })

  it('comes from files in the package, each for the characters the package says it holds', () => {
    const packaged = faces(withoutComments(read(`${PACKAGE}/index.css`)))
    expect(faces(theme).map((face) => face.file)).toEqual([
      'manrope-latin-wght-normal.woff2',
      'manrope-latin-ext-wght-normal.woff2',
    ])
    for (const face of faces(theme)) {
      expect(existsSync(resolve(root, PACKAGE, 'files', face.file))).toBe(true)
      expect(face.range).toBe(packaged.find(({ file }) => file === face.file)?.range)
    }
  })

  it('is asked for from nowhere else', () => {
    expect(theme).not.toMatch(/https?:|\/\//)
  })

  it('is named in the theme and in no other stylesheet', () => {
    const naming = readdirSync(resolve(root, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.css'))
      .filter((file) => /manrope/i.test(withoutComments(read(join('src', file)))))
    expect(naming).toEqual([join('ui', 'theme.css')])
  })

  it('is the font of every control too, which a browser otherwise sets in its own', () => {
    expect(theme).toMatch(/\n\s*button,\s*input,\s*select,\s*textarea\s*\{\s*font-family:\s*inherit;/)
  })

  it('is published with its licence, the text the package carries', () => {
    expect(read('public/licenses/Manrope-OFL.txt')).toBe(read(`${PACKAGE}/LICENSE`))
  })
})

describe('the word on the opening screen', () => {
  it("keeps the device's font and line height, which the app's font arriving does not change", () => {
    const name = /\.name\s*\{([^}]*)\}/.exec(withoutComments(read('src/ui/components/OpeningScreen.module.css')))?.[1]
    expect(name).toContain('font-family: var(--font-device)')
    expect(name).toContain('line-height: normal')
  })
})
