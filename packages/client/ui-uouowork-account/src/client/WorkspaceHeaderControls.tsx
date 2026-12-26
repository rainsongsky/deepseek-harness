/** Tenant selection and Office/Agent mode switching in the application topbar. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  IconBriefcaseOutlineRegular, IconPlusOutlineRegular, IconSparkleRegular, IconUsersOutlineRegular, Menu, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountMenuInjected, UouoOfficeAction } from './AccountMenu.tsx'
import { probeServiceUrl } from './officeServiceAvailability.ts'
import { ServiceUnavailableOverlay } from './ServiceUnavailableOverlay.tsx'
import css from './WorkspaceHeaderControls.module.css'

/** Account operations used by the topbar tenant and mode controls. */
export type WorkspaceHeaderControlsInjected = Pick<AccountMenuInjected,
  'isDesktop' | 'switchTenant' | 'openOffice' | 'openPlatformPage' | 'retryTenants'> & {
    hooks: Pick<AccountMenuInjected['hooks'], 'account'>
  }

/** Brand-row owner props, account operations, and localized labels. */
export type WorkspaceHeaderControlsProps = PropsRuntime<'shell.topbar.leading'>
  & InjectFace<WorkspaceHeaderControlsInjected> & PropsLocale<'uouowork.account'>

const tenantAvatarColors = [css.tenantAvatarBlue, css.tenantAvatarGreen, css.tenantAvatarOrange, css.tenantAvatarPurple] as const

/** Render the active tenant and Office/Agent mode switch in the application topbar.
 * @param props - active account snapshot, tenant and Desktop actions, and localized labels.
 * @returns the tenant picker and Office-first mode switch; Web mode navigation stays in the current tab.
 */
