#!/usr/bin/env node
/**
 * Playwright regression: Goals secondary chart tabs must not overlap or cut a name at mobile width. By hand, and
 * in `verify-goals-browser.yml`.
 *
 * Starts its own dev server on CAPTURE_PORT (5173 unless set), with DOCS_CAPTURE=1 so it has
 * the seeded demo data and nothing real. Exits 1 and says what was measured if anything fails.
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchOnDay } from './checkDay.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`

function startDev() {
  return spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], {
    cwd: ROOT,
    env: { ...process.env, DOCS_CAPTURE: '1' },
    stdio: 'ignore',
    detached: true,
  })
}

function stopDev(dev) {
  if (!dev?.pid) return
  try {
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    try {
      dev.kill('SIGTERM')
    } catch {
      /* already exited */
    }
  }
}

async function answers() {
  try {
    return (await fetch(BASE)).ok
  } catch {
    return false
  }
}

async function waitForServer(ms = 30000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await answers()) return
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error('Dev server did not start')
}

export async function assertGoalsSecondaryTabsNoOverlap(page) {
  const result = await page.evaluate(() => {
    const group = document.querySelector('[aria-label="Secondary chart view"]')
    if (!group) return { ok: false, reason: 'missing Secondary chart view radiogroup' }
    const btns = [...group.querySelectorAll('[role="radio"]')]
    if (btns.length < 2) return { ok: false, reason: 'expected at least two chart tabs' }
    const boxes = btns.map((b) => ({
      label: b.textContent ?? '',
      rect: b.getBoundingClientRect(),
      flex: getComputedStyle(b).flex,
      shown: b.clientWidth,
      needed: b.scrollWidth,
    }))
    const cut = boxes.find((box) => box.needed > box.shown + 1)
    if (cut) return { ok: false, reason: `"${cut.label}" is cut: ${cut.shown} of ${cut.needed}px shown` }
    for (let i = 1; i < boxes.length; i++) {
      if (boxes[i].rect.left < boxes[i - 1].rect.right - 1) {
        return {
          ok: false,
          reason: `overlap: "${boxes[i - 1].label}" ends at ${boxes[i - 1].rect.right}, "${boxes[i].label}" starts at ${boxes[i].rect.left}`,
        }
      }
    }
    const firstFlex = boxes[0]?.flex ?? ''
    if (firstFlex.includes('1 1') || firstFlex === '1') {
      return { ok: false, reason: `tabs use flex-grow (${firstFlex}); expected fixed-width chips` }
    }
    return { ok: true, tabCount: boxes.length }
  })
  if (!result.ok) throw new Error(`Goals mobile tab layout: ${result.reason}`)
  return result
}

async function main() {
  if (await answers()) throw new Error(`Something already answers on ${BASE}; set CAPTURE_PORT to a free port.`)
  const dev = startDev()
  try {
    await waitForServer()
    const { chromium } = await import('playwright')
    const browser = await launchOnDay(chromium)
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
    })
    await page.goto(`${BASE}/`)
    await page.waitForSelector('text=Recent activity', { timeout: 15000 })
    await page.getByRole('button', { name: 'Goals', exact: true }).click()
    await page.waitForSelector('[aria-label="Secondary chart view"]', { timeout: 15000 })
    const result = await assertGoalsSecondaryTabsNoOverlap(page)
    await browser.close()
    console.log(`Goals mobile tabs OK (${result.tabCount} tabs, no overlap, every name whole)`)
  } finally {
    stopDev(dev)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message ?? err)
    process.exit(1)
  })
}
