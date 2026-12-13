import { describe, expect, it } from 'vitest'
import { routePath } from './routePath'

describe('routePath', () => {
  it('lowercases, as the router matches routes', () => {
    expect(routePath('/API/Access/Request')).toBe('/api/access/request')
  })

  it('decodes an escaped letter, digit or mark, in either case of hex', () => {
    expect(routePath('/api/%41ccess/%72equest')).toBe('/api/access/request')
    expect(routePath('/api/%61uth/sign%2Dout')).toBe('/api/auth/sign-out')
    expect(routePath('/api/capture-keys/%31%32')).toBe('/api/capture-keys/12')
    expect(routePath('/api/x%5f%7E%2e')).toBe('/api/x_~.')
  })

  it('leaves every other escape as it is, a slash among them', () => {
    expect(routePath('/api/account/sign-ins/a%2Fb')).toBe('/api/account/sign-ins/a%2fb')
    expect(routePath('/api/a%20b%40c%25')).toBe('/api/a%20b%40c%25')
  })

  it('drops trailing slashes and keeps the root', () => {
    expect(routePath('/api/auth///')).toBe('/api/auth')
    expect(routePath('/')).toBe('')
  })
})
