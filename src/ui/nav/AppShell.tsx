import { useRef, type ReactNode, type RefObject } from 'react'
import { HubMenuRoot, HubMenuTrigger } from 'folio-shell'
import { getExpenseHubNavItems, type HubGrants } from '#src/hubNavItems.ts'
import { navItems, type TabId } from './navItems'
import { LogoButton } from '../components/LogoButton'
import { PresenceValue } from '../components/Presence'
import { PlusIcon } from '../icons'
import { EXIT_MS, exitVars } from '../hooks/motion'
import { useAutoHideFab } from '../hooks/useAutoHideFab'
import { useKeyboardOpen } from '../hooks/useKeyboardOpen'
import { useOpeningAnimation } from '../hooks/openingAnimation'
import { useExit } from '../hooks/usePresence'
import { useReviewCount } from '../capture/reviewContext'
import { useHeaderRoom } from './useHeaderRoom'
import styles from './AppShell.module.css'

interface AppShellProps {
  activeId: TabId
  onSelect: (id: TabId) => void
  title: string
  headerRight?: ReactNode
  onAdd?: () => void
  settingsBadge?: number
  hubGrants: HubGrants
  /** Trim the large bottom scroll padding (tabs without a month picker / long lists). */
  compactFooter?: boolean
  /** Widen the content column on desktop (Goals, Analytics) so wide tables and charts fit. */
  wide?: boolean
  pullIndicator?: ReactNode
  contentRef?: RefObject<HTMLElement | null>
  banner?: ReactNode
  children: ReactNode
}

/**
 * The round add button. It comes and goes with the selection bar that takes its corner, so
 * it scales and fades rather than popping, and while it leaves it takes no more taps.
 */
function AddButton({ onAdd, scrolling }: { onAdd: () => void; scrolling: boolean }) {
  const { leaving, exitMs } = useExit()
  const classes = [styles.fab, scrolling && styles.fabHidden, leaving && styles.fabLeaving]
  return (
    <button
      type="button"
      className={classes.filter(Boolean).join(' ')}
      style={exitVars(leaving, exitMs)}
      onClick={() => onAdd()}
      aria-label="Add transaction"
      inert={leaving}
    >
      <PlusIcon />
    </button>
  )
}

function NavBadge({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null
  return (
    <span className={styles.navBadge} aria-label={label}>
      {count > 9 ? '9+' : count}
    </span>
  )
}

function NavList({
  activeId,
  onSelect,
  variant,
  settingsBadge = 0,
}: {
  activeId: TabId
  onSelect: (id: TabId) => void
  variant: 'rail' | 'bar'
  settingsBadge?: number
}) {
  const reviewCount = useReviewCount()
  return (
    <ul className={variant === 'rail' ? styles.railList : styles.barList}>
      {navItems.map(({ id, label, Icon }) => (
        <li key={id}>
          <button
            type="button"
            className={`${styles.navBtn} tapActive ${activeId === id ? styles.active : ''}`}
            aria-current={activeId === id ? 'page' : undefined}
            onClick={() => onSelect(id)}
          >
            <span className={styles.navIconWrap}>
              <span className={styles.navIcon}>
                <Icon />
              </span>
              {id === 'dashboard' && (
                <NavBadge
                  count={reviewCount}
                  label={`${reviewCount} ${reviewCount === 1 ? 'payment' : 'payments'} to review`}
                />
              )}
              {id === 'settings' && (
                <NavBadge count={settingsBadge} label={`${settingsBadge} pending access requests`} />
              )}
            </span>
            <span className={styles.navLabel}>{label}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

interface AppHeaderProps {
  title: string
  headerRight: ReactNode
  hubGrants: HubGrants
  opening: boolean
  endOpening: () => void
}

/** The header over the content, marked when its one row has to tighten (useHeaderRoom). */
function AppHeader({ title, headerRight, hubGrants, opening, endOpening }: AppHeaderProps) {
  const header = useRef<HTMLElement>(null)
  useHeaderRoom(header)
  return (
    <header ref={header} className={styles.header}>
      {hubGrants && <HubMenuTrigger className={styles.hubHeader} iconOnly />}
      <span className={styles.titleMark}>
        <LogoButton size={26} opening={opening} onOpeningEnd={endOpening} />
      </span>
      <h1 className={styles.title}>
        <span className={opening ? styles.titleOpening : undefined}>{title}</span>
      </h1>
      <div className={styles.headerRight}>{headerRight}</div>
    </header>
  )
}

export function AppShell({
  activeId,
  onSelect,
  title,
  headerRight,
  onAdd,
  settingsBadge = 0,
  hubGrants,
  compactFooter = false,
  wide = false,
  contentRef,
  pullIndicator,
  banner,
  children,
}: AppShellProps) {
  const fabVisible = useAutoHideFab(Boolean(onAdd))
  // Sets data-keyboard-open on <html>, which the bottom surfaces' stylesheets hide themselves by.
  useKeyboardOpen()
  const { opening, endOpening } = useOpeningAnimation()
  return (
    <HubMenuRoot anchor="inline" navItems={getExpenseHubNavItems(hubGrants)}>
      <div className={styles.shell}>
        <aside className={styles.rail} aria-label="Sections">
          <div className={styles.brand}>
            <LogoButton size={32} opening={opening} onOpeningEnd={endOpening} />
          </div>
          <nav className={styles.railNav}>
            <NavList activeId={activeId} onSelect={onSelect} variant="rail" settingsBadge={settingsBadge} />
          </nav>
          {hubGrants && <HubMenuTrigger className={styles.hubRail} label="Navigate" />}
        </aside>

        <div className={styles.main}>
          <AppHeader
            title={title}
            headerRight={headerRight}
            hubGrants={hubGrants}
            opening={opening}
            endOpening={endOpening}
          />
          <main
            ref={contentRef}
            className={`${styles.content} ${compactFooter ? styles.contentCompact : ''} ${wide ? styles.contentGoals : ''}`}
          >
            {pullIndicator}
            {banner}
            {children}
          </main>
        </div>

        <PresenceValue value={onAdd} exitMs={EXIT_MS.fade}>
          {(add) => <AddButton onAdd={add} scrolling={!fabVisible} />}
        </PresenceValue>

        <nav className={styles.bottomBar} aria-label="Sections">
          <NavList activeId={activeId} onSelect={onSelect} variant="bar" settingsBadge={settingsBadge} />
        </nav>
      </div>
    </HubMenuRoot>
  )
}
