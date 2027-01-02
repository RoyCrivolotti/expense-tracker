import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchCaptureKeys, onCaptureKeysChanged, type CaptureKeyInfo } from '#src/data/captureKeysApi.ts'
import { fetchCaptureStatus, type CaptureStatus } from '#src/data/captureStatusApi.ts'
import { useAccountOwner } from '../hooks/accountOwner'
import {
  adoptUnownedSetup,
  pastedEndpoint,
  readSetupMemory,
  stepsOpen,
  writeSetupMemory,
  type SetupMemory,
} from './captureSetup'
import type { Handed } from './captureConnect'

function browserStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** What the person ticked, chose and handed over, kept in this browser under their name. */
function useSetupMemory() {
  const owner = useAccountOwner()
  const [memory, setMemory] = useState<SetupMemory>(() => {
    adoptUnownedSetup(browserStorage(), owner)
    return readSetupMemory(browserStorage(), owner)
  })
  // The newest memory, and not the one of the last render: a change that follows an answer from the server must not put
  // back what was ticked when it was asked for.
  const latest = useRef(memory)
  const remember = useCallback(
    (change: (now: SetupMemory) => Partial<SetupMemory>) => {
      const next = { ...latest.current, ...change(latest.current) }
      latest.current = next
      setMemory(next)
      writeSetupMemory(browserStorage(), next, owner)
    },
    [owner],
  )
  const setHanded = useCallback(
    (change: (now: Handed | undefined) => Handed) => remember((m) => ({ handed: change(m.handed) })),
    [remember],
  )
  /** The person's answer about a phone that another browser connected: it is this one, or it is not. */
  const answer = (
    keyId: string,
    isThis: boolean,
  ) => remember(() => (isThis ? { handed: { keyId, replaces: [], claimed: keyId } } : { notThis: keyId }))
  return { memory, remember, setHanded, answer }
}

/**
 * What the setup screen shows: whether anything has reached the app, whether a key exists, and what the person has
 * ticked or pasted. Read again when the screen comes back into view, since the person leaves it to build the shortcut,
 * and when a key is made or switched off on it.
 */
export function useCaptureSetup() {
  const [status, setStatus] = useState<CaptureStatus | null>(null)
  const [keys, setKeys] = useState<CaptureKeyInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const { memory, remember, setHanded, answer } = useSetupMemory()

  useEffect(() => {
    let current = true
    Promise.all([fetchCaptureStatus(), fetchCaptureKeys()]).then(
      ([s, k]) => {
        if (!current) return
        setStatus(s)
        setKeys(k)
        setError(null)
      },
      (e: unknown) => current && setError(e instanceof Error ? e.message : 'Something went wrong'),
    )
    return () => {
      current = false
    }
  }, [version])

  useEffect(() => {
    const again = () => setVersion((v) => v + 1)
    const onVisible = () => document.visibilityState === 'visible' && again()
    document.addEventListener('visibilitychange', onVisible)
    const off = onCaptureKeysChanged(again)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      off()
    }
  }, [])

  /** The keys alone, for a wait that asks often. One that fails says nothing: the next one, or the full read, will. */
  const recheckKeys = useCallback(() => {
    fetchCaptureKeys().then(setKeys, () => undefined)
  }, [])

  return {
    status,
    keys,
    error,
    ticks: new Set(memory.ticks),
    /** The address to show: the server's, else the one the person pasted, else none. */
    endpoint: status?.endpoint ?? pastedEndpoint(memory.endpoint),
    pasted: memory.endpoint,
    serverHasEndpoint: status ? status.endpoint !== null : true,
    tick: (
      id: string,
      on: boolean,
    ) => remember((m) => ({ ticks: on ? [...new Set([...m.ticks, id])] : m.ticks.filter((t) => t !== id) })),
    paste: (text: string) => remember(() => ({ endpoint: text })),
    recheck: () => setVersion((v) => v + 1),
    recheckKeys,
    /** What Connect has handed to this phone's shortcut, by public ids (`captureConnect.ts`). */
    handed: memory.handed,
    setHanded,
    notThis: memory.notThis,
    answer,
    made: memory.made,
    setMade: (keyId: string) => remember(() => ({ made: keyId })),
    stepsOpen: stepsOpen(memory, status?.sources),
    byHand: memory.byHand === true,
    /** Leaves the shared shortcut for the manual steps, or goes back. The ticks stay: the steps the two share keep theirs. */
    setByHand: (on: boolean) => remember(() => ({ byHand: on })),
    showSteps: (open: boolean) => remember(() => ({ steps: open ? 'open' : 'closed' })),
  }
}
