/** Full-width navigation for tenant, session, settings, and account actions. */
import { useCallback, useState } from 'react'
import { Menu, ShortcutKeys, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShellTopbarInjected } from './contract/slots.ts'
import css from './ShellTopBar.module.css'

type OfficeTopbarAction = 'search' | 'create-room' | 'join-group' | 'add-friend' | 'invite-member'

function dispatchOfficeTopbarAction(action: OfficeTopbarAction): boolean {
  if (typeof window === 'undefined') return false
  const event = new CustomEvent<OfficeTopbarAction>('dsh:uouowork-topbar-action', { detail: action, cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

/** Composed shares for the shell-owned topbar. */
export type ShellTopBarProps =
  & PropsRuntime<'shell.topbar'>
  & PropsRenderSlots<'shell.topbar.leading' | 'shell.topbar.actions' | 'shell.topbar.account'>
  & InjectFace<ShellTopbarInjected>
  & PropsLocale<'sidebar'>

/** Render the full-width application navigation and its contributed controls.
 * @param props - responsive state, workspace actions, shortcut state, and child slots.
 * @returns the topbar above the sidebar and main work area.
 */
export function ShellTopBar({ compact, requestSearch, startSession, useRemoteAccess, useShortcuts, renderSlot, t }: ShellTopBarProps) {
  const [newSessionMenuOpen, setNewSessionMenuOpen] = useState(false)
  const canStartSession = useRemoteAccess('session/create')
  const shortcuts = useShortcuts(value => value)
  const searchShortcut = shortcuts.find(item => item.id === 'session.search')
  const newSessionItems: MenuEntry[] = [
    {
      id: 'new-agent-session',
      label: t('topbar.newAgentSession'),
      icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" /></svg>,
    },
    { type: 'separator', id: 'new-session-separator' },
    {
      id: 'create-group',
      label: t('topbar.createGroup'),
      icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>,
    },
    {
      id: 'join-group',
      label: t('topbar.joinGroup'),
      icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 11h-4M20 9v4" /></svg>,
    },
    {
      id: 'add-friend',
      label: t('topbar.addFriend'),
      icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 11h-6M19 8v6" /></svg>,
    },
    {
      id: 'add-tenant-member',
      label: t('topbar.addTenantMember'),
      icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 11h-4M20 9v4" /></svg>,
    },
  ]
  const handleSearchClick = (): void => {
    if (!dispatchOfficeTopbarAction('search')) requestSearch()
  }
  const closeNewSessionMenu = useCallback((): void => { setNewSessionMenuOpen(false) }, [])
  const handleNewSessionSelect = useCallback((id: string): void => {
    setNewSessionMenuOpen(false)
    if (id === 'new-agent-session') {
      startSession()
      return
    }
    const action: OfficeTopbarAction = id === 'create-group' ? 'create-room'
      : id === 'join-group' ? 'join-group'
        : id === 'add-friend' ? 'add-friend'
          : 'invite-member'
    dispatchOfficeTopbarAction(action)
  }, [startSession])
  return <header className={css.topbar} data-shell-topbar-navigation data-window-drag>
    <div className={css.leading} data-compact={compact || undefined}>
      {renderSlot('shell.topbar.leading', { compact })}
    </div>
    <nav className={css.actions} aria-label={t('topbar.actions')}>
      <Tooltip label={t('topbar.search')} shortcutKeys={searchShortcut?.keys} side="bottom" portal>
        <button type="button" className={css.searchButton} aria-label={t('topbar.search')}
          aria-keyshortcuts={searchShortcut?.aria} onClick={handleSearchClick}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <span className={css.searchLabel}>{t('topbar.searchLabel')}</span>
          {searchShortcut !== undefined && searchShortcut.keys.length > 0 && <span className={css.shortcut} aria-hidden="true">
            <ShortcutKeys keys={searchShortcut.keys} />
          </span>}
        </button>
      </Tooltip>
      {canStartSession && <Menu
        open={newSessionMenuOpen}
        side="bottom"
        align="end"
        portal
        autoFocus
        listClassName={css.newSessionMenu}
        items={newSessionItems}
        onSelect={handleNewSessionSelect}
        onClose={closeNewSessionMenu}
        anchor={<Tooltip label={t('session.new.label')} side="bottom" portal>
          <button type="button" className={css.newSessionButton} aria-label={t('session.new.label')}
            aria-haspopup="menu" aria-expanded={newSessionMenuOpen}
            onClick={() => { setNewSessionMenuOpen(open => !open) }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v8M8 12h8" />
            </svg>
          </button>
        </Tooltip>}
      />}
      {renderSlot('shell.topbar.actions', {})}
      <span className={css.accountDivider} aria-hidden="true" />
      {renderSlot('shell.topbar.account', { compact })}
    </nav>
  </header>
}
