import { describe, expect, it } from 'vitest'
import type { ProjectionParams } from '#src/engine/index.ts'
import type { LineReading, ScenarioLine } from './heroLegendState'
import { heroTitleWords, hiddenTitleWords, nameCut, titleReading, type TitleReading } from './heroTitle'

const money = (cents: number) => `${cents / 100} €`
const sentence = (reading: TitleReading) => {
  const words = heroTitleWords(reading, money)
  return `${words.name}${words.lead}${words.figure}${words.after}`
}

describe('the hero title sentence', () => {
  it('says the line is hidden, and cuts its name where the figure\u2019s sentence would', () => {
    const long = 'Rent for ten years and then buy a small flat'
    const words = hiddenTitleWords(long, ['Rent for ten years and invest'])
    expect(`${words.name}${words.lead}${words.figure}${words.after}`).toBe(`${long} is hidden on the chart`)
    expect(words.cut).toBe(nameCut(long, ['Rent for ten years and invest']))
    expect(hiddenTitleWords(null).name).toBe('The unsaved draft')
  })

  it.each<[string, TitleReading, string]>([
    [
      'a saved scenario that grows',
      { name: 'Path A', startCents: 100, endCents: 900, span: { years: 30 } },
      'Path A reaches 9 € invested in 30 years',
    ],
    [
      'the unsaved draft',
      { name: null, startCents: 100, endCents: 900, span: { years: 30 } },
      'The unsaved draft reaches 9 € invested in 30 years',
    ],
    ['one year', { name: 'B', startCents: 100, endCents: 200, span: { years: 1 } }, 'B reaches 2 € invested in 1 year'],
    [
      'a calendar axis',
      { name: 'C', startCents: 100, endCents: 200, span: { calendarYear: '2056' } },
      'C reaches 2 € invested by 2056',
    ],
    [
      'a line that ends lower than it starts',
      { name: 'House now', startCents: 900, endCents: 300, span: { years: 1 } },
      'House now ends at 3 € invested in 1 year',
    ],
    [
      'a line that ends where it starts',
      { name: 'Flat', startCents: 500, endCents: 500, span: { years: 12 } },
      'Flat ends at 5 € invested in 12 years',
    ],
    [
      'a line that ends lower, on a calendar',
      { name: 'D', startCents: 900, endCents: 300, span: { calendarYear: '2031' } },
      'D ends at 3 € invested in 2031',
    ],
    [
      'a plan with nothing in it',
      { name: 'Empty', startCents: 0, endCents: 0, span: { years: 30 } },
      'Empty stays at 0 € invested for 30 years',
    ],
    [
      'a plan with nothing in it, on a calendar',
      { name: 'Empty', startCents: 0, endCents: 0, span: { calendarYear: '2056' } },
      'Empty stays at 0 € invested until 2056',
    ],
    [
      'the year a later plan starts, on a calendar',
      { name: 'Buy later', startCents: 820, endCents: 820, span: { calendarYear: '2036' }, atStart: true },
      'Buy later starts with 8.2 € invested in 2036',
    ],
    [
      'the year a plan starts, with one start day',
      { name: 'P', startCents: 820, endCents: 820, span: { years: 0 }, atStart: true },
      'P starts with 8.2 € invested',
    ],
  ])('says %s', (_case, reading, expected) => {
    expect(sentence(reading)).toBe(expected)
  })

  it('keeps the figure apart, to be set as a figure', () => {
    const words = heroTitleWords({ name: 'A', startCents: 1, endCents: 808_034_370, span: { years: 30 } }, money)
    expect(words.figure).toBe('8080343.7 €')
  })
})

