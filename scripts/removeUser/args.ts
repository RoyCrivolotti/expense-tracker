/** The arguments of `npm run auth:remove-user`. */
const USAGE =
  'Usage: npm run auth:remove-user -- <database> <userId> [--receipts <bucket>] [--even-if-renewing] ' +
  '[--even-if-carried-over] [--apply]'

export interface Request {
  database: string
  userId: number
  /** The bucket the database's photos are in, or null when none was named. */
  receipts: string | null
  evenIfRenewing: boolean
  evenIfCarriedOver: boolean
  apply: boolean
}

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

/** R2's own rule for a bucket's name, so a flag or a key in its place is refused. */
const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/
const FLAGS = ['--apply', '--even-if-renewing', '--even-if-carried-over']

/** Reads the arguments strictly, so that a misspelt or missing one is refused and never read as something else. */
export function parseArgs(argv: string[]): Request {
  const names: string[] = []
  const buckets: string[] = []
  const flags = new Set<string>()
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--receipts') buckets.push(argv[(i += 1)] ?? '')
    else if (FLAGS.includes(arg)) flags.add(arg)
    else if (arg.startsWith('-')) refuse(`Unexpected ${arg}.`)
    else names.push(arg)
  }
  if (names.length !== 2) refuse('')
  if (buckets.length > 1 || !buckets.every((name) => BUCKET.test(name))) refuse("--receipts takes one bucket's name.")
  return {
    database: names[0],
    userId: personNumber(names[1]),
    receipts: buckets[0] ?? null,
    evenIfRenewing: flags.has('--even-if-renewing'),
    evenIfCarriedOver: flags.has('--even-if-carried-over'),
    apply: flags.has('--apply'),
  }
}
