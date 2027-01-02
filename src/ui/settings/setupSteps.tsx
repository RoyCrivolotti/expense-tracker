import type { ReactNode } from 'react'
import { AddShortcutLink } from './AddShortcutStep'
import { BEFORE_ADDRESS, NO_EMPTY_HEADER, afterAddress } from './manualSteps'
import { Address } from './SetupAddress'
import type { Setup } from './SetupStep'

/** One thing to do, with what to tap or type in bold. */
export interface SetupStepSpec {
  id: string
  title: string
  body: ReactNode
}

const keyStep = (setup: Setup): SetupStepSpec => ({
  id: 'key',
  title: `Make a key and copy it${setup.keys && setup.keys.length > 0 ? ' (a key already exists)' : ''}`,
  body: (
    <p>
      In <b>Capture key</b> below, type a name for your phone and tap <b>Make a key</b>. Tap <b>Copy</b> and paste it
      into a note at once: the key is shown once.
    </p>
  ),
})

const automationStep = (): SetupStepSpec => ({
  id: 'automation',
  title: 'Check the automation is on',
  body: (
    <p>
      In Shortcuts, tap the back arrow until you see <b>Library</b>, then tap <b>Automation</b>. The switch beside your
      bank&rsquo;s name must be on. Only one that is on may be for that bank.
    </p>
  ),
})

const purchaseStep = (): SetupStepSpec => ({
  id: 'purchase',
  title: 'Make one purchase and watch the line below',
  body: (
    <p>
      Pay with your card; a small amount will do. If your phone asks whether the shortcut may connect, tap <b>Allow</b>.
    </p>
  ),
})

/** With the shortcut's share link available: add it in Shortcuts, then make the edits it needs by hand. */
export function fileSteps(
  setup: Setup,
  shortcutUrl: string,
  arrived: boolean,
  onByHand: () => void,
): SetupStepSpec[] {
  return [
    keyStep(setup),
    {
      id: 'add',
      title: 'Add the shortcut',
      body: <AddShortcutLink href={shortcutUrl} arrived={arrived} onByHand={onByHand} />,
    },
    {
      id: 'app',
      title: 'Choose your bank’s app',
      body: (
        <p>
          In Shortcuts, tap the new shortcut, then <b>Edit</b>. Beside <b>When I receive a notification from</b>, tap{' '}
          <b>App</b> and choose your bank&rsquo;s app.
        </p>
      ),
    },
    {
      id: 'paste',
      title: 'Paste your key',
      body: (
        <p>
          Under <b>Get contents of</b>, tap the round arrow, then <b>Headers</b>. Beside <b>Authorization</b>, replace{' '}
          <b>KEY_HERE</b> with the key from your note. Keep <b>Bearer</b> and the space after it. {NO_EMPTY_HEADER}
        </p>
      ),
    },
    {
      id: 'app-field',
      title: 'Check the app field',
      body: (
        <p>
          Under <b>Request Body</b>, the key <b>app</b> must have <b>App</b> beside it. If your copy has <b>source</b>{' '}
          and <b>CARD_NAME_HERE</b> instead, delete that row, tap <b>Add new field</b>, choose <b>Text</b>, and make one
          with the key <b>app</b> and the notification&rsquo;s <b>App</b>.
        </p>
      ),
    },
    automationStep(),
    purchaseStep(),
  ]
}

/** With no shared shortcut, or when adding it did not work: build it, one action at a time. */
export function manualSteps(setup: Setup): SetupStepSpec[] {
  return [
    keyStep(setup),
    ...BEFORE_ADDRESS,
    {
      id: 'url',
      title: 'Enter the address',
      body: (
        <>
          <p>
            Tap <b>Copy</b> here. In Shortcuts, tap the pale word <b>URL</b>, press and hold it, and tap <b>Paste</b>.
            Close the keyboard with its blue tick.
          </p>
          <Address setup={setup} />
        </>
      ),
    },
    ...afterAddress(),
    automationStep(),
    purchaseStep(),
  ]
}
