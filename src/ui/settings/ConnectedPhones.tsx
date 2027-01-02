import { useState } from 'react'
import { announceCaptureKeysChanged, revokeCaptureKey, type CaptureKeyInfo } from '#src/data/captureKeysApi.ts'
import { devicePlatform } from '#src/config/device.ts'
import { ConfirmSheet } from '../components/ConfirmSheet'
import { PresenceValue } from '../components/Presence'
import { Card } from '../components/primitives'
import { shortDayLabel } from '../format'
import { EXIT_MS } from '../hooks/motion'
import tabStyles from '../tabs/tabs.module.css'
import { deviceWord, handedIds, sendingKey } from './captureConnect'
import keyStyles from './CaptureKeySetting.module.css'
import { lastCaptureText } from './captureSetup'
import styles from './ConnectCard.module.css'
import { failureText } from './failureText'
import { localDayOf } from './localDay'
import type { Setup } from './SetupStep'

function lastHeard(key: CaptureKeyInfo): string {
  const made = shortDayLabel(localDayOf(key.createdAt))
  return key.lastUsedAt
    ? `Connected ${made} · last heard from ${lastCaptureText(key.lastUsedAt, new Date())}`
    : `Started ${made} · not connected yet`
}

/** Cutting a phone off: which one the person is being asked about, and what became of the last. */
function useDisconnect(keysOf: (phone: CaptureKeyInfo) => CaptureKeyInfo[]) {
  const [asking, ask] = useState<CaptureKeyInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const disconnect = async (key: CaptureKeyInfo) => {
    ask(null)
    setBusy(true)
    setFailed(null)
    try {
      await Promise.all(keysOf(key).map((k) => revokeCaptureKey(k.keyId)))
    } catch (e) {
      setFailed(failureText(e))
    } finally {
      announceCaptureKeysChanged()
      setBusy(false)
    }
  }
  return { asking, ask, busy, failed, disconnect }
}

function PhoneRow({
  phone,
  name,
  busy,
  onDisconnect,
}: {
  phone: CaptureKeyInfo
  name: string
  busy: boolean
  onDisconnect: () => void
}) {
  return (
    <li className={styles.phone}>
      <span className={keyStyles.name}>
        <span className={styles.bank}>{name}</span>
        <span className={keyStyles.meta}>{lastHeard(phone)}</span>
      </span>
      <button
        type="button"
        className={keyStyles.revoke}
        disabled={busy}
        aria-label={`Disconnect ${name}`}
        onClick={onDisconnect}
      >
        Disconnect
      </button>
    </li>
  )
}

/**
 * The phones that may send payments, each by the key it was given, which is never shown. It is where one that was lost
 * is cut off, from any browser, so it shows on a computer too.
 */
export function ConnectedPhones({ setup }: { setup: Pick<Setup, 'keys' | 'handed'> }) {
  const { handed } = setup
  const phones = setup.keys ?? []
  const here = sendingKey(handed, setup.keys)?.keyId ?? handed?.keyId
  // This phone may hold any of the keys Connect gave it, so all of them go with it. One the person only said is this
  // phone's goes when it is the one in the row, and may be another phone's when it is not.
  const { asking, ask, busy, failed, disconnect } = useDisconnect((phone) =>
    phone.keyId === here
      ? phones.filter((k) => k.keyId === here || (handedIds(handed).includes(k.keyId) && k.keyId !== handed?.claimed))
      : [phone],
  )
  const nameOf = (key: CaptureKeyInfo) => (key.keyId === here ? `This ${deviceWord(devicePlatform())}` : key.label)
  return (
    <>
      <Card title="Connected phones">
        <div className={tabStyles.settingGroup}>
          <p className={tabStyles.settingHint}>
            {phones.length > 0 ? 'Disconnect a phone you no longer use, or have lost.' : 'No phone is connected yet.'}
          </p>
          {failed ? (
            <p className={tabStyles.settingError} role="alert">
              {failed}
            </p>
          ) : null}
          {phones.length > 0 ? (
            <ul className={keyStyles.list}>
              {phones.map((key) => (
                <PhoneRow key={key.keyId} phone={key} name={nameOf(key)} busy={busy} onDisconnect={() => ask(key)} />
              ))}
            </ul>
          ) : null}
        </div>
      </Card>
      <PresenceValue value={asking} exitMs={EXIT_MS.sheet}>
        {(shown) => (
          <ConfirmSheet
            title={`Disconnect ${nameOf(shown)}?`}
            message="Its payments stop reaching Keel until you connect it again."
            confirmLabel="Disconnect"
            destructive
            onCancel={() => ask(null)}
            onConfirm={() => void disconnect(shown)}
          />
        )}
      </PresenceValue>
    </>
  )
}
