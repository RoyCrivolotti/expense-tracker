/**
 * The one way the app imports a file it does not start with (lint refuses a bare `import()` under `src/`). It either
 * gives the module or fails: an import can fail, and the stylesheet that belongs to it can, and each is asked for once
 * more before the failure is the caller's.
 */

/** The file an `() => import('…')` asks for, read from its own text: after a build, the chunk's hashed name. */
export function importedFile(load: () => unknown): string | null {
  return /import\(\s*[`'"]([^`'"]+)[`'"]/.exec(load.toString())?.[1] ?? null
}

const afreshAddress = (file: string): string => {
  const url = new URL(file, import.meta.url)
  url.searchParams.set('retry', String(Date.now()))
  return url.href
}

/**
 * The same file at an address the browser has not seen: it answers every later import of a failed address with the same
 * failure, without asking. The name is this build's own, so an old page never mixes in another build's code: after a
 * deploy the file is gone and this fails too. The smaller files a chunk imports keep their addresses, so when one of
 * those is what failed only a reload gets it.
 */
export function importAfresh(file: string): Promise<unknown> {
  // eslint-disable-next-line no-restricted-syntax -- the second ask itself
  return import(/* @vite-ignore */ afreshAddress(file))
}

/**
 * The stylesheets each part is still without, by its file. The bundler's wrapper adds a stylesheet once and fails the
 * import that did; asked again, it would give the module with no word of it, and a part drawn without its styles is there
 * and unusable.
 */
const lostStyles = new Map<string, Set<HTMLLinkElement>>()

function styleAfresh(lost: HTMLLinkElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = lost.cloneNode() as HTMLLinkElement
    link.href = afreshAddress(lost.href)
    link.onload = () => {
      lost.remove()
      resolve()
    }
    link.onerror = () => {
      link.remove()
      reject(new Error('A stylesheet did not load'))
    }
    document.head.append(link)
  })
}

const askedAgain = new Map<string, Promise<void>>()

/** Asks again for the stylesheets `file` is without, and fails if one still does not come. */
function stylesAfresh(file: string): Promise<void> {
  const lost = lostStyles.get(file)
  if (!lost) return Promise.resolve()
  const asked =
    askedAgain.get(file) ??
    Promise.all([...lost].map(styleAfresh))
      .then(() => void lostStyles.delete(file))
      .finally(() => askedAgain.delete(file))
  askedAgain.set(file, asked)
  return asked
}

/** A stylesheet two parts share is only ever told to the one that asked first, so whoever loads next asks for it too. */
function repairOtherStyles(): void {
  for (const file of lostStyles.keys()) stylesAfresh(file).catch(() => undefined)
}

/** Runs `load`, and when a stylesheet of the part's own is what failed it, notes which did not come meanwhile. */
async function watchingStyles<M>(
  load: () => Promise<M>,
  file: string,
): Promise<M> {
  const lost = new Set<HTMLLinkElement>()
  const onError = ({ target }: Event) => {
    if (target instanceof HTMLLinkElement && target.rel === 'stylesheet') lost.add(target)
  }
  window.addEventListener('error', onError, true)
  try {
    return await load()
  } catch (error) {
    if (lost.size > 0 && String(error).includes('CSS')) lostStyles.set(file, lost)
    throw error
  } finally {
    window.removeEventListener('error', onError, true)
  }
}

export async function loadPart<M>(
  load: () => Promise<M>,
  // Tests only: a test runner imports by its own rules, not by address.
  afresh: (file: string) => Promise<unknown> = importAfresh,
): Promise<M> {
  const file = importedFile(load)
  if (file === null) return load()
  try {
    await stylesAfresh(file)
    const module = await watchingStyles(load, file)
    repairOtherStyles()
    return module
  } catch {
    await stylesAfresh(file)
    return (await afresh(file)) as M
  }
}
