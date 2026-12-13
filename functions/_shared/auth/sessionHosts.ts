import type { Env } from '../env'

/** A bare hostname as a request's URL gives it: no scheme, port, path or trailing dot. `[::1]` for local IPv6. */
const BARE_HOSTNAME = /^(\[[0-9a-f:]+\]|[a-z0-9-]+(\.[a-z0-9-]+)*)$/

/** The setting a warning was last logged for, so a bad entry is reported once per isolate and not on every request. */
let warnedFor: string | undefined

/**
 * The hostnames where the app's own sign-in decides who is asking, from `SESSION_HOSTS` (comma-separated). Unset or
 * empty means none, and every request goes through Cloudflare Access as before. An entry that is not a bare hostname
 * (`https://keel.example`, `keel.example:443`, `keel.example.`) could never match, so it is left out and one line in
 * the log says how many were, naming none of them.
 */
export function sessionHosts(env: Pick<Env, 'SESSION_HOSTS'>): Set<string> {
  const raw = env.SESSION_HOSTS ?? ''
  const entries = raw
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host !== '')
  const hosts = entries.filter((host) => BARE_HOSTNAME.test(host))
  const ignored = entries.length - hosts.length
  if (ignored > 0 && warnedFor !== raw) {
    warnedFor = raw
    const what = ignored === 1 ? 'entry is' : 'entries are'
    console.warn(`session hosts: ${ignored} SESSION_HOSTS ${what} not a bare hostname and ignored`)
  }
  return new Set(hosts)
}

/**
 * Whether `hostname` is one of them: equal to a listed name, never a suffix or a prefix of one, so `keel.example` does
 * not admit `keel.example.evil.test`. The hostname is the one Cloudflare routed the request by, so a request cannot
 * choose its own check by what it sends.
 */
export function isSessionHost(
  env: Pick<Env, 'SESSION_HOSTS'>,
  hostname: string,
): boolean {
  return sessionHosts(env).has(hostname.toLowerCase())
}
