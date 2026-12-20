import { describe, expect, it } from 'vitest'
import { SIGN_IN_PARAM, isShellNavigation, isSignInNavigation } from './shellNavigation'

const navigate = (pathname: string) => isShellNavigation({ request: { mode: 'navigate' }, url: { pathname } })

describe('the navigations the service worker answers', () => {
  it('are the app’s own pages', () => {
    for (const path of ['/', '/index.html', '/goals', '/settings/data']) expect(navigate(path), path).toBe(true)
  })

  it('are not an API URL opened in a tab, nor an Access endpoint', () => {
    for (const path of [
      '/api/expenses',
      '/api/expenses/attachments/7',
      '/api/expenses/export',
      '/api/capture-shortcut',
      '/cdn-cgi/access/logout',
    ]) {
      expect(navigate(path), path).toBe(false)
    }
  })

  it('are not either end of a sign-in, nor what iOS asks the host for', () => {
    for (const path of [
      '/api/auth/google/callback',
      '/api/auth/ios/return',
      '/.well-known/apple-app-site-association',
    ]) {
      expect(navigate(path), path).toBe(false)
    }
  })

  it('are not the public pages, at any of the addresses Pages gives one', () => {
    for (const name of ['privacy', 'terms', 'support']) {
      for (const path of [`/${name}`, `/${name}/`, `/${name}.html`, `/${name.toUpperCase()}`]) {
        expect(navigate(path), path).toBe(false)
        const signIn = { request: { mode: 'navigate' }, url: { pathname: path, search: '?sign-in=1' } }
        expect(isSignInNavigation(signIn), path).toBe(false)
      }
    }
    for (const path of ['/privacy-x', '/terms/old', '/settings/support']) expect(navigate(path), path).toBe(true)
  })

  it('are not requests for scripts, images or data, whatever the path', () => {
    expect(isShellNavigation({ request: { mode: 'cors' }, url: { pathname: '/' } })).toBe(false)
    expect(isShellNavigation({ request: { mode: 'no-cors' }, url: { pathname: '/assets/index.js' } })).toBe(false)
  })

  it('leave out only the paths under /api/, /cdn-cgi/ and /.well-known/', () => {
    for (const path of ['/apiary', '/cdn-cgix', '/goals/api/x', '/api', '/xwell-known/a', '/a/.well-known/b'])
      expect(navigate(path), path).toBe(true)
  })
})

describe('a navigation made in order to sign in', () => {
  const to = (
    pathname: string,
    search: string,
    mode = 'navigate',
  ) => ({ request: { mode }, url: { pathname, search } })
  const marked = `?${SIGN_IN_PARAM}=1`

  it('is one whose address carries the mark, wherever in the query it is', () => {
    for (const search of [
      marked,
      `?tab=data&${SIGN_IN_PARAM}=1`,
      `?${SIGN_IN_PARAM}=1&tab=data`,
      `?${SIGN_IN_PARAM}`,
    ]) {
      expect(isSignInNavigation(to('/settings', search)), search).toBe(true)
      expect(isShellNavigation(to('/settings', search)), search).toBe(false)
    }
  })

  it('is not one whose address only has something like it', () => {
    for (const search of ['', '?tab=data', `?no-${SIGN_IN_PARAM}=1`, `?${SIGN_IN_PARAM}s=1`, `?q=${SIGN_IN_PARAM}`]) {
      expect(isSignInNavigation(to('/', search)), search).toBe(false)
      expect(isShellNavigation(to('/', search)), search).toBe(true)
    }
  })

  it('is never an API or Access URL, nor a request that is not a navigation', () => {
    expect(isSignInNavigation(to('/api/expenses/export', marked))).toBe(false)
    expect(isSignInNavigation(to('/cdn-cgi/access/logout', marked))).toBe(false)
    expect(isSignInNavigation(to('/.well-known/apple-app-site-association', marked))).toBe(false)
    expect(isSignInNavigation(to('/', marked, 'cors'))).toBe(false)
  })

  it('is told by a rule that stands alone, as a build tool may write it into a worker as text', () => {
    for (const rule of [isShellNavigation, isSignInNavigation]) expect(String(rule)).not.toContain('SIGN_IN_PARAM')
  })
})
