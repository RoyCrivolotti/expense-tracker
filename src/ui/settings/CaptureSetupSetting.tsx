import { useRef, useState, type Ref } from 'react'
import { devicePlatform, isAppleTouch } from '#src/config/device.ts'
import { inTheApp } from '#src/native/keelChannel.ts'
import { Card } from '../components/primitives'
import { useAccountOwner } from '../hooks/accountOwner'
import tabStyles from '../tabs/tabs.module.css'
import { CaptureIntro } from './CaptureIntro'
import { CaptureKeySetting } from './CaptureKeySetting'
import { Waiting } from './CaptureSetupCheck'
import styles from './CaptureSetupSetting.module.css'
import { ConnectCard } from './ConnectCard'
import { ConnectedPhones } from './ConnectedPhones'
import { OlderFirst } from './ConnectSteps'
import { Step, type Setup } from './SetupStep'
import { fileSteps, manualSteps } from './setupSteps'
import { StepsFold } from './StepsFold'
import { SwitchButton } from './SwitchButton'
import { useCaptureSetup } from './useCaptureSetup'

const SHORTCUT_LINK_PREFIX = 'https://www.icloud.com/shortcuts/'

/** The server already vets its links; only an iCloud Shortcuts address is ever used here too. */
const shared = (link: string | null | undefined): string | null =>
  link?.startsWith(SHORTCUT_LINK_PREFIX) ? link : null

/**
 * The link of the shortcut that takes its key from a button, when the deployment has one. None in the iPhone app, which
 * opens no `shortcuts:` address, so Connect could hand the key to nobody there.
 */
const connectLink = (setup: Setup): string | null => (inTheApp() ? null : shared(setup.status?.connectShortcutUrl))

const REQUIREMENT =
  'Needs an iPhone or iPad with the Shortcuts app and its notification trigger; proven on iOS 27, untested on older versions. Your version is in Settings, General, About.'
const ELSEWHERE =
  'Capture reads your bank app\u2019s notifications through a Shortcut on your iPhone or iPad. It does not exist on Android or on a computer. Set it up from Settings on that iPhone or iPad; what it captures shows here as well.'
const BY_HAND =
  'A shortcut built by hand from steps like these worked on one phone. It has not been tried on a second phone. We have not seen the iOS 27 screens beyond the trigger, so names here may differ from yours: tell us what does.'
const FROM_LINK =
  'The shortcut was installed from a shared copy on one phone and worked. It has not been tried on a second phone. The names on these screens come from that file and one phone: tell us what differs.'

/**
 * Getting a bank app's notifications into the app: how to set a phone up, a live check that the first one arrived, and the
 * phones, or the keys, that may send them. Only an iPhone or iPad can run the shortcut, so anywhere else that is known
 * not to be one gets a pointer in place of the steps. An unknown device gets the steps: a wrong guess must never hide
 * them from a phone that can use them.
 */
export function CaptureSetupSetting() {
  const owner = useAccountOwner()
  const platform = devicePlatform()
  const here = isAppleTouch(platform) || platform === 'unknown'
  // Keyed by person, so the ticks are read again when someone else signs in without the page reloading.
  return here ? <SetupOnThisDevice key={owner ?? ''} /> : <SetupElsewhere key={owner ?? ''} />
}

/** Until the status has been read nobody knows which way the setup goes, and what is drawn first would be swapped. */
const isReading = (setup: Setup): boolean => setup.status === null && setup.error === null

function SetupElsewhere() {
  const setup = useCaptureSetup()
  return (
    <>
      <Card title="Set up capture">
        <p className={tabStyles.settingHint}>{ELSEWHERE}</p>
      </Card>
      {isReading(setup) ? null : connectLink(setup) ? <ConnectedPhones setup={setup} /> : <CaptureKeySetting />}
    </>
  )
}

