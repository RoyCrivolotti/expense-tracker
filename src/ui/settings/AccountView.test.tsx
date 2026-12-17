import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AccountView } from './AccountView'

vi.mock('./AccountSetting', () => ({ AccountSetting: ({ email }: { email: string }) => <p>signed in as {email}</p> }))
vi.mock('./AccessRequestsSetting', () => ({ AccessRequestsSetting: () => <p>access requests</p> }))
vi.mock('./AppVersionSetting', () => ({ AppVersionSetting: () => <p>version</p> }))

describe('the Account view', () => {
  it('holds the sign-in, the access requests and the build, and nothing else', () => {
    const { container } = render(<AccountView ownerAccess={{ pendingCount: 1 }} accountEmail="owner@example.com" />)

    expect([...container.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'signed in as owner@example.com',
      'access requests',
      'version',
    ])
  })

  it.each([undefined, null])('shows only the build to a person whose email is %s and no access to manage', (email) => {
    const { container } = render(<AccountView ownerAccess={undefined} accountEmail={email} />)

    expect(screen.getByText('version')).toBeInTheDocument()
    expect(container.querySelectorAll('p')).toHaveLength(1)
  })
})
