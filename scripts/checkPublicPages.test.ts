// @vitest-environment node
// scripts/check-public-pages.mjs: which builds may be deployed to a project with a host of the app's own sign-in.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from './check-public-pages.mjs'
import { PUBLIC_PAGES, marksOf } from './publicPageMarks.mjs'

const HOST = 'keel.example'
const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true })
})

/** A build whose pages are settled, but for what `left` writes on some. */
function build(left: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'public-pages-'))
  made.push(dir)
  for (const { file, heading } of PUBLIC_PAGES) {
    writeFileSync(join(dir, file), `<h1>${heading}</h1><p>Settled.</p>${left[file] ?? ''}`)
  }
  return dir
}

/** The pages as they are in the repository today. */
function today(): string {
  const dir = build()
  for (const { file } of PUBLIC_PAGES) cpSync(join(import.meta.dirname, '../public', file), join(dir, file))
  return dir
}

/** Runs the check with Cloudflare saying `hosts` is the project's setting; a number is the status it fails with, an object its whole answer. */
async function check(
  dist: string,
  hosts: string | number | object | undefined,
) {
  const lines: string[] = []
  const asked: string[] = []
  const code = await main([dist, 'the-project'], {
    log: (line: string) => lines.push(line),
    wait: () => Promise.resolve(),
    env: { CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ACCOUNT_ID: 'account' },
    fetch: (input) => {
      asked.push(input instanceof Request ? input.url : input.toString())
      if (typeof hosts === 'number') return Promise.resolve(new Response('{}', { status: hosts }))
      if (typeof hosts === 'object') return Promise.resolve(Response.json(hosts))
      const env_vars = hosts === undefined ? {} : { SESSION_HOSTS: { type: 'plain_text', value: hosts } }
      const result = { deployment_configs: { production: { env_vars } } }
      return Promise.resolve(Response.json({ success: true, result }))
    },
  })
  return { code, output: lines.join('\n'), asked }
}

describe('the pages as they are today', () => {
  it.each([
    ['unset', undefined],
    ['empty', ''],
  ])('may be deployed while SESSION_HOSTS is %s', async (_, hosts) => {
    const { code, output, asked } = await check(today(), hosts)

    expect(code).toBe(0)
    expect(output).toContain('OK while the-project has no session host: /privacy still has')
    expect(asked).toEqual(['https://api.cloudflare.com/client/v4/accounts/account/pages/projects/the-project'])
  })

  it('may not once a host is on, and the log says which pages and not which host', async () => {
    const { code, output } = await check(today(), `other.example, ${HOST}`)

    expect(code).toBe(1)
    for (const { path } of PUBLIC_PAGES) expect(output).toMatch(new RegExp(`${path} still has \\d+ marks`))
    expect(output).toContain('Nothing was deployed')
    expect(output).not.toContain('.example')
  })
})

describe('with a host on', () => {
  it.each(PUBLIC_PAGES)('one mark on $path is enough to stop the deploy', async ({ file, path }) => {
    const { code, output } = await check(build({ [file]: '<mark>[To fill in: the date]</mark>' }), HOST)

    expect(code).toBe(1)
    expect(output).toContain(`, and ${path} still has 1 mark of something`)
  })

  it('pages with nothing left pass, without asking Cloudflare', async () => {
    const { code, asked } = await check(build(), HOST)

    expect(code).toBe(0)
    expect(asked).toEqual([])
  })
})

describe('what it cannot tell, it refuses', () => {
  it('when the hosts cannot be read', async () => {
    const { code, output } = await check(today(), 403)

    expect(code).toBe(1)
    expect(output).toContain('could not be read, so nothing was deployed. Cloudflare answered 403')
  })

  it.each([
    ['no settings', { success: true, result: {} }, 'deployment_configs.production.env_vars'],
    ['the previews’ alone', { success: true, result: { deployment_configs: { preview: {} } } }, 'production variables'],
    ['a failure', { success: false, result: {}, errors: [1] }, 'sent no project'],
  ])('when Cloudflare’s answer holds %s, and says what was missing', async (_, answer, missing) => {
    const { code, output } = await check(today(), answer)

    expect(code).toBe(1)
    expect(output).toContain('so nothing was deployed')
    expect(output).toContain(missing)
  })

  it.each(['https://keel.example', 'keel.example:443', 'one.example\ntwo.example', 'one.example,keel'])(
    'when SESSION_HOSTS has an entry that is no hostname: %s',
    async (hosts) => {
      const { code, output } = await check(today(), hosts)

      expect(code).toBe(1)
      expect(output).toContain('1 of the entries in SESSION_HOSTS is not a public hostname. Nothing was deployed.')
    },
  )

  it('when a page of the build is not the one the list says', async () => {
    const dir = build()
    writeFileSync(join(dir, 'terms.html'), '<div id="root"></div>')

    const { code, output } = await check(dir, undefined)
    expect(code).toBe(1)
    expect(output).toContain('Without the heading of config/public-pages.json: terms.html.')
  })

  it('when the build lacks a page, or was not named', async () => {
    const dir = build()
    rmSync(join(dir, 'terms.html'))

    expect((await check(dir, undefined)).output).toContain('The build has no terms.html.')
    const lines: string[] = []
    expect(await main([dir], { log: (line: string) => lines.push(line) })).toBe(1)
    expect(lines.join()).toContain('Usage')
  })
})

describe('marksOf', () => {
  it.each([
    ['as the pages write it', '<mark>[To fill in: the\n   date]</mark>', ['[To fill in: the date]']],
    ['with an attribute, in capitals, or never closed', '<MARK class="a">x</MARK ><mark>y', ['x', 'y']],
    ['whose tag was dropped', '<p>[Not true yet: soon] [to\n confirm]</p>', ['[Not true yet: soon', '[to confirm']],
    [
      'in other words',
      '<p>[TBD] [To be filled in] &#91;Still open]</p>',
      ['[TBD', '[To be filled in', '&#91;Still open'],
    ],
    ['with a tag inside, or another around', '<p>[<b>To</b> do] <i class="mark">[x]</i></p>', ['[To do', '[x']],
  ])('finds a mark %s', (_, html, marks) => {
    expect(marksOf(html)).toEqual(marks)
  })

  it('takes neither a comment, a script, an attribute nor plain words for one', () => {
    expect(
      marksOf('<!-- <mark>[a]</mark> --><p title="[a]">to fill in</p><markdown>a</markdown><script>[1]</script>'),
    ).toEqual([])
  })
})