describe('what the title reads off the chart', () => {
  const params = (horizonYears: number) => ({ horizonYears }) as ProjectionParams
  const line = (overrides: Partial<ScenarioLine> = {}): ScenarioLine => ({
    id: 'draft',
    scenarioId: null,
    name: 'Draft',
    color: '#000',
    dashed: true,
    params: params(5),
    offsetYears: 0,
    startsIn: null,
    endsIn: null,
    ownMoney: null,
    bought: null,
    ...overrides,
  })
  const saved = line({ id: 'saved-2', scenarioId: 2, dashed: false })
  const reading = (
    values: (number | undefined)[],
    last?: number,
  ): LineReading => ({
    id: 'r',
    color: '#000',
    values,
    ...(last !== undefined ? { last } : {}),
  })

  it('reads the line being edited at the year given, not a saved line', () => {
    const input = {
      lines: [saved, line()],
      readings: [reading([1, 2, 3]), reading([10, 20, 30, 40, 50, 60], 60)],
      years: [0, 1, 2, 3, 4, 5],
      calendarOrigin: null,
    }
    expect(titleReading(input, 'Path A', 5)).toEqual({
      name: 'Path A',
      startCents: 10,
      endCents: 60,
      span: { years: 5 },
    })
    // The chips rest earlier where a longer saved line set the axis but a shorter one is the last drawn.
    expect(titleReading(input, 'Path A', 3)).toEqual({
      name: 'Path A',
      startCents: 10,
      endCents: 40,
      span: { years: 3 },
    })
  })

  it('reads a line that has ended by that year at its own last figure and its own years', () => {
    const out = titleReading(
      {
        lines: [line({ params: params(2) })],
        readings: [reading([10, 20, 25, undefined, undefined], 25)],
        years: [0, 1, 2, 3, 4],
        calendarOrigin: null,
      },
      'Short',
      4,
    )
    expect(out).toEqual({ name: 'Short', startCents: 10, endCents: 25, span: { years: 2 } })
  })

  it('says a calendar year on a calendar axis: the year read, or the year a line ended in before it', () => {
    const lines = [line({ offsetYears: 1.5, startsIn: 'Jul 2027', endsIn: '2029', params: params(2) })]
    const years = [0, 1, 2, 3, 4, 5]
    const values = [undefined, undefined, 11, 22, undefined, undefined]
    const at = (
      index: number,
      vals = values,
    ) => titleReading({ lines, readings: [reading(vals, 30)], years, calendarOrigin: '2026-01-01' }, 'Later', index)
    expect(at(5)).toEqual({ name: 'Later', startCents: 11, endCents: 30, span: { calendarYear: '2029' } })
    expect(at(3)).toEqual({ name: 'Later', startCents: 11, endCents: 22, span: { calendarYear: '2029' } })
    expect(at(5, [...values.slice(0, 5), 33])).toEqual({
      name: 'Later',
      startCents: 11,
      endCents: 33,
      span: { calendarYear: '2031' },
    })
  })

  it('reads a later plan against its own start: in the year it starts, and in a window that ends before it', () => {
    // Starts in 2036 (axis year 10) for 20 years: the 10Y window holds its first year only, the 5Y window none of it.
    const lines = [line({ offsetYears: 10, startsIn: 'Jan 2036', endsIn: '2056', params: params(20) })]
    const first = { ...reading([undefined, undefined, undefined, undefined, undefined, 820], 3350), first: 820 }
    const at = (
      years: number[],
      values: (number | undefined)[],
      index: number,
    ) =>
      titleReading({ lines, readings: [{ ...first, values }], years, calendarOrigin: '2026-01-01' }, 'Buy later', index)
    const tenYears = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    expect(at(tenYears, [...Array<undefined>(10).fill(undefined), 820], 10)).toEqual({
      name: 'Buy later',
      startCents: 820,
      endCents: 820,
      span: { calendarYear: '2036' },
      atStart: true,
    })
    // Not started by the window's end: its own end, against its own start, so it reaches.
    const fiveYears = [0, 1, 2, 3, 4, 5]
    const before = at(fiveYears, Array<undefined>(6).fill(undefined), 5)
    expect(before).toEqual({ name: 'Buy later', startCents: 820, endCents: 3350, span: { calendarYear: '2056' } })
    expect(heroTitleWords(before!, money).lead).toBe(' reaches ')
  })

  it('has nothing to say without a line being edited, or a year to read', () => {
    const none = { readings: [reading([1])], years: [0], calendarOrigin: null }
    expect(titleReading({ ...none, lines: [saved] }, 'A', 0)).toBeNull()
    expect(titleReading({ ...none, lines: [line()] }, 'A', 3)).toBeNull()
  })
})

describe('where the hero title may cut the name', () => {
  const long = 'Keep renting and invest everything until sixty'

  it('cuts a short name only on a wide screen, and a long one on a phone too', () => {
    expect(nameCut('Path A', ['Path B'])).toBe('wide')
    expect(nameCut(long.slice(0, 45), [])).toBe('wide')
    expect(nameCut(long, ['Path B'])).toBe('always')
  })

  it('never cuts a name that starts like another for fourteen letters, and does where they part sooner', () => {
    expect(nameCut(long, ['Keep renting and invest half until sixty'])).toBe('never')
    expect(nameCut(long, ['Keep renting and save'])).toBe('never')
    expect(nameCut(long, ['Keep investing everything'])).toBe('always')
    expect(nameCut('Buy a flat in year 10 and keep investing', ['Buy a flat in year 12 and keep investing'])).toBe(
      'never',
    )
  })

  it('is not put off by the open scenario’s own saved name, and says the cut with the words', () => {
    expect(nameCut(long, [long])).toBe('always')
    const words = heroTitleWords({ name: long, startCents: 1, endCents: 2, span: { years: 3 } }, money, ['Other'])
    expect(words).toMatchObject({ name: long, lead: ' reaches ', after: ' invested in 3 years', cut: 'always' })
  })
})
