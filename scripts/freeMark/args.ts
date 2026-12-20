/** The arguments of `npm run entitlement:free`. */
const USAGE = 'Usage: npm run entitlement:free -- <database> <userId> (--reason <word> | --remove) [--apply]'

export interface Request {
  database: string
  userId: number
  /** The word to mark the person with, or null to take the mark back. */
  reason: string | null
  apply: boolean
}

const REASON = /^[a-z][a-z0-9-]{0,31}$/

const refuse = (why: string): never => {
  throw new Error(why ? `${why}\n${USAGE}` : USAGE)
}

/** `text` as a person's number. `u7`, `07` and an address are refused: the number is `users.id` as it is stored. */
function personNumber(text: string): number {
  const id = Number(text)
  return /^[1-9][0-9]*$/.test(text) && Number.isSafeInteger(id)
    ? id
    : refuse("<userId> is the person's number, such as 7.")
}

/** The word to mark the person with, or null for --remove. Exactly one of the two, given once. */
function reasonOf(
  reasons: string[],
  flags: Set<string>,
): string | null {
  const remove = flags.has('--remove')
  if (reasons.length !== (remove ? 0 : 1)) refuse('Give --reason <word> or --remove, one of the two.')
  if (remove) return null
  return REASON.test(reasons[0])
    ? reasons[0]
    : refuse('--reason takes one word of lowercase letters, digits and hyphens, such as family.')
}

/** Reads the arguments strictly, so that a misspelt or missing one is refused and never read as something else. */
export function parseArgs(argv: string[]): Request {
  const names: string[] = []
  const reasons: string[] = []
  const flags = new Set<string>()
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--reason') reasons.push(argv[(i += 1)] ?? '')
    else if (arg === '--apply' || arg === '--remove') flags.add(arg)
    else if (arg.startsWith('-')) refuse(`Unexpected ${arg}.`)
    else names.push(arg)
  }
  if (names.length !== 2) refuse('')
  return {
    database: names[0],
    userId: personNumber(names[1]),
    reason: reasonOf(reasons, flags),
    apply: flags.has('--apply'),
  }
}
