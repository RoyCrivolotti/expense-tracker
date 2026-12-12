#!/usr/bin/env node
/**
 * Serves the production build in `dist` (run `npm run build` first) the way Cloudflare Pages does, signed in and with
 * demo data, so the iPhone app in `ios/` has a whole Keel to show on this machine: the service worker, the saved copy
 * and the offline start included, none of which `npm run dev` has. No Cloudflare account, no real data.
 *
 * PORT (default 8790) serves Keel. PORT + 1 is a control address that stands in for losing the network:
 * `curl localhost:8791/down` makes every connection to Keel fail, `curl localhost:8791/up` brings it back.
 */
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OWNER, demoDataset } from './offlineStart/dataset.mjs'
import { serveLedgerParts } from './offlineStart/ledgerApi.mjs'
import { startSite } from './offlineStart/site.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = process.env.DIST ?? join(ROOT, 'dist')
const PORT = Number(process.env.PORT ?? 8790)

if (!existsSync(join(DIST, 'index.html'))) {
  console.error(`No build in ${DIST}. Run npm run build first.`)
  process.exit(1)
}

const site = await startSite({ root: DIST, port: PORT })
site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
serveLedgerParts(site, demoDataset(new Date(), 0))

createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://control')
  if (pathname === '/down' && !site.state.down) await site.takeDown()
  if (pathname === '/up' && site.state.down) await site.bringUp()
  res.end(site.state.down ? 'Keel is down\n' : 'Keel is up\n')
}).listen(PORT + 1, '127.0.0.1')

console.log(`Keel with demo data: ${site.origin}`)
console.log(`Network stand-in: curl localhost:${PORT + 1}/down, curl localhost:${PORT + 1}/up`)
