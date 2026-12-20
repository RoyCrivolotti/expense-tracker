#!/usr/bin/env node
/**
 * Fails the build when its Content-Security-Policy is not the one expected, or when a page or a file of the app would be
 * stopped by it: a new script written in a page, for one. See `contentPolicyGuard.mjs`. Run after `npm run build`.
 */
import { join } from 'node:path'
import { problemsOfPolicy } from './contentPolicyGuard.mjs'

const dist = process.argv[2] ?? join(import.meta.dirname, '..', 'dist')
const problems = problemsOfPolicy(dist)
if (problems.length > 0) {
  console.error(`content policy check failed:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`)
  console.error('What each part of the policy is for, and how to change it: docs/CONTENT-POLICY.md')
  process.exit(1)
}
console.log('content policy check OK (enforced, as expected, one script written in the page and named by its hash)')
