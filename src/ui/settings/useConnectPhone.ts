import { useEffect, useRef, useState } from 'react'
import { devicePlatform } from '#src/config/device.ts'
import { ApiError } from '#src/data/apiClient.ts'
import {
  announceCaptureKeysChanged,
  createCaptureKey,
  fetchCaptureKeys,
  revokeCaptureKey,
} from '#src/data/captureKeysApi.ts'
import { MAX_ACTIVE_CAPTURE_KEYS } from '#src/domain/ports/captureKeys.ts'
import { useHoldUpdateReload } from '../hooks/updateReloadHold'
import { handedIds, keyLabel, openShortcutsWith, phoneState, sendsWithNewest, unanswered } from './captureConnect'
import { failureText } from './failureText'
import type { Setup } from './SetupStep'

/** How often, and how many times, the keys are read while the phone has yet to answer: two minutes in all. */
const ASK_EVERY_MS = 3000
const ASKS = 40

/** True of three keys no phone ever used as well, which is what three lost answers leave behind. */
const TOO_MANY = 'There is room for three phones. Disconnect one below, then connect this one.'

/** Reads the keys again and again while the phone has its key and has not used it, and the page is in front. */
function useWaitForPhone(
  waiting: boolean,
  keyId: string | undefined,
  recheckKeys: () => void,
) {
  useEffect(() => {
    if (!waiting) return
    let left = ASKS
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      recheckKeys()
      if (--left === 0) clearInterval(timer)
    }, ASK_EVERY_MS)
    return () => clearInterval(timer)
  }, [waiting, keyId, recheckKeys])
}

/**
 * Once a payment has come in with the phone's new key, the ones Connect gave it before are switched off, and not a moment
 * earlier: until then it may still be sending with the old one. One that could not be switched off is tried at the next
 * read, and one the person only said is this phone's stays.
 */
function useRetireReplaced({ handed, keys, setHanded }: Setup) {
  const busy = useRef(false)
  const used = keys?.find((k) => k.keyId === handed?.keyId)?.lastUsedAt
  useEffect(() => {
    if (!used || !handed?.replaces.length || handed.firstUse) return
    setHanded((now) => (now?.keyId === handed.keyId ? { ...now, firstUse: used } : (now ?? handed)))
  }, [used, handed, setHanded])
  useEffect(() => {
    if (!handed?.replaces.length || !sendsWithNewest(handed, keys) || busy.current) return
    const live = handed.replaces.filter((id) => id !== handed.claimed && keys?.some((k) => k.keyId === id))
    busy.current = true
    void Promise.all(live.map((id) => revokeCaptureKey(id)))
      .then(
        () => {
          // Connect may have been pressed again since: what that press has to replace stays.
          setHanded((now) => (now?.keyId === handed.keyId ? { ...now, replaces: [] } : (now ?? handed)))
          if (live.length > 0) announceCaptureKeysChanged()
        },
        () => undefined,
      )
      .finally(() => {
        busy.current = false
      })
  }, [handed, keys, setHanded])
}

/**
 * Connect: makes a key and hands it to the shortcut on this phone. The key is in the one call that makes it and in the
 * address that hands it over, and in nothing that outlives them: no state, no storage, no message.
 */
export function useConnectPhone(setup: Setup) {
  const { handed, keys, setHanded, recheckKeys } = setup
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const pressed = useRef(false)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  // A reload now would drop the key after it was made and before the phone has it.
  useHoldUpdateReload(busy)
  useWaitForPhone(unanswered(handed, keys), handed?.keyId, recheckKeys)
  useRetireReplaced(setup)

  /**
   * With no room for another key, the ones handed over here that no phone ever used make it. The keys are read again for
   * that: the phone may have said hello since the card read them, and would be left with a key that is switched off.
   */
  const makeRoom = async () => {
    if (!handed || !keys || keys.length < MAX_ACTIVE_CAPTURE_KEYS) return
    const mine = handedIds(handed)
    const unused = (await fetchCaptureKeys()).filter((k) => mine.includes(k.keyId) && !k.lastUsedAt)
    await Promise.all(unused.map((k) => revokeCaptureKey(k.keyId)))
  }

  const connect = async () => {
    // Not the state, which a second tap can beat: two keys would be made, and two questions asked.
    if (pressed.current) return
    pressed.current = true
    setBusy(true)
    setFailed(null)
    try {
      await makeRoom()
      // With room, one request between the tap and the jump, since iOS lets a page open another app only shortly after a tap.
      const made = await createCaptureKey(keyLabel(devicePlatform(), new Date()))
      // The person has gone to another screen, and Shortcuts must not open over that one.
      if (!here.current) return void (await revokeCaptureKey(made.keyId))
      // Kept before the jump: iOS may end the page while Shortcuts is in front.
      setHanded((now) => ({
        keyId: made.keyId,
        replaces: handedIds(now),
        ...(now?.claimed ? { claimed: now.claimed } : {}),
      }))
      openShortcutsWith(made.key)
      setTried(true)
      announceCaptureKeysChanged()
    } catch (e) {
      const full = e instanceof ApiError && e.status === 409
      setFailed(full ? TOO_MANY : failureText(e))
      // A key whose answer was lost is in the list all the same.
      recheckKeys()
    } finally {
      pressed.current = false
      setBusy(false)
    }
  }

  return {
    state: phoneState(handed, keys),
    /** Connect was pressed on this visit, and the phone has not answered that press. */
    waiting: tried && unanswered(handed, keys),
    busy,
    failed,
    connect: () => void connect(),
  }
}
