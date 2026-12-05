import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppVersionSetting } from './AppVersionSetting'

afterEach(() => vi.unstubAllEnvs())

describe('AppVersionSetting', () => {
  it('shows the build the app was made from', () => {
    vi.stubEnv('VITE_BUILD_ID', '353a3cd')
    render(<AppVersionSetting />)

    expect(screen.getByText('Version').nextElementSibling).toHaveTextContent('353a3cd')
  })

  it('says unknown when the build carries no id', () => {
    vi.stubEnv('VITE_BUILD_ID', undefined)
    render(<AppVersionSetting />)

    expect(screen.getByText('Version').nextElementSibling).toHaveTextContent('unknown')
  })

  it('says nothing of how the data is read, which is one way only', () => {
    render(<AppVersionSetting />)

    expect(screen.queryByText('Reads your data')).toBeNull()
    expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual(['Version'])
  })
})
