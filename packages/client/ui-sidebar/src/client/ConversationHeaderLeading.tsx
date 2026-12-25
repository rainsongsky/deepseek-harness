/** Sidebar opener in the conversation header row, mirroring the right-panel expand control. */
import { useCallback } from 'react'
import { Button, IconPanelLeftOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the conversation header leading slot declaration.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the `useMediaQuery` standard prop merge.
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import type { SidebarRootInjected } from './contract/slots.ts'
import css from './ConversationHeaderLeading.module.css'

/** Full props of the conversation.header.leading occupant. */
export type ConversationHeaderLeadingProps =
  PropsRuntime<'conversation.header.leading'>
  & InjectFace<SidebarRootInjected>
  & PropsLocale<'sidebar'>

/**
 * Renders the opener for narrow drawer layouts and lets the frame's attributes
 * control its visibility on macOS desktop. Wide browser frames keep the rail.
 * @param props - Injected sidebar toggle, shortcut catalog, responsive standard props, and copy.
 * @returns the left-aligned sidebar opener, or null on wide browser frames.
 */
export function ConversationHeaderLeading({
  toggleSidebar, useShortcuts, useMediaQuery, t,
}: ConversationHeaderLeadingProps) {
  const narrow = useMediaQuery('(max-width: 767px)')
  const darwinDesktop = document.documentElement.dataset.platform === 'darwin'
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'sidebar.left.toggle'))
  const openSidebar = useCallback((): void => { toggleSidebar() }, [toggleSidebar])
  if (!narrow && !darwinDesktop) return null
  return <div className={css.controls}>
    <Tooltip label={t('toggle.open')} shortcutKeys={shortcut?.keys} side="bottom" delayMs={500}>
      <Button
        size="sm"
        className={css.button}
        aria-label={t('toggle.open')}
        aria-keyshortcuts={shortcut?.aria}
        data-sidebar-opener
        onClick={openSidebar}
      >
        <IconPanelLeftOutlineRegular />
      </Button>
    </Tooltip>
  </div>
}
