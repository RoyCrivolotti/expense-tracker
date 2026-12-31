import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const UI = resolve(process.cwd(), 'src/ui')

/** A style sheet's text without its comments, by its path under src/ui. */
export function styleSheet(file: string): string {
  return readFileSync(join(UI, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Every component style sheet, by its path under src/ui. */
export function styleSheets(dir = UI): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return styleSheets(path)
    return entry.name.endsWith('.module.css') ? [relative(UI, path)] : []
  })
}

export interface Declaration {
  file: string
  selector: string
  value: string
}

/** Every value the component style sheets give one of `properties`, and where. */
export function valuesOf(...properties: string[]): Declaration[] {
  return styleSheets().flatMap((file) =>
    [...styleSheet(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((rule) =>
      [...(rule[2] ?? '').matchAll(/(?:^|[;\s])([\w-]+)\s*:\s*([^;]+)/g)]
        .filter((declaration) => properties.includes(declaration[1] ?? ''))
        .map((declaration) => ({
          file,
          selector: (rule[1] ?? '').trim().replace(/\s+/g, ' '),
          value: (declaration[2] ?? '').trim(),
        })),
    ),
  )
}

/** What theme.css sets a custom property to. */
export function themeValue(name: string): string {
  return new RegExp(`${name}:\\s*([^;]+);`).exec(styleSheet('theme.css'))?.[1]?.trim() ?? ''
}

/** A size in rem, whether a rule writes it out or names one of the theme's steps. */
export function remOf(value: string): number {
  const step = /^var\((--[\w-]+)\)$/.exec(value)?.[1]
  return Number.parseFloat(step ? themeValue(step) : value)
}
