import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as device from '#src/config/device.ts'
import { ApiError } from '#src/data/apiClient.ts'
import * as keysApi from '#src/data/captureKeysApi.ts'
import * as statusApi from '#src/data/captureStatusApi.ts'
import { AccountOwnerContext } from '../hooks/accountOwner'
import { setMotionDisabledForTests } from '../hooks/motion'
import { isReloadHeld } from '../hooks/updateReloadHold'
import { TipsProvider } from '../tips/TipsProvider'
import { CaptureSetupSetting } from './CaptureSetupSetting'
import * as connect from './captureConnect'

vi.mock('#src/data/captureKeysApi.ts', async (original) => ({
  ...(await original<typeof keysApi>()),
  fetchCaptureKeys: vi.fn(),
  createCaptureKey: vi.fn(),
  revokeCaptureKey: vi.fn(),
}))
vi.mock('#src/data/captureStatusApi.ts')
vi.mock('#src/config/device.ts', async (original) => ({
  ...(await original<typeof device>()),
  devicePlatform: vi.fn(),
}))
vi.mock('./captureConnect', async (original) => ({
  ...(await original<typeof connect>()),
  openShortcutsWith: vi.fn(),
}))

const LINK = 'https://www.icloud.com/shortcuts/abc123'
const MEMORY = 'expenses-capture-setup'
const MADE = '2026-11-03T08:00:00Z'
const OLDER =
  'If an older shortcut on this iPhone sends the same bank’s payments, switch it off first, or each one arrives twice. Its switch is in Shortcuts, under Library, then Automation.'
const diagnostics = {
  received: 0,
  recommended: 0,
  grouped: 0,
  unread: 0,
  addedAsIs: 0,
  edited: 0,
  linked: 0,
  dismissed: 0,
  open: 0,
  muted: 0,
}

/** A stand-in for the server: the keys there are, the order of what was asked, and the phone using one. */
let keys: keysApi.CaptureKeyInfo[]
let asked: string[]
let made: number
let touches: number
/** Each use a minute after the one before, as the server notes them. */
const touch = (keyId: string) => {
  touches += 1
  const lastUsedAt = new Date(Date.now() + touches * 60_000).toISOString()
  keys = keys.map((k) => (k.keyId === keyId ? { ...k, lastUsedAt } : k))
}
const key = (
  keyId: string,
  label: string,
  lastUsedAt: string | null = null,
) => ({ keyId, label, createdAt: MADE, lastUsedAt })

const status = (over: Partial<statusApi.CaptureStatus> = {}) =>
  vi.mocked(statusApi.fetchCaptureStatus).mockResolvedValue({
    sources: [],
    malformed: 0,
    endpoint: null,
    shortcutUrl: null,
    connectShortcutUrl: LINK,
    ...over,
  })
const source = (
  name: string,
  lastCaptureAt: string | null,
) => ({ source: name, lastCaptureAt, received: 1, unrecognised: 0, diagnostics })

beforeEach(() => {
  localStorage.clear()
  keys = []
  asked = []
  made = 0
  touches = 0
  vi.mocked(device.devicePlatform).mockReturnValue('iphone')
  status()
  vi.mocked(keysApi.fetchCaptureKeys).mockImplementation(() => Promise.resolve([...keys]))
  vi.mocked(keysApi.createCaptureKey).mockImplementation((label) => {
    if (keys.length >= 3) return Promise.reject(new ApiError('the most keys allowed', 409))
    made += 1
    asked.push(`make ${label}`)
    const info = key(`made-${made}`, label)
    keys = [info, ...keys]
    return Promise.resolve({ ...info, key: `SECRET-${made}` })
  })
  vi.mocked(keysApi.revokeCaptureKey).mockImplementation((keyId) => {
    asked.push(`revoke ${keyId}`)
    keys = keys.filter((k) => k.keyId !== keyId)
    return Promise.resolve()
  })
  vi.mocked(connect.openShortcutsWith).mockImplementation((secret) => void asked.push(`open ${secret}`))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  cleanup()
  setMotionDisabledForTests(true)
  vi.resetAllMocks()
})

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const press = (name: string | RegExp) =>
  act(() => {
    fireEvent.click(button(name))
    return Promise.resolve()
  })
const back = () =>
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
    return Promise.resolve()
  })
const show = async () => {
  const view = render(<CaptureSetupSetting />)
  await screen.findByText(/^(Add to Shortcuts|Add it again)$/)
  return view
}
const phones = () =>
  within(screen.getByText('Connected phones').closest('section') as HTMLElement)
    .queryAllByRole('listitem')
    .map((row) => row.textContent)

