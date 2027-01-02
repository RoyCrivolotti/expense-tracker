import type { ReactNode, Ref } from 'react'
import { devicePlatform } from '#src/config/device.ts'
import tabStyles from '../tabs/tabs.module.css'
import { SHORTCUT_NAME, deviceWord, handedIds } from './captureConnect'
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

/**
 * Said before a shortcut starts to listen to a bank, and only to a person who may have an older one: two that listen to one
 * bank send each payment twice. `own` are the keys of the shortcut being set up, which is no older one: another that has
 * sent something is a shortcut from before, or another phone. The one Connect set up has a name to look for.
 */
export function OlderFirst({
  setup,
  own,
  className,
}: {
  setup: Pick<Setup, 'keys' | 'handed'>
  own: readonly string[]
  className?: string | undefined
}) {
  const others = (setup.keys ?? []).filter((k) => k.lastUsedAt && !own.includes(k.keyId))
  if (others.length === 0) return null
  const connects = others.every((k) => handedIds(setup.handed).includes(k.keyId))
  return (
    <p className={className}>
      If {connects ? `\u201c${SHORTCUT_NAME}\u201d` : 'an older shortcut'} on this {deviceWord(devicePlatform())} sends
      the same bank&rsquo;s payments, switch it off first, or each one arrives twice. Its switch is in Shortcuts, under
      Library, then Automation.
    </p>
  )
}

interface StepProps {
  setup: Setup
  phone: ReturnType<typeof useConnectPhone>
  device: string
  added: boolean
}

function AddStep({
  setup,
  phone,
  added,
  shortcutUrl,
  start,
}: Omit<StepProps, 'device'> & { shortcutUrl: string; start: Ref<HTMLAnchorElement> }) {
  const connected = phone.state === 'connected'
  return (
    <Step n={1} done={added} title={added ? 'Keel shortcut added' : 'Add the Keel shortcut'}>
      {connected ? null : <OlderFirst setup={setup} own={handedIds(setup.handed)} />}
      <p>
        {added
          ? `Leave its name as \u201c${SHORTCUT_NAME}\u201d. To add it again, delete it first.`
          : 'When Shortcuts asks, choose your bank\u2019s app, then turn on Automation.'}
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
  elsewhere,
  ...add
}: Pick<StepProps, 'setup' | 'phone'> & {
  shortcutUrl: string
  start: Ref<HTMLAnchorElement>
  captured: boolean
  /** More than one phone is connected and this may be one of them, so said before the person does it all again. */
  elsewhere: boolean
}) {
  const shared = { phone, added: phone.state === 'connected' || setup.ticks.has(ADDED) }
  const device = deviceWord(devicePlatform())
  return (
    <>
      {elsewhere ? (
        <p className={tabStyles.settingHint}>
          Not connected from here. If you connected this {device} in Safari or the Home Screen app, leave it as it is.
        </p>
      ) : null}
      <ol className={styles.steps}>
        <AddStep setup={setup} {...shared} {...add} />
        <ConnectStep {...shared} device={device} />
        <Step n={3} done={captured && phone.state === 'connected'} title="Pay for something" />
      </ol>
    </>
  )
}
