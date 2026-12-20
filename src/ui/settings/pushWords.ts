/**
 * Under the devices, where notifications are on and the app's own sign-in says how long this one lasts unused. `days` is
 * the server's number for this session, so a computer reads its own and a phone its own.
 */
export const stopsUnused = (days: number): string =>
  `If you don’t open Keel on this device for ${days} days, notifications stop until you sign in again. Tapping a notification counts as opening Keel.`