/** Where capture can run: the card that says what it is, then the way to set it up. Read here, once, for all of them. */
function SetupOnThisDevice() {
  const setup = useCaptureSetup()
  const start = useRef<HTMLButtonElement & HTMLAnchorElement>(null)
  const [swapped, setSwapped] = useState(false)
  // Opens the steps if they were closed and takes the focus to the first thing to press. The browser scrolls it into view
  // clear of the sticky tab bar, which the page's scroll padding allows for.
  const startSetup = () => {
    setup.showSteps(true)
    start.current?.focus()
  }
  const switchTo = (byHand: boolean) => {
    setSwapped(true)
    setup.setByHand(byHand)
  }
  if (isReading(setup)) return null
  const connectUrl = connectLink(setup)
  const shortcutUrl = shared(setup.status?.shortcutUrl)
  const byHand = setup.byHand || (connectUrl ?? shortcutUrl) === null
  if (connectUrl !== null && !byHand) {
    return (
      <>
        <CaptureIntro setup={setup} onStart={startSetup} quick />
        <ConnectCard
          setup={setup}
          shortcutUrl={connectUrl}
          start={start}
          arrived={swapped}
          onByHand={() => switchTo(true)}
        />
        <ConnectedPhones setup={setup} />
      </>
    )
  }
  return (
    <>
      <CaptureIntro setup={setup} onStart={startSetup} />
      <StepsCard
        setup={setup}
        toggle={start}
        arrived={swapped}
        shortcutUrl={byHand ? null : shortcutUrl}
        onByHand={() => switchTo(true)}
        onBack={byHand && (connectUrl ?? shortcutUrl) !== null ? () => switchTo(false) : null}
      />
      <CaptureKeySetting />
    </>
  )
}

function tickedText(
  count: number,
  ticked: number,
): string {
  return `${count} steps, ${ticked === 0 ? 'none ticked' : ticked === count ? 'all ticked' : `${ticked} ticked`}`
}

/**
 * The steps with a key to copy: those that finish the shared shortcut, or, where there is none or it did not work, those
 * that build it, with the way back to the shared one if there is.
 */
function StepsCard({
  setup,
  toggle,
  arrived,
  shortcutUrl,
  onByHand,
  onBack,
}: {
  setup: Setup
  toggle: Ref<HTMLButtonElement>
  arrived: boolean
  /** The shared shortcut to finish, or null to build one. */
  shortcutUrl: string | null
  onByHand: () => void
  onBack: (() => void) | null
}) {
  const steps = shortcutUrl === null ? manualSteps(setup) : fileSteps(setup, shortcutUrl, arrived, onByHand)
  return (
    <Card title="Set up capture">
      <div className={tabStyles.settingGroup}>
        <p className={tabStyles.settingHint}>
          Each notification that shows an amount with its currency becomes a payment for you to review; the rest are
          only counted.
        </p>
        {setup.error ? (
          <p className={tabStyles.settingError} role="alert">
            {setup.error}
          </p>
        ) : null}
        <StepsFold
          open={setup.stepsOpen}
          onToggle={() => setup.showSteps(!setup.stepsOpen)}
          toggle={toggle}
          progress={tickedText(steps.length, steps.filter((s) => setup.ticks.has(s.id)).length)}
        >
          <p className={tabStyles.settingHint}>{REQUIREMENT}</p>
          <p className={tabStyles.settingHint}>{shortcutUrl === null ? BY_HAND : FROM_LINK}</p>
          <OlderFirst setup={setup} className={tabStyles.settingHint} />
          {onBack ? (
            <div className={styles.switch}>
              <p className={tabStyles.settingHint}>
                These steps build the shortcut yourself, in place of adding the shared one. What you ticked is kept.
              </p>
              <SwitchButton label="Back to the shared shortcut" arrived={arrived} onSwitch={onBack} />
            </div>
          ) : null}
          <ol className={styles.steps}>
            {steps.map((step, i) => (
              <Step key={step.id} id={step.id} title={`${i + 1}. ${step.title}`} setup={setup}>
                {step.body}
              </Step>
            ))}
          </ol>
        </StepsFold>
        <Waiting setup={setup} />
      </div>
    </Card>
  )
}
