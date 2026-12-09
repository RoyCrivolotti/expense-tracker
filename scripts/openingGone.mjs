/**
 * Waits until the opening screen the app starts behind (`src/ui/components/OpeningScreen.tsx`) has
 * gone. It covers the page for at least its opening, so a press by position, `elementFromPoint` or a
 * dispatched event lands on it until then; Playwright's own clicks wait for it, those do not. Found by
 * what it is, a fixed layer holding the mark, since the app gives it no name of its own.
 */
export async function openingGone(
  page,
  timeout = 20_000,
) {
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('div[aria-hidden]')].some(
        (layer) => layer.querySelector('[data-testid="logo"]') && getComputedStyle(layer).position === 'fixed',
      ),
    null,
    { timeout },
  )
}
