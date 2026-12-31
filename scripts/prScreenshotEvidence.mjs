const IMAGE_URL_RE = /!\[[^\]]*]\((https?:\/\/[^\s)]+)\)/g
const REPO_RAW_PREFIX = 'https://raw.githubusercontent.com/'

/**
 * The images in a PR body that can stand as evidence of its change.
 *
 * A pasted attachment or an external image counts. An image from this repo counts only
 * from docs/pr-screenshots/, because nothing else stored here is a picture of one PR:
 * #105 passed by linking an existing gallery image as its "before".
 */
export function evidenceImages(body) {
  return [...body.matchAll(IMAGE_URL_RE)]
    .map((m) => m[1])
    .filter((url) => !url.startsWith(REPO_RAW_PREFIX) || url.includes('/docs/pr-screenshots/'))
}

const VISUAL_FILE_RE = /^(?:src\/ui\/.*|.*\.module\.css)$/

/**
 * A test renders nothing anyone ships, and neither does what one recorded (`.snap`), so a before/after of it is a
 * picture of nothing. Requiring one anyway teaches people to attach whatever image is to hand, which costs more than
 * the check gains: a screenshot nobody chose is a screenshot nobody reads.
 */
const TEST_FILE_RE = /\.(?:test\.tsx?|snap)$/

/**
 * Whether a change to `file` can change what a person sees, and so needs a picture.
 * @param {string} file its path from the repository root
 */
export const showsOnScreen = (file) => VISUAL_FILE_RE.test(file) && !TEST_FILE_RE.test(file)
