import type { ReactNode, Ref } from 'react'
import { devicePlatform } from '#src/config/device.ts'
import tabStyles from '../tabs/tabs.module.css'
import { SHORTCUT_NAME, deviceWord } from './captureConnect'
import styles from './ConnectCard.module.css'
import type { Setup } from './SetupStep'
import type { useConnectPhone } from './useConnectPhone'

/** The tick that says the link was followed. Its own word: an earlier shortcut was added under another one. */
const ADDED = 'keel-shortcut'

function Step({
  n,
  done = false,
  title,
  children,
}: {
  n: number
  done?: boolean
  title: string
  children?: ReactNode
}) {
  return (
    <li className={styles.step}>
      <span className={done ? `${styles.mark} ${styles.done}` : styles.mark}>
        {done ? <span role="img" aria-label="Done" className={styles.tick} /> : n}
      </span>
      <div className={styles.body}>
        <h3 className={styles.title}>{title}</h3>
        {children}
      </div>
    </li>
  )
}

/** Whether a key this browser did not hand over has sent something: a shortcut from before Connect, or another phone. */
const othersSend = ({ keys, handed }: Setup): boolean =>
  (keys ?? []).some((k) => k.lastUsedAt && k.keyId !== handed?.keyId && !handed?.replaces.includes(k.keyId))

interface StepProps {
  setup: Setup
  phone: ReturnType<typeof useConnectPhone>
  device: string
  added: boolean
}

function AddStep({
  setup,
  phone,
  device,
  added,
  shortcutUrl,
  start,
}: StepProps & { shortcutUrl: string; start: Ref<HTMLAnchorElement> }) {
  const connected = phone.state === 'connected'
  return (
    <Step n={1} done={added} title={added ? 'Keel shortcut added' : 'Add the Keel shortcut'}>
      <p>
        {added
          ? `Leave its name as \u201c${SHORTCUT_NAME}\u201d.`
          : 'When Shortcuts asks, choose your bank\u2019s app and switch the shortcut on.'}
      </p>
      {/* One element in both states: the tap that ticks the step is the one that follows the link, and a link taken out
          of the page while it is being followed goes nowhere. */}
      <a
        ref={start}
        className={added ? styles.again : styles.main}
        href={shortcutUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => setup.tick(ADDED, true)}
      >
        {added ? 'Add it again' : 'Add to Shortcuts'}
      </a>
      {connected ? null : <p>If Shortcuts says it can&rsquo;t be opened, try once more.</p>}
      {!connected && othersSend(setup) ? (
        <p>
          If another shortcut on this {device} listens to the same bank, turn one off, or each payment arrives twice.
        </p>
      ) : null}
    </Step>
  )
}

function ConnectStep({ phone, device, added }: Omit<StepProps, 'setup'>) {
  const connected = phone.state === 'connected'
  // A phone that was connected already loses its tick until it answers again, which is how the person sees that it did.
  return (
    <Step
      n={2}
      done={connected && !phone.waiting}
      title={connected ? `This ${device} is connected` : `Connect this ${device}`}
    >
      <button
        type="button"
        className={added && phone.state === 'none' ? styles.main : styles.second}
        aria-disabled={phone.busy}
        onClick={phone.connect}
      >
        {phone.state === 'none' ? `Connect this ${device}` : 'Connect again'}
      </button>
      {phone.failed ? (
        <p className={tabStyles.settingError} role="alert">
          {phone.failed}
        </p>
      ) : null}
      {/* While it waits the box says this too, but it can be above the top of the screen. */}
      <p>
        {connected && !phone.waiting
          ? 'Do this if you add the shortcut again.'
          : 'Shortcuts opens and asks you to tap OK.'}
      </p>
    </Step>
  )
}

/** Add it, connect it, pay: each with its number, or a tick once it is known to be done. */
export function ConnectSteps({
  setup,
  phone,
  captured,
  ...add
}: Pick<StepProps, 'setup' | 'phone'> & { shortcutUrl: string; start: Ref<HTMLAnchorElement>; captured: boolean }) {
  const shared = {
    phone,
    device: deviceWord(devicePlatform()),
    added: phone.state === 'connected' || setup.ticks.has(ADDED),
  }
  return (
    <ol className={styles.steps}>
      <AddStep setup={setup} {...shared} {...add} />
      <ConnectStep {...shared} />
      <Step n={3} done={captured && phone.state === 'connected'} title="Pay for something" />
    </ol>
  )
}
