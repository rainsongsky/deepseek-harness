/** Full-width navigation for tenant, session, settings, and account actions. */
import {
  IconNewChatOutlineRegular, IconSearchOutlineRegular, ShortcutKeys, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShellTopbarInjected } from './contract/slots.ts'
import css from './ShellTopBar.module.css'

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
  const canStartSession = useRemoteAccess('session/create')
  const shortcuts = useShortcuts(value => value)
  const searchShortcut = shortcuts.find(item => item.id === 'session.search')
  const newSessionShortcut = shortcuts.find(item => item.id === 'session.new')
  return <header className={css.topbar} data-shell-topbar-navigation data-window-drag>
    <div className={css.leading} data-compact={compact || undefined}>
      {renderSlot('shell.topbar.leading', { compact })}
    </div>
    <nav className={css.actions} aria-label={t('topbar.actions')}>
      <Tooltip label={t('topbar.search')} shortcutKeys={searchShortcut?.keys} side="bottom" portal>
        <button type="button" className={css.searchButton} aria-label={t('topbar.search')}
          aria-keyshortcuts={searchShortcut?.aria} onClick={requestSearch}>
          <IconSearchOutlineRegular size={16} />
          <span className={css.searchLabel}>{t('topbar.search')}</span>
          {searchShortcut !== undefined && searchShortcut.keys.length > 0 && <span className={css.shortcut} aria-hidden="true">
            <ShortcutKeys keys={searchShortcut.keys} />
          </span>}
        </button>
      </Tooltip>
      {canStartSession && <Tooltip label={t('session.new.label')} shortcutKeys={newSessionShortcut?.keys} side="bottom" portal>
        <button type="button" className={css.newSessionButton} aria-label={t('session.new.label')}
          aria-keyshortcuts={newSessionShortcut?.aria} onClick={startSession}>
          <IconNewChatOutlineRegular size={18} />
        </button>
      </Tooltip>}
      {renderSlot('shell.topbar.actions', {})}
      <span className={css.divider} aria-hidden="true" />
      {renderSlot('shell.topbar.account', { compact })}
    </nav>
  </header>
}
