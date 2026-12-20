import { MAX_NAMED_PUSH_DEVICES, PUSH_DEVICE_ID } from '#src/domain/pushDeviceId.ts'
import { HttpError } from '../http'

/**
 * The push devices a page that finishes a sign-in says are its own, or undefined when it does not say, as a page loaded
 * before it could: the server then goes by the cookie. An empty list is an answer, that this browser has none, since
 * two browsers can send the same old cookie and the device found by it may be the other one's.
 */
export type NamedDevices = readonly string[] | undefined

const isNamed = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= MAX_NAMED_PUSH_DEVICES &&
  value.every((id) => typeof id === 'string' && PUSH_DEVICE_ID.test(id))

/** Takes `pushDevices` out of the body of a sign-in; the rest is for whoever reads that body, which knows its fields. */
export function takeNamedDevices(body: unknown): { named: NamedDevices; rest: unknown } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { named: undefined, rest: body }
  const { pushDevices, ...rest } = body as Record<string, unknown>
  if (pushDevices === undefined) return { named: undefined, rest }
  if (!isNamed(pushDevices)) throw new HttpError(400, 'pushDevices must be a short list of push subscription ids')
  return { named: pushDevices, rest }
}
