/**
 * Whether the daily removal of accounts that have had no access for 90 days is switched on: `REMOVE_UNENTITLED` set to
 * exactly `1`. The one reading of the switch: the daily Worker's sweep removes by it, and the status answer tells the page
 * by it whether to name a removal day, so the two cannot read one value differently. They are still configured apart, so
 * the setting goes on the site and on the Worker (docs/SUBSCRIPTIONS.md, "Before removal is switched on").
 */
export function removalOn(env: { REMOVE_UNENTITLED?: string | undefined }): boolean {
  return (env.REMOVE_UNENTITLED ?? '').trim() === '1'
}
