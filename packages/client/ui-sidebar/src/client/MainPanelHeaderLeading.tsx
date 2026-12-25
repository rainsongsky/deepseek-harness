/** Sidebar opener for global panel title rows on narrow layouts. */
import { useCallback } from 'react'
import { Button, IconPanelLeftOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the `useMediaQuery` standard prop merge.
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import type {} from './contract/slots.ts'
import css from './ConversationHeaderLeading.module.css'

/** Full props of the sidebar.main.header.leading factory. */
export type MainPanelHeaderLeadingProps = FactoryComponentPropsOf<'sidebar.main.header.leading'>

/** Renders the sidebar opener beside a global panel title on narrow layouts and with the macOS sidebar collapsed. */
export function MainPanelHeaderLeading({
  toggleSidebar, useShortcuts, useMediaQuery, t,
}: MainPanelHeaderLeadingProps) {
  const narrow = useMediaQuery('(max-width: 767px)')
  const darwinDesktop = document.documentElement.dataset.platform === 'darwin'
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'sidebar.left.toggle'))
  const openSidebar = useCallback((): void => { toggleSidebar() }, [toggleSidebar])
  if (!narrow && !darwinDesktop) return null
  return <div className={css.controls} data-main-header-leading>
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
