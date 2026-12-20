/**
 * The limits on a packed colour profile, before and after unpacking, in the runtime the server has. Node hands unpacked
 * data over in pieces, so a limit that only counts what it reads holds there. workerd unpacks all it has been given
 * before the first read returns, and Cloudflare ends a Worker that passes 128 MB.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { deflateSync } from 'node:zlib'
import type * as Esbuild from 'esbuild'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { inventedProfile } from '#functions/_shared/testing/inventedProfile.ts'
import { pngChunk } from '#functions/_shared/testing/inventedPhotos.ts'
import { ascii, concat, text } from './bytes'
import { cleanPng } from './png'

// Both come with wrangler, in the versions it is tested with.
const fromWrangler = createRequire(createRequire(import.meta.url).resolve('wrangler/package.json'))

const WORKER = `
import { cleanPng } from './png.ts'
export default {
  async fetch(request) {
    const clean = await cleanPng(new Uint8Array(await request.arrayBuffer()))
    return clean ? new Response(clean) : new Response(null, { status: 400 })
  }
}`

const CONFIG = `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = (
    modules = [(name = "worker", esModule = embed "worker.mjs")],
    compatibilityDate = "2024-11-12"))],
  sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")]
);`

let folder: string
let runtime: ChildProcess
let origin: string

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'keel-workerd-'))
  const { buildSync } = fromWrangler('esbuild') as typeof Esbuild
  buildSync({
    stdin: { contents: WORKER, resolveDir: import.meta.dirname, loader: 'ts' },
    bundle: true,
    format: 'esm',
    outfile: join(folder, 'worker.mjs'),
  })
  writeFileSync(join(folder, 'config.capnp'), CONFIG)
  const { default: binary } = fromWrangler('workerd') as { default: string }
  runtime = spawn(binary, ['serve', '--control-fd=3', join(folder, 'config.capnp')], {
    stdio: ['ignore', 'inherit', 'inherit', 'pipe'],
  })
  const port = await new Promise<number>((resolve, reject) => {
    runtime.once('error', reject)
    runtime.once('exit', (code) => reject(new Error(`workerd ended with ${code}`)))
    ;(runtime.stdio[3] as Readable).on('data', (said: Buffer) => {
      const listening = /"event":"listen".*"port":(\d+)/.exec(said.toString())
      if (listening) resolve(Number(listening[1]))
    })
  })
  origin = `http://127.0.0.1:${port}`
}, 30_000)

afterAll(() => {
  runtime.kill()
  rmSync(folder, { recursive: true })
})

const megabytes = () =>
  Number(execFileSync('ps', ['-o', 'rss=', '-p', String(runtime.pid)], { encoding: 'utf8' })) / 1024

/** The answer, and by how much the runtime grew at most while it made it. */
async function clean(photo: Uint8Array<ArrayBuffer>) {
  const before = megabytes()
  let most = before
  const watch = setInterval(() => (most = Math.max(most, megabytes())), 10)
  try {
    const response = await fetch(origin, { method: 'POST', body: photo })
    const bytes = new Uint8Array(await response.arrayBuffer())
    return { status: response.status, bytes, grew: Math.max(most, megabytes()) - before }
  } finally {
    clearInterval(watch)
  }
}

const photoWith = (packed: Uint8Array) =>
  concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    pngChunk('IHDR', new Uint8Array(13)),
    pngChunk('iCCP', concat([ascii('name\0\0'), packed])),
    pngChunk('IDAT', Uint8Array.of(1, 2, 3)),
    pngChunk('IEND', new Uint8Array(0)),
  ])

describe('cleanPng in workerd', () => {
  it('writes a profile anew as it does in Node', async () => {
    for (const points of [0, 1024, 4096]) {
      const photo = photoWith(deflateSync(inventedProfile({ points })))
      const { status, bytes } = await clean(photo)
      expect(status).toBe(200)
      expect(text(bytes, 37, 4)).toBe('iCCP')
      expect(bytes.length).toBe((await cleanPng(photo))!.length)
    }
  })

  it('stops unpacking soon after the limit, however much there is', async () => {
    const photo = photoWith(deflateSync(concat([inventedProfile(), new Uint8Array(250_000_000)])))
    // Any longer and it would be refused before it is unpacked.
    expect(photo.length).toBeLessThan(256 * 1024)

    const { status, bytes, grew } = await clean(photo)

    expect(status).toBe(200)
    expect(text(bytes, 0, bytes.length)).not.toContain('iCCP')
    expect(grew).toBeLessThan(90)
  })

  it('does not start on a profile that is too long before it is unpacked', async () => {
    // Blocks that hold nothing, then a profile that can be read: only the length before unpacking gives it away.
    const behind = (length: number) => {
      const nothing = Uint8Array.of(0, 0, 0, 0xff, 0xff)
      const packed = deflateSync(inventedProfile())
      const blocks = Array.from({ length: Math.floor(length / nothing.length) }, () => nothing)
      return photoWith(concat([packed.subarray(0, 2), ...blocks, packed.subarray(2)]))
    }
    for (const [length, kept] of [
      [200_000, true],
      [5_000_000, false],
    ] as const) {
      const { status, bytes } = await clean(behind(length))
      expect(status).toBe(200)
      expect(text(bytes, 0, bytes.length).includes('iCCP')).toBe(kept)
    }
  })
})
