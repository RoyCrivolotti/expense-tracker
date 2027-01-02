import type { Ref } from 'react'
import type { SourceStatus } from '#src/data/captureStatusApi.ts'
import { Card } from '../components/primitives'
import tabStyles from '../tabs/tabs.module.css'
import { Waiting, type NothingYet } from './CaptureSetupCheck'
import { OPEN_SHORTCUT, SHORTCUT_NAME, handedIds, type PhoneState } from './captureConnect'
import { lastCaptureText, overall } from './captureSetup'
import styles from './ConnectCard.module.css'
import { ConnectSteps, OlderFirst } from './ConnectSteps'
import { IsItThisOne } from './IsItThisOne'
import type { Setup } from './SetupStep'
import { StepsFold } from './StepsFold'
import { SwitchButton } from './SwitchButton'
import { useConnectPhone } from './useConnectPhone'
import { useElsewhere } from './useElsewhere'

const NOTHING_YET: Record<PhoneState, NothingYet> = {
  none: { title: 'Not connected yet', body: 'Do the two steps above first.' },
  asked: {
    title: 'Waiting for the shortcut',
    body: `In Shortcuts, tap OK, then Allow if it asks. If you tapped Don\u2019t Allow, tap Connect again. If it can\u2019t find the shortcut, check that its name is still \u201c${SHORTCUT_NAME}\u201d, then tap Connect again.`,
  },
  connected: {
    title: 'Connected, waiting for the first payment',
    body: `Pay with your card; a small amount will do. If nothing arrives, open \u201c${SHORTCUT_NAME}\u201d in Shortcuts and check that your bank\u2019s app is chosen and Automation is on, then tap Connect again.`,
  },
}

function Banks({ setup, sources, canAdd }: { setup: Setup; sources: readonly SourceStatus[]; canAdd: boolean }) {
  if (sources.length === 0 && !canAdd) return null
  return (
    <div className={styles.banks}>
      <h3 className={styles.title}>Your banks</h3>
      {sources.length > 0 ? (
        <ul className={styles.list}>
          {sources.map((s) => (
            <li key={s.source}>
              <span className={styles.bank}>{s.source}</span>
              <span>
                {s.lastCaptureAt ? `Last payment ${lastCaptureText(s.lastCaptureAt, new Date())}` : 'No payment yet'}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {canAdd ? (
        <>
          <OlderFirst setup={setup} own={[...handedIds(setup.handed), setup.handed?.claimed ?? '']} />
          <a className={styles.second} href={OPEN_SHORTCUT}>
            Add a bank
          </a>
          <p>In the shortcut, tap Edit, then + beside your bank&rsquo;s app.</p>
        </>
      ) : null}
    </div>
  )
}

function ByHand({ arrived, onByHand }: { arrived: boolean; onByHand: () => void }) {
  return (
    <div className={styles.byHand}>
      <span>Not working?</span>
      <SwitchButton label="Set it up by hand" arrived={arrived} onSwitch={onByHand} />
    </div>
  )
}

/**
 * Setting up this phone with the shared shortcut: add it, connect it, pay. What it waits for leads once a payment has
 * arrived, with the steps folded away under it.
 */
export function ConnectCard({
  setup,
  arrived,
  onByHand,
  ...add
}: {
  setup: Setup
  shortcutUrl: string
  /** Where "Start setup" of the card above takes the focus. */
  start: Ref<HTMLAnchorElement>
  arrived: boolean
  onByHand: () => void
}) {
  const phone = useConnectPhone(setup)
  const sources = setup.status?.sources ?? []
  const captured = Boolean(overall(sources)?.lastCaptureAt)
  const { ask, several, nothingYet, box, answer } = useElsewhere(setup, phone.state)
  const steps = <ConnectSteps setup={setup} phone={phone} {...add} captured={captured} elsewhere={several} />
  // After Connect again too, on a phone that was connected already: what to tap in Shortcuts is the same.
  const check = (
    <Waiting
      setup={setup}
      nothingYet={nothingYet ?? NOTHING_YET[phone.waiting ? 'asked' : phone.state]}
      asking={phone.waiting}
      box={box}
    />
  )
  const banks = <Banks setup={setup} sources={sources} canAdd={phone.state === 'connected'} />
  return (
    <Card title="Bank payments, filled in for you">
      <div className={`${tabStyles.settingGroup} ${styles.card}`}>
        <p className={tabStyles.settingHint}>
          When your bank&rsquo;s app tells you about a payment, Keel puts it in To review.
        </p>
        {setup.error ? (
          <p className={tabStyles.settingError} role="alert">
            {setup.error}
          </p>
        ) : null}
        {ask ? <IsItThisOne phone={ask} onAnswer={answer} /> : null}
        {captured ? (
          <>
            {check}
            {banks}
            <StepsFold open={setup.stepsOpen} onToggle={() => setup.showSteps(!setup.stepsOpen)}>
              {steps}
              <ByHand arrived={arrived} onByHand={onByHand} />
            </StepsFold>
          </>
        ) : (
          <>
            {steps}
            {check}
            {banks}
            <ByHand arrived={arrived} onByHand={onByHand} />
          </>
        )}
      </div>
    </Card>
  )
}
