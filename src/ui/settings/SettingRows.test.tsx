import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ActionRow, PickerRow, SelectRow, SettingGroup, TextRow, ValueRow } from './SettingRows'

const OPTIONS = [
  { value: 'a', label: 'Apples (a long explanation)', short: 'Apples' },
  { value: 'b', label: 'Bananas' },
]

describe('SettingGroup', () => {
  it('shows its title, its rows and the lines under it', () => {
    render(
      <SettingGroup title="Fruit" footer={<p>Only ripe ones.</p>}>
        <ValueRow label="Count">3</ValueRow>
      </SettingGroup>,
    )
    expect(screen.getByRole('heading', { name: 'Fruit' })).toBeInTheDocument()
    expect(screen.getByText('Count').parentElement).toHaveTextContent('Count3')
    expect(screen.getByText('Only ripe ones.')).toBeInTheDocument()
  })

  it('can stand without a title or a footer', () => {
    const { container } = render(
      <SettingGroup>
        <ValueRow label="Count">3</ValueRow>
      </SettingGroup>,
    )
    expect(container.querySelector('h2')).toBeNull()
  })
})

describe('SelectRow', () => {
  it('is a select named by its row alone, showing the short value and a chevron', () => {
    render(<SelectRow label="Fruit" value="a" options={OPTIONS} onChange={vi.fn()} />)
    const select = screen.getByRole('combobox', { name: 'Fruit' })
    const row = select.parentElement!
    expect(screen.getByText('Apples', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Apples (a long explanation)' })).toBeInTheDocument()
    expect(row.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('hides the value it shows from screen readers, since the select already says it', () => {
    render(<SelectRow label="Fruit" value="b" options={OPTIONS} onChange={vi.fn()} />)
    expect(screen.getByText('Bananas', { selector: 'span' })).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('combobox', { name: 'Fruit' })).toHaveDisplayValue('Bananas')
  })

  it('shows the full label when there is no short one, and says what was chosen', () => {
    const onChange = vi.fn()
    render(<SelectRow label="Fruit" value="b" options={OPTIONS} onChange={onChange} />)
    const select = screen.getByRole('combobox', { name: 'Fruit' })
    expect(screen.getByText('Bananas', { selector: 'span' })).toBeInTheDocument()
    fireEvent.change(select, { target: { value: 'a' } })
    expect(onChange).toHaveBeenCalledWith('a')
  })

  it('shows no value rather than a wrong one when the value is not among the options', () => {
    render(<SelectRow label="Fruit" value="z" options={OPTIONS} onChange={vi.fn()} />)
    expect(screen.getByText('Fruit').nextElementSibling).toHaveTextContent(/^$/)
    expect(screen.queryByText('Apples', { selector: 'span' })).toBeNull()
  })
})

describe('PickerRow', () => {
  it("hands the picker's button a class and draws a chevron", () => {
    render(<PickerRow label="Day" control={(className) => <button className={className}>3rd</button>} />)
    const button = screen.getByRole('button', { name: '3rd' })
    expect(button.className).not.toBe('')
    expect(button.parentElement!.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })
})

describe('TextRow', () => {
  it('is the label of its whole row, so a tap anywhere on it reaches the field', () => {
    render(<TextRow label="Your name" value="Sam" onChange={vi.fn()} onBlur={vi.fn()} />)
    const field = screen.getByLabelText('Your name')
    expect(field.closest('label')).toBe(screen.getByText('Your name').parentElement)
  })

  it('is a text field named by its row, saved when the field is left', () => {
    const onChange = vi.fn()
    const onBlur = vi.fn()
    render(
      <TextRow label="Your name" value="" placeholder="e.g. Sam" maxLength={5} onChange={onChange} onBlur={onBlur} />,
    )
    const field = screen.getByLabelText('Your name')
    expect(field).toHaveAttribute('placeholder', 'e.g. Sam')
    expect(field).toHaveAttribute('maxLength', '5')
    fireEvent.change(field, { target: { value: 'Sam' } })
    expect(onChange).toHaveBeenCalledWith('Sam')
    fireEvent.blur(field)
    expect(onBlur).toHaveBeenCalled()
  })
})

/** The declarations of one rule of SettingRows.module.css, without comments. */
function rule(selector: string): string {
  const css = readFileSync(resolve(process.cwd(), 'src/ui/settings/SettingRows.module.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]?.trim() === selector)
  expect(found).toHaveLength(1)
  return found[0]?.[2] ?? ''
}

// jsdom lays nothing out, so the fit itself is measured in both browsers (see the PR); these keep the rules it rests on.
describe('a row that runs out of room', () => {
  it('moves its value and chevron, together, to a line of their own rather than squeezing or cutting them', () => {
    expect(rule('.row')).toMatch(/flex-wrap:\s*wrap;/)
    expect(rule('.end')).toMatch(/flex:\s*0 0 auto;/)
    expect(rule('.end')).toMatch(/max-width:\s*100%;/)
  })

  it('wraps a value between words and never holds it on one line past the card', () => {
    expect(rule('.value')).not.toMatch(/nowrap|anywhere/)
    expect(rule('.value')).toMatch(/overflow-wrap:\s*break-word;/)
    expect(rule('.name')).toMatch(/min-width:\s*min-content;/)
  })
})

describe('ActionRow', () => {
  it('is a button named by its words that acts on a tap, with a chevron only when it opens something', () => {
    const onClick = vi.fn()
    render(
      <>
        <ActionRow opens onClick={onClick}>
          Run setup again
        </ActionRow>
        <ActionRow onClick={onClick}>Download template</ActionRow>
      </>,
    )
    const opens = screen.getByRole('button', { name: 'Run setup again' })
    fireEvent.click(opens)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(opens.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('button', { name: 'Download template' }).querySelector('svg')).toBeNull()
  })

  it('passes on what the caller says of the button, such as why it is switched off', () => {
    render(
      <>
        <p id="why">Needs a connection.</p>
        <ActionRow aria-disabled aria-describedby="why" className="extra">
          Export all
        </ActionRow>
        <ActionRow disabled>Choose file</ActionRow>
      </>,
    )
    const off = screen.getByRole('button', { name: 'Export all' })
    expect(off).toHaveAttribute('aria-disabled', 'true')
    expect(off).toHaveAccessibleDescription('Needs a connection.')
    expect(off.className).toContain('extra')
    expect(off).toHaveAttribute('type', 'button')
    expect(screen.getByRole('button', { name: 'Choose file' })).toBeDisabled()
  })
})
