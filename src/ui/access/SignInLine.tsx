import { NoticeRoom } from '../components/Notice'
import { OfflineCloudIcon } from '../icons'
import { HIDDEN_SENTENCES, OFFLINE_SENTENCES, linesThatCanCome, type ReasonRoom } from './signInWords'

/** `words` as the box says them: what a network is needed for in two sentences, with its icon. */
function noticeOf(words: string) {
  const sentences = [OFFLINE_SENTENCES, HIDDEN_SENTENCES].find((each) => each.join(' ') === words)
  return sentences ? { lines: sentences, icon: <OfflineCloudIcon /> } : { lines: [words] as const, icon: null }
}

/** The line over the buttons, which never moves them: each opens its own account, and a second tap must not land on the other. */
export function SignInLine({
  line,
  first,
  reasons,
}: {
  line: string | null
  /** The line it opens with after a sign-in that came back, which may be one that cannot come later. */
  first: string | null
  /** Which lines it can say of why the person is here. */
  reasons: ReasonRoom
}) {
  const room = first === null ? linesThatCanCome(reasons) : [...linesThatCanCome(reasons), first]
  return <NoticeRoom line={line} room={room} noticeOf={noticeOf} />
}
