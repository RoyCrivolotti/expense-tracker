import { devicePlatform, isAppleTouch } from '#src/config/device.ts'

export function isNativeDatePicker(): boolean {
  return isAppleTouch(devicePlatform())
}
