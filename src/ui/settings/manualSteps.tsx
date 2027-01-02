import type { ReactNode } from 'react'
import type { SetupStepSpec } from './setupSteps'

/**
 * Said where the header is set: an empty row under Headers makes Cloudflare refuse the request before the app sees it,
 * so nothing on the app's side can count or report it.
 */
export const NO_EMPTY_HEADER: ReactNode = (
  <>
    Leave no empty row under <b>Headers</b>, or nothing arrives.
  </>
)

/** The manual steps that come before the address: the trigger, its app and the action. */
export const BEFORE_ADDRESS: SetupStepSpec[] = [
  {
    id: 'trigger',
    title: 'Start the shortcut',
    body: (
      <p>
        Open the <b>Shortcuts</b> app and tap <b>+</b>. If it asks you to describe a shortcut, tap <b>Edit</b>. Under
        the <b>Search</b> field, tap <b>Automation</b>, then scroll down and tap <b>Notification</b>.
      </p>
    ),
  },
  {
    id: 'app',
    title: 'Choose the bank’s app',
    body: (
      <p>
        Tap the pale word <b>App</b> and choose your bank&rsquo;s app. Leave <b>Add Filter</b> alone.
      </p>
    ),
  },
  {
    id: 'action',
    title: 'Add the action',
    body: (
      <p>
        Tap <b>Search</b> at the bottom and type <b>Get Contents of URL</b>. Tap it in the results.
      </p>
    ),
  },
]

const SETTINGS: SetupStepSpec[] = [
  {
    id: 'method',
    title: 'Set the method',
    body: (
      <p>
        Tap the round arrow after the address, then change <b>GET</b> to <b>POST</b>. If the address looks cut off, go
        back, open the shortcut again and tap <b>Edit</b>.
      </p>
    ),
  },
  {
    id: 'header',
    title: 'Add the key',
    body: (
      <p>
        Copy your key from your note. In Shortcuts, tap <b>Headers</b>, then <b>Add new header</b>. Tap <b>Key</b> and
        type <b>Authorization</b>. Tap <b>Text</b>, type <b>Bearer</b> and a space, then paste the key.{' '}
        {NO_EMPTY_HEADER}
      </p>
    ),
  },
]

/** One more JSON field taken from the notification, filled in as the first one was. */
function field(
  key: string,
  variable: string,
  more?: ReactNode,
): SetupStepSpec {
  return {
    id: `field-${key}`,
    title: `Add the ${key} field`,
    body: (
      <p>
        The same again, with <b>{key}</b> as the key and <b>{variable}</b> under &ldquo;Get&rdquo;.
        {more ? <> {more}</> : null}
      </p>
    ),
  }
}

const FIELDS: SetupStepSpec[] = [
  {
    id: 'field-app',
    title: 'Add the app field',
    body: (
      <>
        <p>
          Under <b>Request Body</b>, which says JSON, tap <b>Add new field</b> and choose <b>Text</b>. Tap <b>Key</b>{' '}
          and type <b>app</b>.
        </p>
        <p>
          Tap <b>Text</b>. In the row of names above the keyboard, swipe to the last one, <b>Notification</b>, and tap
          it. Tap the blue tick, then the blue word <b>Notification</b>. Under &ldquo;Get&rdquo;, choose <b>App</b>,
          then swipe the sheet down.
        </p>
      </>
    ),
  },
  field('title', 'Title'),
  field('body', 'Body'),
  field(
    'date',
    'Date',
    <>
      Before you close the sheet, swipe up, set <b>Date Format</b> to <b>ISO 8601</b> and switch on <b>ISO 8601 Time</b>
      .
    </>,
  ),
]

const SAVE: SetupStepSpec = {
  id: 'save',
  title: 'Name it',
  body: (
    <p>
      Tap the name at the top, then <b>Rename</b>, and type your bank&rsquo;s name. Tap the blue tick, then the back
      arrow: it is saved.
    </p>
  ),
}

/** The manual steps after the address. */
export function afterAddress(): SetupStepSpec[] {
  return [...SETTINGS, ...FIELDS, SAVE]
}
