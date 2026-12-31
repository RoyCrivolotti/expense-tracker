// @vitest-environment jsdom
import { within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { reachableButton } from './reachableButton'

const page = (html: string) => {
  document.body.innerHTML = html
  return document.body
}

it.each([
  ['its text', '<button>Save</button><button>Save all</button>', 'Save'],
  ['its label before its text', '<button aria-label="Close">x</button>', 'Close'],
  ['a pattern', '<button>Add and next (2 left)</button>', /^Add (and next|transaction)/],
  ['the one in reach of two', '<div hidden><button>Save</button></div><button>Save</button>', 'Save'],
])('finds the button getByRole finds, by %s', (_, html, name) => {
  const body = page(html)
  expect(reachableButton(body, name)).toBe(within(body).getByRole('button', { name }))
})

it.each([
  ['none has the name', '<button>Save all</button>'],
  ['two have it', '<button>Save</button><button>Save</button>'],
  ['it is hidden', '<div hidden><button>Save</button></div>'],
  ['a style sheet hides it', '<style>.off { display: none }</style><div class="off"><button>Save</button></div>'],
  ['it is hidden from a screen reader', '<div aria-hidden="true"><button>Save</button></div>'],
])('refuses, as getByRole does, when %s', (_, html) => {
  const body = page(html)
  expect(() => within(body).getByRole('button', { name: 'Save' })).toThrow()
  expect(() => reachableButton(body, 'Save')).toThrow('within reach')
})

it('refuses, as getByRole does, a button element with the role of something else', () => {
  const body = page('<button role="tab">Save</button>')
  expect(() => within(body).getByRole('button', { name: 'Save' })).toThrow()
  expect(() => reachableButton(body, 'Save')).toThrow('toHaveRole')
})
