/**
 * Which plan an Apple product id is, for the words of the page alone: nothing decides anything on it. Apple's answers name
 * a product and never its length, so `APPLE_PRODUCT_PLANS` says it, as `id=monthly,id=yearly`. It is read only for an id
 * `APPLE_PRODUCT_IDS` also lists, the one list of what Keel sells, so the two cannot disagree about a product: an id that
 * is in one and not the other, an id given two plans, a part that is not `id=monthly` or `id=yearly`, or no setting, is no
 * plan (null), which the page shows without a plan's name.
 */
export type Plan = 'monthly' | 'yearly'

const PLANS: ReadonlySet<string> = new Set<Plan>(['monthly', 'yearly'])

const listed = (setting: string | undefined): string[] =>
  (setting ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')

export function planOf(
  settings: { APPLE_PRODUCT_IDS?: string | undefined; APPLE_PRODUCT_PLANS?: string | undefined },
  productId: string | null,
): Plan | null {
  if (!productId || !listed(settings.APPLE_PRODUCT_IDS).includes(productId)) return null
  const named = new Set<string>()
  for (const part of listed(settings.APPLE_PRODUCT_PLANS)) {
    const sides = part.split('=').map((side) => side.trim())
    if (sides.length === 2 && sides[0] === productId) named.add(sides[1] as string)
  }
  // Settings that give one id two plans contradict themselves: naming either could tell a yearly subscriber "monthly".
  const [plan] = named
  return named.size === 1 && plan !== undefined && PLANS.has(plan) ? (plan as Plan) : null
}
