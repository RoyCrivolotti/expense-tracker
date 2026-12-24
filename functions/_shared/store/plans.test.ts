import { describe, expect, it } from 'vitest'
import { planOf } from './plans'

const SOLD = { APPLE_PRODUCT_IDS: 'com.example.keel.m1, com.example.keel.y1' }
const SETTINGS = { ...SOLD, APPLE_PRODUCT_PLANS: ' com.example.keel.m1 = monthly , com.example.keel.y1=yearly' }

describe('which plan a product is', () => {
  it.each([
    ['com.example.keel.m1', 'monthly'],
    ['com.example.keel.y1', 'yearly'],
    ['com.example.keel.w1', null],
    [null, null],
  ])('reads %s as %s', (productId, plan) => {
    expect(planOf(SETTINGS, productId)).toBe(plan)
  })

  it('is none for an id the plans name and Keel does not sell, so the two lists cannot disagree', () => {
    const plans = { APPLE_PRODUCT_PLANS: 'com.example.keel.m1=monthly,com.example.keel.old=yearly' }
    expect(planOf({ ...SOLD, ...plans }, 'com.example.keel.old')).toBeNull()
    expect(planOf(plans, 'com.example.keel.m1')).toBeNull()
  })

  it('reads an id given the same plan twice as that plan', () => {
    const plans = { APPLE_PRODUCT_PLANS: 'com.example.keel.m1=monthly, com.example.keel.m1 = monthly' }
    expect(planOf({ ...SOLD, ...plans }, 'com.example.keel.m1')).toBe('monthly')
  })

  it('is none for an id Keel sells and the plans do not name', () => {
    expect(planOf({ ...SOLD, APPLE_PRODUCT_PLANS: 'com.example.keel.m1=monthly' }, 'com.example.keel.y1')).toBeNull()
  })

  it.each([
    undefined,
    '',
    'com.example.keel.m1',
    'com.example.keel.m1=weekly',
    '=monthly',
    'com.example.keel.m1=monthly=x',
    'com.example.keel.m1=monthly,com.example.keel.m1=yearly',
    'com.example.keel.m1=yearly,com.example.keel.m1=monthly',
    'com.example.keel.m1=monthly,com.example.keel.m1=weekly',
  ])('is none from plans of %j', (setting) => {
    expect(planOf({ ...SOLD, APPLE_PRODUCT_PLANS: setting }, 'com.example.keel.m1')).toBeNull()
  })
})
