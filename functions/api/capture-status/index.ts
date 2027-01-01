import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { captureStatus } from '#src/domain/application/captureStatusService.ts'
import { json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'

/**
 * What the setup screen needs to say whether a phone is sending: the last capture and the week's counts per bank app,
 * the address of the capture Worker for this environment, and the Shortcut's share link when one is set. Reads only, for the signed-in person alone.
 */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  try {
    return json(
      await captureStatus(
        createD1CaptureRepository(context.env),
        context.data.owner,
        context.env.CAPTURE_ENDPOINT,
        { shortcut: context.env.CAPTURE_SHORTCUT_URL, connectShortcut: context.env.CAPTURE_CONNECT_SHORTCUT_URL },
        new Date(),
      ),
    )
  } catch (error) {
    mapAppError(error)
  }
}