export function WorkspaceHeaderControls({
  useAccount, isDesktop, switchTenant, openOffice, openPlatformPage, retryTenants,
  t,
}: WorkspaceHeaderControlsProps) {
  const account = useAccount(value => value)
  const signedIn = account.snapshot?.status === 'signed-in'
  const tenants = account.snapshot?.tenants ?? []
  const activeTenant = tenants.find(tenant => tenant.tenantId === account.snapshot?.activeTenantId)
  const [tenantMenuOpen, setTenantMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [spotlightUrl, setSpotlightUrl] = useState<string | null>(null)
  const spotlightOriginRef = useRef<string | null>(null)
  const [officeUnavailable, setOfficeUnavailable] = useState(false)
  const retryOfficeRef = useRef<(() => Promise<void>) | null>(null)

  const run = (action: () => Promise<void>): void => {
    setTenantMenuOpen(false)
    setBusy(true)
    void action().catch((_error: unknown) => {
      // The shared account state exposes the localized operation failure.
    }).finally(() => { setBusy(false) })
  }
  const tenantItems: MenuEntry[] = [
    { type: 'label', id: 'tenant-heading', text: t('tenantMenuTitle') },
    ...(tenants.length > 0
      ? []
      : [
        { type: 'label' as const, id: 'tenant-empty', text: account.error === 'tenant' ? t('tenantFailed') : t('loadingTenants') },
        { id: 'retry-tenants', label: t('retry') },
      ]),
  ]
  const activeTenantIndex = activeTenant === undefined ? -1 : tenants.findIndex(tenant => tenant.tenantId === activeTenant.tenantId)
  const initials = activeTenant === undefined ? t('tenantInitial') : Array.from(activeTenant.name.trim())[0] ?? t('tenantInitial')
  const activeAvatarColor = tenantAvatarColors[(activeTenantIndex < 0 ? 0 : activeTenantIndex) % tenantAvatarColors.length]

  const openTenantAdmin = (tenantId: (typeof tenants)[number]['tenantId']): void => {
    let tab: Window | null = null
    if (!isDesktop) {
      tab = window.open('about:blank', '_blank')
      if (tab !== null) tab.opener = null
    }
    run(async () => {
      try {
        if (tenantId !== activeTenant?.tenantId) await switchTenant(tenantId)
        const url = await openPlatformPage?.('admin')
        if (url !== undefined) {
          if (tab !== null && !tab.closed) tab.location.replace(url)
          else window.location.assign(url)
        }
      } catch (error) {
        if (tab !== null && !tab.closed) tab.close()
        throw error
      }
    })
  }

  const attemptOfficeNavigation = useCallback(async (action?: UouoOfficeAction): Promise<void> => {
    const url = await openOffice(action)
    if (url === undefined) return
    if (!(await probeServiceUrl(url))) {
      retryOfficeRef.current = () => attemptOfficeNavigation(action)
      setOfficeUnavailable(true)
      return
    }
    retryOfficeRef.current = null
    setOfficeUnavailable(false)
    window.location.assign(url)
  }, [openOffice])
  const showOfficeUnavailable = useCallback((action?: UouoOfficeAction): void => {
    retryOfficeRef.current = () => attemptOfficeNavigation(action)
    setOfficeUnavailable(true)
  }, [attemptOfficeNavigation])
  const retryOffice = useCallback((): void => {
    const retry = retryOfficeRef.current
    if (retry === null) return
    setBusy(true)
    void retry().catch(() => { showOfficeUnavailable() }).finally(() => { setBusy(false) })
  }, [showOfficeUnavailable])
  const leaveOfficeUnavailable = useCallback((): void => {
    retryOfficeRef.current = null
    setOfficeUnavailable(false)
  }, [])
  const switchToOffice = (): void => {
    setTenantMenuOpen(false)
    setBusy(true)
    void attemptOfficeNavigation().catch(() => { showOfficeUnavailable() }).finally(() => { setBusy(false) })
  }
  const handleTenantSelect = useCallback((id: string) => {
    if (id === 'retry-tenants') run(retryTenants)
    else if (id === 'create-enterprise' || id === 'join-enterprise') switchToOffice()
  }, [run, retryTenants, switchToOffice])
  const closeTenantMenu = useCallback(() => { setTenantMenuOpen(false) }, [])

  useEffect(() => {
    const handleOfficeAction = (event: Event): void => {
      const action = (event as CustomEvent<UouoOfficeAction>).detail
      event.preventDefault()
      if (action === 'search') {
        setTenantMenuOpen(false)
        setBusy(true)
        void openOffice(isDesktop ? 'search' : 'spotlight-embed').then((url) => {
          if (url === undefined) return
          spotlightOriginRef.current = new URL(url).origin
          setSpotlightUrl(url)
        }).catch(() => { showOfficeUnavailable('search') }).finally(() => { setBusy(false) })
        return
      }
      setTenantMenuOpen(false)
      setBusy(true)
      void attemptOfficeNavigation(action).catch(() => { showOfficeUnavailable(action) }).finally(() => { setBusy(false) })
    }
    window.addEventListener('dsh:uouowork-topbar-action', handleOfficeAction)
    return () => { window.removeEventListener('dsh:uouowork-topbar-action', handleOfficeAction) }
  }, [isDesktop, openOffice, attemptOfficeNavigation, showOfficeUnavailable])

  useEffect(() => {
    const handleSpotlightMessage = (event: MessageEvent): void => {
      if (spotlightOriginRef.current !== null && event.origin !== spotlightOriginRef.current) return
      const data = event.data as { source?: string; type?: string; url?: string } | null
      if (data?.source !== 'uouo-spotlight') return
      if (data.type === 'close') {
        setSpotlightUrl(null)
        spotlightOriginRef.current = null
        return
      }
      if (data.type === 'navigate' && typeof data.url === 'string') {
        setSpotlightUrl(null)
        spotlightOriginRef.current = null
        window.location.assign(data.url)
      }
    }
    window.addEventListener('message', handleSpotlightMessage)
    return () => { window.removeEventListener('message', handleSpotlightMessage) }
  }, [])

  return <>
    <div className={css.root}>
      {signedIn && <Menu
        open={tenantMenuOpen}
        side="bottom"
        align="start"
        portal
        autoFocus
        className={css.tenantAnchor}
        listClassName={css.tenantMenu}
        items={tenantItems}
        footer={[
          { id: 'create-enterprise', label: t('createEnterprise'), icon: <IconPlusOutlineRegular size={16} /> },
          { id: 'join-enterprise', label: t('joinEnterprise'), icon: <IconUsersOutlineRegular size={16} /> },
        ]}
        onSelect={handleTenantSelect}
        onClose={closeTenantMenu}
        anchor={<Tooltip label={`${t('switchTenant')}${activeTenant === undefined ? '' : `: ${activeTenant.name}`}`} side="bottom" portal>
          <button
            type="button"
            className={css.tenantButton}
            disabled={busy}
            aria-label={`${t('switchTenant')}${activeTenant === undefined ? '' : `: ${activeTenant.name}`}`}
            aria-haspopup="menu"
            aria-expanded={tenantMenuOpen}
            onClick={() => { setTenantMenuOpen(value => !value) }}
          >
            <span className={`${css.tenantAvatar} ${activeAvatarColor}`} aria-hidden="true">{initials}</span>
            <span className={css.tenantDetails}>
              <span className={css.tenantName}>{activeTenant?.name ?? t('loadingTenants')}</span>
              <span className={css.brandName}>{t('brandName')}</span>
            </span>
            <svg className={`${css.tenantChevron} ${tenantMenuOpen ? css.tenantChevronOpen : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </Tooltip>}
      >
        {tenants.length > 0 && <div className={css.tenantRows}>
          {tenants.map((tenant, index) => {
            const selected = tenant.tenantId === activeTenant?.tenantId
            const role = tenant.role === 'owner' ? t('tenantRoleOwner')
              : tenant.role === 'admin' ? t('tenantRoleAdmin') : t('tenantRoleMember')
            return <div key={tenant.tenantId} className={`${css.tenantRow} ${selected ? css.tenantRowActive : ''}`}>
              <button
                type="button"
                role="menuitem"
                aria-current={selected ? 'true' : undefined}
                className={css.tenantChoice}
                onClick={() => {
                  if (selected) setTenantMenuOpen(false)
                  else run(() => switchTenant(tenant.tenantId))
                }}
              >
                <span className={`${css.tenantAvatar} ${tenantAvatarColors[index % tenantAvatarColors.length]}`} aria-hidden="true">
                  {Array.from(tenant.name.trim())[0] ?? t('tenantInitial')}
                </span>
                <span className={css.tenantDetails}>
                  <span className={css.tenantName}>{tenant.name}</span>
                  <span className={css.tenantMeta}>{tenant.tenantSlug || t('brandName')} · {role}</span>
                </span>
              </button>
              {tenant.role === 'owner' && openPlatformPage !== undefined && <button
                type="button"
                role="menuitem"
                className={css.adminPortal}
                aria-label={`${t('adminPortal')}: ${tenant.name}`}
                onClick={() => { openTenantAdmin(tenant.tenantId) }}
              >{t('adminPortal')}</button>}
            </div>
          })}
        </div>}
      </Menu>}
      <div className={css.modeSwitch} role="group" aria-label={`${t('currentMode')}: ${t('agentMode')}`}>
        <Tooltip label={t('switchToOffice')} side="bottom" portal>
          <button type="button" className={css.officeButton} aria-label={t('switchToOffice')} disabled={busy} onClick={switchToOffice}>
            <IconBriefcaseOutlineRegular size={16} />
            <span className={css.modeLabel}>{t('officeMode')}</span>
          </button>
        </Tooltip>
        <span className={css.activeMode} aria-current="page">
          <IconSparkleRegular size={16} />
          <span className={css.modeLabel}>{t('agentMode')}</span>
        </span>
      </div>
    </div>
    {spotlightUrl !== null && typeof document !== 'undefined' && createPortal(
      <div className={css.spotlightOverlay}>
        <iframe className={css.spotlightFrame} src={spotlightUrl} title={t('spotlightSearch')} />
      </div>,
      document.body,
    )}
    {officeUnavailable && <ServiceUnavailableOverlay
      onBack={leaveOfficeUnavailable}
      onRetry={retryOffice}
      busy={busy}
    />}
  </>
}
