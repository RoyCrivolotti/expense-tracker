import { LogoButton } from '../components/LogoButton'
import { useOpeningAnimation } from '../hooks/openingAnimation'

/**
 * The Keel mark over the sign-in screen, moving as the one beside the app's name does: once when the app opens, and again
 * on a press, which goes nowhere.
 */
export function SignInMark() {
  const { opening, endOpening } = useOpeningAnimation()
  return <LogoButton size={72} opening={opening} onOpeningEnd={endOpening} />
}
