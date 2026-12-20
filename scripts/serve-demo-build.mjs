#!/usr/bin/env node
/**
 * Serves the production build in `dist` (run `npm run build` first) the way Cloudflare Pages does, signed in and with
 * demo data, so the iPhone app in `ios/` has a whole Keel to show on this machine: the service worker, the saved copy
 * and the offline start included, none of which `npm run dev` has. No Cloudflare account, no real data.
 *
 * PORT (default 8790) serves Keel. PORT + 1 is a control address that stands in for losing the network:
 * `curl localhost:8791/down` makes every connection to Keel fail, `curl localhost:8791/up` brings it back.
 *
 * `SIGN_IN=1` serves it as a host of the app's own sign-in instead (`offlineStart/signIn.mjs`): nobody is signed in, and
 * the real sign-in routes answer, with a page that stands in for Google and Apple. The control address then also takes
 * `/end`, which signs everyone out on purpose, and `/lose`, which lets every session run out.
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

let signIn = null
if (process.env.SIGN_IN === '1') {
  signIn = await (await import('./offlineStart/signIn.mjs')).startSignIn()
  signIn.setFree(true)
  signIn.setStarted(true)
}
const site = await startSite({ root: DIST, port: PORT, signIn })
if (!signIn) site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
serveLedgerParts(site, demoDataset(new Date(), 0))

createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://control')
  if (pathname === '/down' && !site.state.down) await site.takeDown()
  if (pathname === '/up' && site.state.down) await site.bringUp()
  if (pathname === '/end') await signIn?.endSessions()
  if (pathname === '/lose') signIn?.loseSessions()
  res.end(site.state.down ? 'Keel is down\n' : 'Keel is up\n')
}).listen(PORT + 1, '127.0.0.1')

console.log(`Keel with demo data: ${site.origin}`)
console.log(`Network stand-in: curl localhost:${PORT + 1}/down, curl localhost:${PORT + 1}/up`)
if (signIn) console.log(`Sign-in stand-in: curl localhost:${PORT + 1}/end, curl localhost:${PORT + 1}/lose`)