describe('adding the shared shortcut', () => {
  it('links to the share page in a new window, and says what Shortcuts will ask', async () => {
    await show()
    const link = screen.getByRole('link', { name: 'Add to Shortcuts' })
    expect(link).toHaveAttribute('href', LINK)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(
      screen.getByText('When Shortcuts asks, choose your bank’s app, then turn on Automation.'),
    ).toBeInTheDocument()
    expect(screen.getByText('If Shortcuts says it can’t be opened, try once more.')).toBeInTheDocument()
    expect(screen.getByText('Not connected yet')).toBeInTheDocument()
  })

  it('is ticked by the tap, in the same link, so the tap still goes somewhere, and says to keep the name', async () => {
    await show()
    const link = screen.getByRole('link', { name: 'Add to Shortcuts' })
    fireEvent.click(link)
    expect(screen.getByRole('link', { name: 'Add it again' })).toBe(link)
    expect(link).toBeInTheDocument()
    expect(screen.getByText('Keel shortcut added')).toBeInTheDocument()
    expect(screen.getByText('Leave its name as “Keel Capture”. To add it again, delete it first.')).toBeInTheDocument()
  })

  it('does not take the tick of an earlier shortcut for this one', async () => {
    localStorage.setItem(MEMORY, JSON.stringify({ ticks: ['add', 'key'] }))
    await show()
    expect(screen.getByText('Add the Keel shortcut')).toBeInTheDocument()
  })

  it('has none of the steps of the older shortcut: no key to paste, no field to check', async () => {
    await show()
    expect(screen.queryByText(/KEY_HERE|Authorization|Bearer|app field/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Make a key' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})

describe('Connect this iPhone', () => {
  it('makes one key named after the device and hands it over, and the page then waits for the phone', async () => {
    await show()
    await press('Connect this iPhone')
    expect(asked).toEqual([expect.stringMatching(/^make iPhone, \d{1,2} [A-Z][a-z]{2}/), 'open SECRET-1'])
    expect(await screen.findByText('Waiting for the shortcut')).toBeInTheDocument()
    expect(screen.getByText(/check that its name is still “Keel Capture”, then tap Connect again/)).toBeInTheDocument()
    expect(button('Connect again')).toBeInTheDocument()
  })

  it('leaves the key nowhere: not on the page, in storage, in the address or in the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m))
    await show()
    await press('Connect this iPhone')
    await screen.findByText('Waiting for the shortcut')
    const kept = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, spies.map((s) => s.mock.calls)])
    expect(document.documentElement.outerHTML + kept + window.location.href).not.toContain('SECRET')
    expect(JSON.parse(localStorage.getItem(MEMORY) ?? '{}')).toMatchObject({
      handed: { keyId: 'made-1', replaces: [] },
    })
  })

  it('keeps which key it was before the jump, which may end the page', async () => {
    let kept: string | null = null
    vi.mocked(connect.openShortcutsWith).mockImplementation(() => {
      kept = localStorage.getItem(MEMORY)
    })
    await show()
    await press('Connect this iPhone')
    expect(kept).toContain('made-1')
  })

  it('turns to connected when the person comes back and the phone has said hello', async () => {
    await show()
    await press('Connect this iPhone')
    touch('made-1')
    await back()
    expect(await screen.findByText('Connected, waiting for the first payment')).toBeInTheDocument()
    expect(screen.getByText('This iPhone is connected')).toBeInTheDocument()
    expect(screen.getByText('Do this if you add the shortcut again.')).toBeInTheDocument()
    // The shortcut answered, so it is there, whether or not its link was ever tapped here.
    expect(screen.getByText('Keel shortcut added')).toBeInTheDocument()
    expect(phones()).toEqual([expect.stringMatching(/^This iPhoneConnected 3 Nov · last heard from .* at .*Disc/)])
  })

  it('still knows the phone on the next visit', async () => {
    localStorage.setItem(MEMORY, JSON.stringify({ handed: { keyId: 'k', replaces: [] } }))
    keys = [key('k', 'iPhone, 3 Nov', MADE)]
    await show()
    expect(screen.getByText('This iPhone is connected')).toBeInTheDocument()
  })

  it('asks for the keys by itself while it waits with the page in front, and stops after two minutes', async () => {
    await show()
    vi.useFakeTimers()
    await press('Connect this iPhone')
    const reads = () => vi.mocked(keysApi.fetchCaptureKeys).mock.calls.length
    const before = reads()
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(reads()).toBe(before)
    visible.mockRestore()
    await act(() => vi.advanceTimersByTimeAsync(600_000))
    expect(reads()).toBe(before + 40)
  })

  it('sees the hello without the person doing anything, and then asks no more', async () => {
    await show()
    vi.useFakeTimers()
    await press('Connect this iPhone')
    touch('made-1')
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(screen.getByText('Connected, waiting for the first payment')).toBeInTheDocument()
    const reads = vi.mocked(keysApi.fetchCaptureKeys).mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(vi.mocked(keysApi.fetchCaptureKeys).mock.calls.length).toBe(reads)
  })

  it('says why when no key could be made, opens nothing, and can be pressed again', async () => {
    vi.mocked(keysApi.createCaptureKey).mockRejectedValueOnce(new TypeError('Load failed'))
    await show()
    await press('Connect this iPhone')
    expect(screen.getByRole('alert')).toHaveTextContent('Can’t reach Keel. Check your connection and try again.')
    expect(asked).toEqual([])
    await press('Connect this iPhone')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(asked).toContain('open SECRET-1')
  })

  it('lists the keys of three lost answers, and does not call them connected phones', async () => {
    vi.mocked(keysApi.createCaptureKey).mockImplementation((label) => {
      if (keys.length >= 3) return Promise.reject(new ApiError('the most keys allowed', 409))
      keys = [key(`lost-${keys.length}`, label), ...keys]
      return Promise.reject(new TypeError('Failed to fetch'))
    })
    await show()
    for (let i = 0; i < 4; i++) await press('Connect this iPhone')
    expect(screen.getByRole('alert')).toHaveTextContent('There is room for three phones. Disconnect one below')
    await waitFor(() => expect(phones()).toHaveLength(3))
    expect(phones().join()).toMatch(/(.*not connected yet){3}/)
  })

  it('makes one key for two fast taps, and keeps the focus on the button while it is made', async () => {
    await show()
    const connectButton = button('Connect this iPhone')
    connectButton.focus()
    await act(() => {
      fireEvent.click(connectButton)
      fireEvent.click(connectButton)
      return Promise.resolve()
    })
    expect(asked.filter((a) => a.startsWith('make'))).toHaveLength(1)
    expect(button('Connect again')).toHaveFocus()
  })

  it('says it is busy and holds back a reload for an update until the phone has the key', async () => {
    let answer: (made: keysApi.CreatedCaptureKey) => void = () => undefined
    vi.mocked(keysApi.createCaptureKey).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await show()
    expect(isReloadHeld()).toBe(false)
    await press('Connect this iPhone')
    expect(button('Connect this iPhone')).toHaveAttribute('aria-disabled', 'true')
    expect(isReloadHeld()).toBe(true)
    await act(() => {
      answer({ ...key('made-1', 'iPhone'), key: 'SECRET-1' })
      return Promise.resolve()
    })
    expect(asked).toEqual(['open SECRET-1'])
    expect(isReloadHeld()).toBe(false)
  })

  it('opens nothing once the person has left the screen, and leaves no key behind', async () => {
    let answer: () => void = () => undefined
    const made = vi.mocked(keysApi.createCaptureKey).getMockImplementation()
    vi.mocked(keysApi.createCaptureKey).mockImplementation(async (label) => {
      await new Promise<void>((resolve) => (answer = resolve))
      return (made as typeof keysApi.createCaptureKey)(label)
    })
    const view = await show()
    await press('Connect this iPhone')
    view.unmount()
    answer()
    await waitFor(() => expect(asked).toEqual([expect.stringMatching(/^make /), 'revoke made-1']))
    expect(keys).toEqual([])
  })

  it('says to disconnect one when three phones are connected, and switches none off by itself', async () => {
    keys = ['a', 'b', 'c'].map((id) => key(id, `Phone ${id}`, MADE))
    await show()
    await press('Connect this iPhone')
    expect(screen.getByRole('alert')).toHaveTextContent(
      'There is room for three phones. Disconnect one below, then connect this one.',
    )
    expect(asked).toEqual([])
  })
})

describe('connecting again', () => {
  const connected = () => {
    localStorage.setItem(MEMORY, JSON.stringify({ handed: { keyId: 'first', replaces: [] } }))
    keys = [key('first', 'iPhone, 1 Nov', MADE), key('by-hand', 'My phone', MADE)]
  }

  const revoked = () => asked.filter((a) => a.startsWith('revoke'))
  /** The phone sends with a key, and the person looks at the card. */
  const sends = async (keyId: string) => {
    touch(keyId)
    await back()
    await back()
  }

  /** The tick beside "This iPhone is connected". */
  const ticked = () =>
    within(screen.getByText('This iPhone is connected').closest('li') as HTMLElement).queryByRole('img', {
      name: 'Done',
    })

  it('switches the key before it off once a payment came with the new one, and never one made by hand', async () => {
    connected()
    await show()
    await press('Connect again')
    await back()
    expect(revoked()).toEqual([])
    await sends('made-1')
    await sends('made-1')
    await waitFor(() => expect(revoked()).toEqual(['revoke first']))
    await waitFor(() => expect(phones()).toHaveLength(2))
    expect(keys.map((k) => k.keyId)).toEqual(['made-1', 'by-hand'])
    expect(JSON.parse(localStorage.getItem(MEMORY) ?? '{}')).toMatchObject({
      handed: { keyId: 'made-1', replaces: [] },
    })
  })

  it.each([
    ['the hello alone', ['made-1']],
    ['a hello whose answer was lost, after which the phone sends with the key before', ['made-1', 'first']],
    ['the same, over several payments', ['made-1', 'first', 'first']],
  ])('keeps both keys after %s', async (_name, sent) => {
    connected()
    await show()
    await press('Connect again')
    for (const keyId of sent) await sends(keyId)
    expect(revoked()).toEqual([])
    expect(phones()).toContainEqual(expect.stringMatching(/^This iPhone/))
    expect(screen.getByText('This iPhone is connected')).toBeInTheDocument()
  })

  it('tells a payment from the hello on a later visit too', async () => {
    connected()
    const view = await show()
    await press('Connect again')
    await sends('made-1')
    view.unmount()
    touch('made-1')
    await show()
    await waitFor(() => expect(revoked()).toEqual(['revoke first']))
  })

  it('takes the tick away until the phone has answered again', async () => {
    connected()
    await show()
    expect(ticked()).toBeInTheDocument()
    await press('Connect again')
    await back()
    expect(ticked()).not.toBeInTheDocument()
    await sends('made-1')
    expect(ticked()).toBeInTheDocument()
  })

  it.each([
    ['no payment yet', [], 'Connected, waiting for the first payment'],
    ['payments arriving', [source('mybank', new Date().toISOString())], 'Last payment captured'],
    ['payments that stopped', [source('mybank', MADE)], 'Nothing captured lately'],
  ])('says what to tap in Shortcuts until the phone answers, with %s', async (_name, sources, otherwise) => {
    connected()
    localStorage.setItem(MEMORY, JSON.stringify({ handed: { keyId: 'first', replaces: [] }, steps: 'open' }))
    status({ sources })
    await show()
    const underTheButton = () => screen.getByRole('button', { name: 'Connect again' }).nextElementSibling
    expect(screen.getByText(otherwise)).toBeInTheDocument()
    expect(underTheButton()).toHaveTextContent('Do this if you add the shortcut again.')
    await press('Connect again')
    expect(await screen.findByText('Waiting for the shortcut')).toBeInTheDocument()
    expect(underTheButton()).toHaveTextContent('Shortcuts opens and asks you to tap OK.')
    expect(
      screen.getByText(/In Shortcuts, tap OK, then Allow if it asks\. If you tapped Don’t Allow, tap Connect again\./),
    ).toBeInTheDocument()
    expect(screen.queryByText(otherwise)).not.toBeInTheDocument()
    await sends('made-1')
    expect(await screen.findByText(otherwise)).toBeInTheDocument()
    expect(screen.queryByText('Waiting for the shortcut')).not.toBeInTheDocument()
    expect(underTheButton()).toHaveTextContent('Do this if you add the shortcut again.')
  })

  // A first hello whose answer is lost looks connected here while the phone has no key: only connecting again helps.
  it.each([
    ['has not answered yet', null],
    ['has answered, and no payment came', MADE],
  ])('ends on connecting again when the phone %s', async (_name, lastUsedAt) => {
    localStorage.setItem(MEMORY, JSON.stringify({ handed: { keyId: 'first', replaces: [] } }))
    keys = [key('first', 'iPhone, 1 Nov', lastUsedAt)]
    await show()
    expect(screen.getByText(/, then tap Connect again\.$/)).toBeInTheDocument()
  })

  it('remembers every key a refused question left behind, and clears them together', async () => {
    connected()
    keys = keys.slice(0, 1)
    await show()
    await press('Connect again')
    await press('Connect again')
    await sends('made-2')
    await sends('made-2')
    await waitFor(() => expect(keys.map((k) => k.keyId)).toEqual(['made-2']))
  })

  it('makes room with its own unused keys alone when there is none left', async () => {
    connected()
    await show()
    await press('Connect again')
    await waitFor(() => expect(phones()).toHaveLength(3))
    await press('Connect again')
    expect(asked.slice(2)).toEqual(['revoke made-1', expect.stringMatching(/^make /), 'open SECRET-2'])
    expect(keys.map((k) => k.keyId)).toEqual(['made-2', 'first', 'by-hand'])
  })

  it('never makes room with a key the phone has just said hello with, which the card has yet to read', async () => {
    localStorage.setItem(MEMORY, JSON.stringify({ handed: { keyId: 'mine', replaces: [] } }))
    keys = [key('mine', 'iPhone, 3 Nov'), key('by-hand', 'My phone', MADE), key('by-hand-unused', 'My iPad')]
    await show()
    touch('mine')
    await press('Connect again')
    expect(asked).toEqual([])
    expect(keys.map((k) => k.keyId)).toEqual(['mine', 'by-hand', 'by-hand-unused'])
    expect(screen.getByRole('alert')).toHaveTextContent('There is room for three phones.')
    expect(await screen.findByText('This iPhone is connected')).toBeInTheDocument()
  })

  it('switches nothing off when the keys cannot be read again to make room', async () => {
    connected()
    await show()
    await press('Connect again')
    await waitFor(() => expect(phones()).toHaveLength(3))
    vi.mocked(keysApi.fetchCaptureKeys).mockRejectedValueOnce(new Error('offline'))
    await press('Connect again')
    expect(asked.slice(2)).toEqual([])
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('takes no room it does not need: below the limit an unused key stays until the phone has answered', async () => {
    connected()
    keys = keys.slice(0, 1)
    await show()
    await press('Connect again')
    await press('Connect again')
    expect(asked.filter((a) => a.startsWith('revoke'))).toEqual([])
  })

  it('never makes room with a key made by hand, used or not', async () => {
    localStorage.setItem(MEMORY, JSON.stringify({ handed: { keyId: 'cancelled', replaces: [] } }))
    keys = [key('cancelled', 'iPhone, 1 Nov'), key('by-hand', 'My phone', MADE), key('by-hand-unused', 'My iPad')]
    await show()
    await press('Connect again')
    expect(asked).toEqual(['revoke cancelled', expect.stringMatching(/^make /), 'open SECRET-1'])
    expect(keys.map((k) => k.keyId)).toEqual(['made-1', 'by-hand', 'by-hand-unused'])
  })

  it('still knows the phone by the key it sends with when the new question was cancelled, then and next time', async () => {
    connected()
    const view = await show()
    await press('Connect again')
    await back()
    const unchanged = async () => {
      expect(await screen.findByText('This iPhone is connected')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Add a bank' })).toBeInTheDocument()
      expect(phones()).toEqual([
        expect.stringMatching(/^iPhone, .*not connected yet/),
        expect.stringMatching(/^This iPhoneConnected/),
        expect.stringMatching(/^My phone/),
      ])
    }
    await unchanged()
    view.unmount()
    touch('first')
    await show()
    await unchanged()
    expect(screen.queryByText('Waiting for the shortcut')).not.toBeInTheDocument()
    expect(ticked()).toBeInTheDocument()
    expect(asked.filter((a) => a.startsWith('revoke'))).toEqual([])
  })

  it('keeps what a newer press has to replace when an older answer is tidied away late', async () => {
    connected()
    keys = keys.slice(0, 1)
    await show()
    await press('Connect again')
    let answer: () => void = () => undefined
    vi.mocked(keysApi.revokeCaptureKey).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await sends('made-1')
    await sends('made-1')
    await waitFor(() => expect(keysApi.revokeCaptureKey).toHaveBeenCalledWith('first'))
    await press('Connect again')
    await act(() => {
      answer()
      return Promise.resolve()
    })
    expect(JSON.parse(localStorage.getItem(MEMORY) ?? '{}')).toMatchObject({
      handed: { keyId: 'made-2', replaces: ['made-1', 'first'] },
    })
  })

  it('tries the old key again at the next read when it could not be switched off', async () => {
    const handed = { keyId: 'new', replaces: ['old'], firstUse: MADE }
    localStorage.setItem(MEMORY, JSON.stringify({ handed }))
    keys = [key('new', 'iPhone, 3 Nov', '2026-11-04T08:00:00Z'), key('old', 'iPhone, 1 Nov', MADE)]
    vi.mocked(keysApi.revokeCaptureKey).mockRejectedValueOnce(new Error('offline'))
    await show()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await back()
    await waitFor(() => expect(keys.map((k) => k.keyId)).toEqual(['new']))
  })

  it('disconnects this phone with every key it was given, since it may hold any of them', async () => {
    connected()
    await show()
    await press('Connect again')
    await sends('made-1')
    await press('Disconnect This iPhone')
    await press('Disconnect')
    expect(revoked()).toEqual(['revoke made-1', 'revoke first'])
    expect(await screen.findByRole('button', { name: 'Connect this iPhone' })).toBeInTheDocument()
    expect(phones()).toEqual([expect.stringContaining('My phone')])
  })

  it('starts over when the phone was disconnected', async () => {
    connected()
    await show()
    await press('Disconnect This iPhone')
    await press('Disconnect')
    expect(asked).toEqual(['revoke first'])
    expect(await screen.findByRole('button', { name: 'Connect this iPhone' })).toBeInTheDocument()
    expect(phones()).toEqual([expect.stringContaining('My phone')])
  })
})

describe('the connected phones', () => {
  it('names the others by what their keys are called, with one that never answered told apart', async () => {
    keys = [key('a', 'iPhone, 3 Nov'), key('b', 'My phone', '2026-11-05T09:00:00')]
    await show()
    expect(phones()).toEqual([
      expect.stringMatching(/^iPhone, 3 NovStarted 3 Nov · not connected yet/),
      expect.stringMatching(/^My phoneConnected 3 Nov · last heard from 5 Nov at 09:00/),
    ])
  })

  it('holds the question for its way out, so a second tap on Cancel does not fall on the page', async () => {
    keys = [key('by-hand', 'My phone', MADE)]
    await show()
    setMotionDisabledForTests(false)
    await press('Disconnect My phone')
    await press('Cancel')
    expect(screen.getByRole('alertdialog', { name: 'Disconnect My phone?' })).toHaveAttribute('inert')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(asked).toEqual([])
  })

  it('asks before it cuts one off, and says why when it could not', async () => {
    keys = [key('b', 'My phone', MADE)]
    vi.mocked(keysApi.revokeCaptureKey).mockRejectedValueOnce(new ApiError('Request failed (500)', 500))
    await show()
    await press('Disconnect My phone')
    expect(screen.getByText('Disconnect My phone?')).toBeInTheDocument()
    await press('Cancel')
    expect(asked).toEqual([])
    await press('Disconnect My phone')
    await press('Disconnect')
    expect(screen.getByRole('alert')).toHaveTextContent('Request failed (500)')
    expect(phones()).toHaveLength(1)
  })

  it('says to switch an older shortcut off, and where, before the button that adds the new one', async () => {
    keys = [key('b', 'My phone', MADE)]
    await show()
    expect(screen.getByText(OLDER)).toAppearBefore(screen.getByRole('link', { name: 'Add to Shortcuts' }))
  })

  it('counts a shortcut that was built by hand here as an older one', async () => {
    keys = [key('b', 'My phone', MADE)]
    localStorage.setItem(MEMORY, JSON.stringify({ made: 'b' }))
    await show()
    expect(screen.getByText(OLDER)).toBeInTheDocument()
  })

  it.each([
    ['one this browser does not know', {}],
    ['the one built by hand here', { made: 'b' }],
  ])('says it again before another bank is added, of %s', async (_, memory) => {
    keys = [key('k', 'iPhone, 3 Nov', MADE), key('b', 'My phone', MADE)]
    localStorage.setItem(MEMORY, JSON.stringify({ handed: { keyId: 'k', replaces: [] }, ...memory }))
    await show()
    expect(screen.getByText(OLDER)).toAppearBefore(screen.getByRole('link', { name: 'Add a bank' }))
  })

  it.each([
    ['the other key was never used', [key('b', 'My phone')], {}],
    ['this phone is the only one', [key('k', 'iPhone, 3 Nov', MADE)], { handed: { keyId: 'k', replaces: [] } }],
  ])('says nothing of an older shortcut when %s', async (_, made, memory) => {
    keys = made
    localStorage.setItem(MEMORY, JSON.stringify(memory))
    await show()
    expect(screen.queryByText(OLDER)).not.toBeInTheDocument()
  })
})

describe('a phone connected from another browser', () => {
  const CONNECTED = key('k', 'iPhone, 3 Nov', MADE)
  const ELSEWHERE =
    'Not connected from here. If you connected this iPhone in Safari or the Home Screen app, leave it as it is.'
  const question = () => screen.queryByRole('group', { name: 'iPhone, 3 Nov is connected. Is it this one?' })
  const memory = () => JSON.parse(localStorage.getItem(MEMORY) ?? '{}') as Record<string, unknown>
  const revoked = () => asked.filter((a) => a.startsWith('revoke'))
  /** The phone sends with a key, and the person looks at the card. */
  const sends = async (keyId: string) => {
    touch(keyId)
    await back()
    await back()
  }

  it('asks whether the one there is is this one, before anything to do, and reads nothing more for it', async () => {
    keys = [CONNECTED, key('unused', 'iPhone, 3 Nov')]
    await show()
    expect(question()).toAppearBefore(screen.getByRole('link', { name: 'Add to Shortcuts' }))
    expect(screen.getByText('Not connected from here')).toBeInTheDocument()
    expect(screen.getByText('Answer the question above first.')).toBeInTheDocument()
    expect(keysApi.fetchCaptureKeys).toHaveBeenCalledTimes(1)
    expect(statusApi.fetchCaptureStatus).toHaveBeenCalledTimes(1)
  })

  it('asks above the check once payments arrive, with the steps still folded', async () => {
    keys = [CONNECTED]
    status({ sources: [source('northbank', new Date().toISOString())] })
    await show()
    expect(question()).toAppearBefore(screen.getByText('Last payment captured'))
    await press('Yes')
    expect(question()).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add a bank' })).toBeInTheDocument()
    expect(button('Show the steps')).toBeInTheDocument()
  })

  it.each([
    ['nobody connected one', [], {}, 'Not connected yet'],
    ['it never answered', [key('k', 'iPhone, 3 Nov')], {}, 'Not connected yet'],
    ['its key was made by hand', [key('k', 'My iPhone', MADE)], {}, 'Not connected yet'],
    ['its key has the name of another day', [key('k', 'iPhone, 5 Nov', MADE)], {}, 'Not connected yet'],
    ['it is an iPad', [key('k', 'iPad, 3 Nov', MADE)], {}, 'Not connected yet'],
    ['the person said it is another', [CONNECTED], { notThis: 'k' }, 'Not connected yet'],
    [
      'this one is connected already',
      [CONNECTED],
      { handed: { keyId: 'k', replaces: [] } },
      'Connected, waiting for the first payment',
    ],
    [
      'this one has yet to answer',
      [CONNECTED, key('new', 'iPhone, 3 Nov')],
      { handed: { keyId: 'new', replaces: [] } },
      'Waiting for the shortcut',
    ],
    ['there are two', [CONNECTED, key('b', 'iPhone, 3 Nov', MADE)], {}, 'Waiting for your first payment'],
    ['there is one made by hand too', [CONNECTED, key('b', 'My phone', MADE)], {}, 'Waiting for your first payment'],
  ])('does not ask when %s', async (_name, there, kept, title) => {
    keys = there
    localStorage.setItem(MEMORY, JSON.stringify(kept))
    await show()
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument()
    expect(screen.getByText(title)).toBeInTheDocument()
  })

  it.each([
    ['before the first payment', []],
    ['in the folded steps once payments arrive', [source('northbank', new Date().toISOString())]],
  ])('with two connected says above the steps to leave a connected phone as it is, %s', async (_name, sources) => {
    keys = [CONNECTED, key('b', 'iPhone, 3 Nov', MADE)]
    status({ sources })
    await show()
    expect(screen.getByText(ELSEWHERE)).toAppearBefore(screen.getByText('Add the Keel shortcut'))
    expect(screen.getByText(ELSEWHERE).closest('[inert]') !== null).toBe(sources.length > 0)
  })

  it('takes a yes as connected, now and next time, and leaves the focus on what it changed', async () => {
    keys = [CONNECTED]
    const view = await show()
    await press('Yes')
    const isConnected = () => {
      expect(question()).not.toBeInTheDocument()
      expect(screen.getByText('This iPhone is connected')).toBeInTheDocument()
      expect(screen.getByText('Connected, waiting for the first payment')).toBeInTheDocument()
      expect(phones()).toEqual([expect.stringMatching(/^This iPhoneConnected 3 Nov/)])
    }
    isConnected()
    expect(document.activeElement).toHaveTextContent(/^Connected, waiting for the first payment/)
    view.unmount()
    await show()
    isConnected()
    expect(asked).toEqual([])
  })

  it('takes a no as not connected, now and next time, and asks again only about another phone', async () => {
    keys = [CONNECTED]
    const view = await show()
    await press('No')
    expect(question()).not.toBeInTheDocument()
    expect(screen.getByText('Not connected yet')).toBeInTheDocument()
    expect(document.activeElement).toHaveTextContent(/^Not connected yet/)
    expect(button('Connect this iPhone')).toBeInTheDocument()
    expect(phones()).toEqual([expect.stringMatching(/^iPhone, 3 Nov/)])
    view.unmount()
    const again = await show()
    expect(question()).not.toBeInTheDocument()
    again.unmount()
    keys = [{ ...CONNECTED, keyId: 'later' }]
    await show()
    expect(question()).toBeInTheDocument()
    expect(asked).toEqual([])
  })

  it.each([
    ['none is left', [], 0],
    ['another took its place', [{ ...CONNECTED, keyId: 'later' }], 1],
  ])('starts over when the phone is disconnected elsewhere after a yes, and %s', async (_name, left, questions) => {
    keys = [CONNECTED]
    await show()
    await press('Yes')
    keys = left
    await back()
    expect(button('Connect this iPhone')).toBeInTheDocument()
    expect(screen.queryAllByRole('button', { name: 'Yes' })).toHaveLength(questions)
  })

  it('keeps the answer for the visit when the browser refuses to store it, and asks the next time', async () => {
    keys = [CONNECTED]
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const view = await show()
    await press('Yes')
    await back()
    expect(screen.getByText('This iPhone is connected')).toBeInTheDocument()
    view.unmount()
    refuse.mockRestore()
    await show()
    expect(question()).toBeInTheDocument()
  })

  it.each(['Yes', 'No'])('keeps a %s to the person who gave it', async (answer) => {
    keys = [CONNECTED]
    const as = (owner: string) => (
      <AccountOwnerContext value={owner}>
        <CaptureSetupSetting />
      </AccountOwnerContext>
    )
    const view = render(as('a@example.com'))
    await screen.findByText('Add to Shortcuts')
    await press(answer)
    view.rerender(as('b@example.com'))
    await waitFor(() => expect(question()).toBeInTheDocument())
  })

  // The answer may have been wrong, and then the key is what another phone sends with.
  it('never switches that key off by itself, however often the phone is connected again', async () => {
    keys = [CONNECTED]
    await show()
    await press('Yes')
    await press('Connect again')
    await sends('made-1')
    await sends('made-1')
    await waitFor(() => expect(memory()).toMatchObject({ handed: { keyId: 'made-1', replaces: [], claimed: 'k' } }))
    expect(phones()).toEqual([expect.stringMatching(/^This iPhone/), expect.stringMatching(/^iPhone, 3 Nov/)])
    expect(screen.queryByText(OLDER)).not.toBeInTheDocument()
    await press('Connect again')
    await sends('made-2')
    await sends('made-2')
    await waitFor(() => expect(revoked()).toEqual(['revoke made-1']))
    expect(keys.map((k) => k.keyId)).toEqual(['made-2', 'k'])
  })

  it('makes no room with it either', async () => {
    keys = [CONNECTED]
    await show()
    await press('Yes')
    keys = [CONNECTED, key('b', 'My phone', MADE), key('c', 'My iPad', MADE)]
    await back()
    await press('Connect again')
    expect(screen.getByRole('alert')).toHaveTextContent('There is room for three phones.')
    expect(asked).toEqual([])
  })

  it.each([
    ['that key and the new one it never used', [], ['revoke made-1', 'revoke k']],
    ['its new key alone, once it sends with that', ['made-1'], ['revoke made-1']],
    ['both, when it still sends with the one before', ['made-1', 'k'], ['revoke made-1', 'revoke k']],
  ])('disconnects this phone with %s', async (_name, sent, gone) => {
    keys = [CONNECTED]
    await show()
    await press('Yes')
    await press('Connect again')
    for (const keyId of sent) await sends(keyId)
    await press('Disconnect This iPhone')
    await press('Disconnect')
    expect(revoked()).toEqual(gone)
  })

  it.each(['android', 'mac', 'windows', 'linux'] as const)('asks nothing on %s, which has no Connect', async (os) => {
    vi.mocked(device.devicePlatform).mockReturnValue(os)
    keys = [CONNECTED]
    render(<CaptureSetupSetting />)
    await screen.findByText('Connected phones')
    expect(question()).not.toBeInTheDocument()
  })

  it('asks nothing above the steps by hand', async () => {
    keys = [CONNECTED]
    localStorage.setItem(MEMORY, JSON.stringify({ byHand: true }))
    render(<CaptureSetupSetting />)
    await screen.findByText('4. Add the action')
    expect(question()).not.toBeInTheDocument()
  })
})

describe('requests the app could not read', () => {
  it.each([
    [1, '1 request from your shortcut'],
    [12, '12 requests from your shortcut'],
  ])('says to add the shortcut again after %i, and nothing about fields nobody typed', async (malformed, counted) => {
    status({ malformed })
    await show()
    expect(
      screen.getByText(`${counted} in the last 7 days could not be read. Add the shortcut again, then connect it.`),
    ).toBeInTheDocument()
    expect(screen.queryByText(/check its fields/)).not.toBeInTheDocument()
  })
})

describe('once payments arrive', () => {
  const now = () => new Date().toISOString()

  it('leads with the check and the banks, and folds the steps away with the way to do it by hand', async () => {
    status({ sources: [source('northbank', now()), source('tally', null)] })
    const { container } = await show()
    expect(screen.getByText('Last payment captured')).toBeInTheDocument()
    expect(screen.getByText('northbank').parentElement).toHaveTextContent(/Last payment today at/)
    expect(screen.getByText('tally').parentElement).toHaveTextContent('No payment yet')
    const toggle = button('Show the steps')
    const fold = container.querySelector(`#${CSS.escape(toggle.getAttribute('aria-controls') ?? '')}`)
    expect(fold).toHaveAttribute('inert')
    expect(fold).toContainElement(screen.getByText('Add the Keel shortcut'))
    expect(fold).toContainElement(screen.getByText('Not working?'))
    fireEvent.click(toggle)
    expect(fold).not.toHaveAttribute('inert')
  })

  it('ticks the payment too once one has come and this phone is connected', async () => {
    status({ sources: [source('northbank', now())] })
    keys = [key('k', 'My phone', MADE)]
    const done = () => screen.getByText('Pay for something').closest('li')?.querySelector('[aria-label="Done"]')
    const first = await show()
    expect(done()).toBeNull()
    first.unmount()
    localStorage.setItem(MEMORY, JSON.stringify({ handed: { keyId: 'k', replaces: [] } }))
    await show()
    expect(done()).not.toBeNull()
  })

  it('offers to add a bank on a phone that Connect set up, and on no other', async () => {
    status({ sources: [source('northbank', now())] })
    keys = [key('k', 'My phone', MADE)]
    const first = await show()
    expect(screen.queryByRole('link', { name: 'Add a bank' })).not.toBeInTheDocument()
    first.unmount()
    localStorage.setItem(MEMORY, JSON.stringify({ handed: { keyId: 'k', replaces: [] } }))
    await show()
    expect(screen.getByRole('link', { name: 'Add a bank' })).toHaveAttribute(
      'href',
      'shortcuts://open-shortcut?name=Keel%20Capture',
    )
  })

  it('keeps saying what it can about requests nobody could read', async () => {
    status({ malformed: 2 })
    await show()
    expect(screen.getByText('Not connected yet')).toBeInTheDocument()
    expect(screen.getByText(/^2 requests from your shortcut/)).toBeInTheDocument()
  })

  it('shows why when a later read fails, and claims nothing beside it', async () => {
    await show()
    vi.mocked(statusApi.fetchCaptureStatus).mockRejectedValue(new Error('Request failed (500)'))
    await back()
    expect(await screen.findByRole('alert')).toHaveTextContent('Request failed (500)')
    expect(screen.queryByText('Not connected yet')).not.toBeInTheDocument()
  })
})

describe('setting it up by hand instead', () => {
  it('swaps to the manual steps and the key card, and back, with the focus on what undoes it', async () => {
    await show()
    await press('Set it up by hand')
    expect(screen.getByText('1. Make a key and copy it')).toBeInTheDocument()
    expect(screen.getByText('4. Add the action')).toBeInTheDocument()
    expect(button('Make a key')).toBeInTheDocument()
    expect(screen.queryByText('Connected phones')).not.toBeInTheDocument()
    expect(button('Back to the shared shortcut')).toHaveFocus()
    await press('Back to the shared shortcut')
    expect(button('Connect this iPhone')).toBeInTheDocument()
    expect(button('Set it up by hand')).toHaveFocus()
  })

  it('keeps the choice for the next visit, without taking the focus then', async () => {
    const first = await show()
    await press('Set it up by hand')
    first.unmount()
    render(<CaptureSetupSetting />)
    expect(await screen.findByText('4. Add the action')).toBeInTheDocument()
    expect(button('Back to the shared shortcut')).not.toHaveFocus()
  })

  it('offers no way back where there is no shared shortcut to go back to', async () => {
    status({ connectShortcutUrl: null })
    localStorage.setItem(MEMORY, JSON.stringify({ byHand: true }))
    render(<CaptureSetupSetting />)
    await screen.findByText('4. Add the action')
    expect(screen.queryByRole('button', { name: 'Back to the shared shortcut' })).not.toBeInTheDocument()
  })
})

describe('on each kind of device', () => {
  it.each([
    ['iphone', 'iPhone'],
    ['ipad', 'iPad'],
    ['unknown', 'iPhone'],
  ] as const)('offers Connect on %s, and calls it an %s', async (platform, word) => {
    vi.mocked(device.devicePlatform).mockReturnValue(platform)
    await show()
    await press(`Connect this ${word}`)
    expect(asked[0]).toMatch(new RegExp(`^make ${word}, `))
  })

  it.each(['android', 'mac', 'windows', 'linux'] as const)(
    'offers no Connect on %s, where it could do nothing, but lists the phones and cuts one off',
    async (platform) => {
      vi.mocked(device.devicePlatform).mockReturnValue(platform)
      keys = [key('k', 'iPhone, 3 Nov', MADE)]
      render(<CaptureSetupSetting />)
      expect(screen.getByText(/Set it up from Settings on that iPhone or iPad/)).toBeInTheDocument()
      await screen.findByText('Connected phones')
      expect(phones()).toHaveLength(1)
      expect(screen.queryByRole('button', { name: /^Connect|Make a key|by hand/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('link')).not.toBeInTheDocument()
      await press('Disconnect iPhone, 3 Nov')
      await press('Disconnect')
      expect(asked).toEqual(['revoke k'])
      expect(await screen.findByText('No phone is connected yet.')).toBeInTheDocument()
    },
  )

  it.each([
    ['the steps of the older shared shortcut when there is one', LINK, '4. Paste your key'],
    ['the steps by hand', null, '4. Add the action'],
  ])('shows %s in the iPhone app, which cannot open Shortcuts from the page', async (_name, shortcutUrl, step) => {
    vi.stubGlobal('webkit', { messageHandlers: { keel: { postMessage: vi.fn() } } })
    status({ shortcutUrl })
    render(<CaptureSetupSetting />)
    expect(await screen.findByText(step)).toBeInTheDocument()
    expect(screen.queryByText(/Connect/)).not.toBeInTheDocument()
  })

  it('is as it was, with the older shared shortcut and the key card, where only that one is set', async () => {
    status({ shortcutUrl: LINK, connectShortcutUrl: null })
    render(<CaptureSetupSetting />)
    expect(await screen.findByRole('link', { name: 'Add the shortcut' })).toHaveAttribute('href', LINK)
    expect(screen.getAllByText(/^\d+\. /)).toHaveLength(7)
    expect(button('Make a key')).toBeInTheDocument()
    expect(screen.queryByText(/Connect/)).not.toBeInTheDocument()
  })

  it('leads with Connect where both are set', async () => {
    status({ shortcutUrl: `${LINK}4` })
    await show()
    expect(screen.getByRole('link', { name: 'Add to Shortcuts' })).toHaveAttribute('href', LINK)
  })
})

it('takes the focus to the first thing to press from the card that introduces capture', async () => {
  render(
    <TipsProvider saved={[]} hasTransactions save={() => Promise.resolve()}>
      <CaptureSetupSetting />
    </TipsProvider>,
  )
  const intro = await screen.findByRole('button', { name: 'Start setup' })
  expect(screen.getByText('Takes a few minutes, once per device.')).toBeInTheDocument()
  fireEvent.click(intro)
  expect(screen.getByRole('link', { name: 'Add to Shortcuts' })).toHaveFocus()
})
