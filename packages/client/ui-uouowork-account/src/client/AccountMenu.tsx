/** Topbar account menu and sign-in dialog. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FocusEvent as ReactFocusEvent } from 'react'
import { createPortal } from 'react-dom'
import { Button, IconCloseOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import type { UouoTenantId, UouoUserId, UouoWorkPage } from '@deepseek-ai/dsh-uouowork-account/types'
import type { UouoAccountUiState } from './account-ui.ts'
import type { UouoAccountKey } from './locales.ts'
import { createUouoLoginPageUrl } from './uouo-login-url.ts'
import { probeServiceUrl } from './officeServiceAvailability.ts'
import { ServiceUnavailableOverlay } from './ServiceUnavailableOverlay.tsx'
import css from './AccountMenu.module.css'
import { AvatarFileError, encodeAvatarFile } from './avatar-file.ts'

/** Office topbar action opened through the shared Web/Desktop navigation. */
export type UouoOfficeAction = 'search' | 'create-room' | 'join-group' | 'add-friend' | 'invite-member' | 'spotlight-embed'

/** Data and actions supplied by the Uouo account plugin. */
export interface AccountMenuInjected {
  hooks: {
    account: ObservableSnapshot<UouoAccountUiState>
    locale: ObservableSnapshot<LocaleSnapshot>
    preferences: ObservableSnapshot<AccountMenuPreferences>
  }
  /** Whether the Desktop mode and authorization bridge is present. */
  isDesktop: boolean
  /** Begin account authorization and send the Uouo Work login URL to the reserved browser tab.
   * @param openBrowser - navigate an already opened tab to the login page.
   */
  requestLogin: (openBrowser: (url: string) => void) => Promise<void>
  /** Cancel the current authorization attempt and close its Desktop authorization window. */
  cancelLogin: () => Promise<void>
  /** Reopen the native authorization view after it has been dismissed. */
  reopenAuthorization: () => Promise<void>
  /** @param tenantId - active tenant ID from the current account snapshot. */
  switchTenant: (tenantId: UouoTenantId) => Promise<void>
  /** End the unified Uouo Work session across the app. */
  logout: () => Promise<void>
  /** Open the Desktop Office mode, optionally with a topbar action ready. */
  openOffice: (action?: UouoOfficeAction) => Promise<string | undefined>
  /** Open a fixed Uouo Work page in Desktop, or return its browser URL.
   * @param page - fixed Uouo Work menu destination.
   * @returns undefined after Desktop navigation, or the same-origin browser URL.
   */
  openPlatformPage?: (page: UouoWorkPage) => Promise<string | undefined>
  /** Refresh display language and theme from the signed-in Uouo Work account. */
  refreshPreferences?: () => Promise<void>
  /**
   * Save or clear the current user's local profile photo override.
   * @param userId - signed-in account identity captured before image processing starts.
   * @param value - bounded image data URL, or null to remove it.
   * @returns completion after Host storage and platform-photo fallback lookup.
   */
  saveAvatar: (userId: UouoUserId, value: string | null) => Promise<void>
  /** Retry the active user's tenant list after a failed read. */
  retryTenants: () => Promise<void>
  /** Change the active application language. */
  setLocale: (id: string) => void
  /** Change the persisted theme preference. */
  setTheme: (id: string) => void
  /** Unread office messages for the Messages badge; omitted when unknown. */
  unreadCount?: number
}

/** Theme values needed by the profile menu. */
export interface AccountMenuPreferences {
  readonly theme: string
  readonly themes: readonly { readonly id: string; readonly colorScheme: 'light' | 'dark' }[]
  readonly syncNotice?: 'failed' | 'unsupported' | null
}

/** Topbar account component props. */
export type AccountMenuProps = PropsRuntime<'shell.topbar.account'>
  & InjectFace<AccountMenuInjected> & PropsLocale<'uouowork.account'>

/** Presence values shared with the uouo.work office user menu. */
type UserStatusKey = 'online' | 'dnd' | 'meeting' | 'break'

interface StatusOption {
  readonly key: UserStatusKey
  readonly label: string
  readonly icon: 'bell' | 'calendar' | 'coffee' | 'user'
}

const STATUS_STORAGE_PREFIX = 'uouo.user-status:'

function isUserStatusKey(value: string | null): value is UserStatusKey {
  return value === 'online' || value === 'dnd' || value === 'meeting' || value === 'break'
}

function readStoredStatus(userId: string): UserStatusKey {
  if (userId === '') return 'online'
  try {
    const value = window.localStorage.getItem(`${STATUS_STORAGE_PREFIX}${userId}`)
    return isUserStatusKey(value) ? value : 'online'
  } catch (_error: unknown) {
    return 'online'
  }
}

function writeStoredStatus(userId: string, status: UserStatusKey): void {
  if (userId === '') return
  try {
    window.localStorage.setItem(`${STATUS_STORAGE_PREFIX}${userId}`, status)
  } catch (_error: unknown) {
    // Storage can be unavailable in private contexts; the visible status still updates.
  }
}

interface Viewport {
  readonly width: number
  readonly height: number
}

function viewportNow(): Viewport {
  return typeof window === 'undefined' ? { width: 0, height: 0 } : { width: window.innerWidth, height: window.innerHeight }
}

/** Anchor the account menu under its trigger with an 8px viewport margin. */
function menuStyleFor(trigger: DOMRect | null, align: 'left' | 'right', menuWidth: number, gap: number, viewport: Viewport): CSSProperties {
  if (trigger === null) return {}
  const top = Math.round(trigger.top + trigger.height + gap)
  const right = align === 'right'
    ? Math.round(Math.max(8, Math.min(viewport.width - trigger.right, viewport.width - menuWidth - 8)))
    : Math.round(Math.max(8, Math.min(trigger.left, viewport.width - menuWidth - 8)))
  return { top: `${top}px`, right: `${right}px` }
}

/** Anchor a choice panel beside its submenu row, clamped to the viewport. */
function panelStyleFor(trigger: DOMRect | null, optionCount: number, viewport: Viewport): CSSProperties {
  if (trigger === null || viewport.height === 0) return {}
  const panelWidth = 224
  const panelHeight = optionCount * 48 + Math.max(0, optionCount - 1) * 2 + 18
  const left = Math.max(8, trigger.left - panelWidth - 10)
  const preferredTop = trigger.top + trigger.height / 2 - panelHeight / 2
  const top = Math.min(Math.max(8, preferredTop), Math.max(8, viewport.height - panelHeight - 8))
  return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` }
}

/** Place the presence picker beside the menu on desktop; mobile CSS turns it into a full-screen page. */
function statusPickerStyleFor(trigger: DOMRect | null, menu: DOMRect | null, optionCount: number, viewport: Viewport): CSSProperties {
  if (trigger === null || viewport.height === 0 || viewport.width <= 720) return {}
  const popupWidth = 216
  const popupHeight = Math.min(320, 46 + optionCount * 40 + 14)
  const leftOfMenu = menu === null ? null : menu.left - popupWidth - 8
  const rightPosition = trigger.right + 10
  const left = leftOfMenu !== null && leftOfMenu >= 8
    ? leftOfMenu
    : rightPosition + popupWidth <= viewport.width - 8
      ? rightPosition
      : Math.max(8, trigger.left - popupWidth - 10)
  const top = Math.min(Math.max(8, trigger.top), Math.max(8, viewport.height - popupHeight - 8))
  return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` }
}

/** Display names matching the published uouo.work locale labels. */
function localeDisplayLabel(id: string, fallback: string, chinese: string, english: string): string {
  if (id === 'zh' || id.startsWith('zh-')) return chinese
  if (id === 'en' || id.startsWith('en-')) return english
  return fallback
}

/** @param props - topbar width, account state and Uouo Work actions. @returns the account menu and sign-in dialog. */
export function AccountMenu({
  compact, useAccount, useLocale, usePreferences, isDesktop, requestLogin, cancelLogin, reopenAuthorization, logout,
  saveAvatar, openPlatformPage, refreshPreferences, setLocale, setTheme, unreadCount = 0, t,
}: AccountMenuProps) {
  const account = useAccount(value => value)
  const locale = useLocale(value => value)
  const preferences = usePreferences(value => value)
  const signedInSnapshot = account.snapshot?.status === 'signed-in' ? account.snapshot : undefined
  const user = signedInSnapshot?.user
  const signedIn = signedInSnapshot !== undefined && user !== null && user !== undefined
  const attemptPhase = account.snapshot?.attempt?.phase
  const loginPending = attemptPhase === 'waiting' || attemptPhase === 'exchanging'
    || (account.loginRequest !== null && attemptPhase !== 'failed')
  const accountStatus: AccountMenuStatus = account.error === 'connection' ? 'unavailable'
    : signedIn ? 'connected'
      : loginPending ? 'authorizing'
        : account.loading ? 'checking'
          : attemptPhase === 'failed' ? 'failed' : 'signed-out'
  const activeTenant = account.snapshot?.tenants.find(item => item.tenantId === account.snapshot?.activeTenantId)
  const isTenantAdmin = activeTenant?.role === 'owner' || activeTenant?.role === 'admin'
  const [menuOpen, setMenuOpen] = useState(false)
  const [openPanel, setOpenPanel] = useState<'language' | 'theme' | null>(null)
  const [isStatusPickerOpen, setIsStatusPickerOpen] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarFailure, setAvatarFailure] = useState<'avatarInvalid' | 'avatarTooLarge' | 'avatarFailed' | null>(null)
  const [brokenAvatarSrc, setBrokenAvatarSrc] = useState<string | null>(null)
  const [menuNotice, setMenuNotice] = useState<'openFailed' | null>(null)
  const [loginOpen, setLoginOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loginFailure, setLoginFailure] = useState(false)
  const [officeUnavailable, setOfficeUnavailable] = useState(false)
  const retryOfficeRef = useRef<(() => Promise<void>) | null>(null)
  const [viewport, setViewport] = useState<Viewport>(viewportNow)
  const avatarInput = useRef<HTMLInputElement>(null)
  const avatarUserId = useRef<UouoUserId | undefined>(user?.id)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLElement>(null)
  const languageTriggerRef = useRef<HTMLButtonElement>(null)
  const themeTriggerRef = useRef<HTMLButtonElement>(null)
  const statusTriggerRef = useRef<HTMLButtonElement>(null)
  const statusUserId = signedIn
    ? user.matrixUsername === undefined ? user.id : matrixHandle(user.matrixUsername)
    : ''
  const [storedStatus, setStoredStatus] = useState<{ userId: string; key: UserStatusKey }>(() => ({
    userId: statusUserId,
    key: readStoredStatus(statusUserId),
  }))
  const selectedStatusKey = storedStatus.userId === statusUserId
    ? storedStatus.key
    : readStoredStatus(statusUserId)
  const setSelectedStatusKey = useCallback((key: UserStatusKey): void => {
    setStoredStatus({ userId: statusUserId, key })
  }, [statusUserId])
  useEffect(() => {
    avatarUserId.current = user?.id
    setBrokenAvatarSrc(null)
  }, [user?.id])
  useEffect(() => {
    if (statusUserId === '') return
    const key = `${STATUS_STORAGE_PREFIX}${statusUserId}`
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== key) return
      setStoredStatus({ userId: statusUserId, key: isUserStatusKey(event.newValue) ? event.newValue : 'online' })
    }
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener('storage', onStorage) }
  }, [statusUserId])
  useEffect(() => {
    if (!menuOpen) return
    const update = (): void => { setViewport(viewportNow()) }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [menuOpen])
  useEffect(() => {
    if (!menuOpen) return
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [menuOpen])
  useEffect(() => {
    if (!menuOpen || openPanel === null) return
    const options = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(`#topbar-user-menu-${openPanel}-options [role="menuitemradio"]`) ?? [])
    const selected = options.find(option => option.getAttribute('aria-checked') === 'true')
    ;(selected ?? options[0])?.focus()
  }, [menuOpen, openPanel])
  const label = signedIn ? user.name || user.email || t('accountMenu')
    : accountStatus === 'authorizing' ? t('loginInProgress')
      : accountStatus === 'checking' ? t('checkingAccount')
        : accountStatus === 'unavailable' ? t('accountStatusUnavailable') : t('signedOut')
  const avatarText = Array.from((user?.name || user?.email || t('brandMark')).trim())[0]?.toUpperCase() ?? t('brandMark')
  const avatarSrc = signedIn ? account.avatarSrc : null
  const visibleAvatarSrc = avatarSrc !== null && avatarSrc !== brokenAvatarSrc ? avatarSrc : null
  const start = useCallback((): void => {
    setBusy(true)
    setLoginFailure(false)
    let tab: Window | null = null
    if (!isDesktop) {
      tab = window.open('about:blank', '_blank')
      if (tab !== null) tab.opener = null
    }
    void requestLogin((url) => {
      if (tab !== null && !tab.closed) tab.location.replace(url)
    }).catch(() => { setLoginFailure(true) }).finally(() => { setBusy(false) })
  }, [isDesktop, requestLogin])
  const beginLogin = (): void => {
    setLoginOpen(true)
    setLoginFailure(false)
    start()
  }
  const cancel = useCallback((): void => {
    if (busy) return
    setBusy(true)
    void cancelLogin().then(() => { setLoginOpen(false) }).catch(() => { setLoginFailure(true) })
      .finally(() => { setBusy(false) })
  }, [busy, cancelLogin])
  const reopen = useCallback((): void => {
    void reopenAuthorization().catch(() => { setLoginFailure(true) })
  }, [reopenAuthorization])
  const handleClose = useCallback((): void => {
    setMenuOpen(false)
    setOpenPanel(null)
    setIsStatusPickerOpen(false)
    setMenuNotice(null)
  }, [])
  const run = (action: () => Promise<void>): void => {
    handleClose()
    setBusy(true)
    void action().catch((_error: unknown) => {
      // The injected action publishes its localized failure through account state.
    }).finally(() => { setBusy(false) })
  }
  const navigateToPlatformPage = useCallback(async (page: UouoWorkPage): Promise<void> => {
    if (openPlatformPage === undefined) {
      setMenuNotice('openFailed')
      return
    }
    let tab: Window | null = null
    if (!isDesktop) {
      tab = window.open('about:blank', '_blank')
      if (tab !== null) tab.opener = null
    }
    try {
      const url = await openPlatformPage(page)
      if (url !== undefined) {
        if (!(await probeServiceUrl(url))) {
          if (tab !== null && !tab.closed) tab.close()
          retryOfficeRef.current = () => navigateToPlatformPage(page)
          setOfficeUnavailable(true)
          return
        }
        retryOfficeRef.current = null
        setOfficeUnavailable(false)
        if (tab !== null && !tab.closed) tab.location.replace(url)
        else window.location.assign(url)
      }
      handleClose()
    } catch {
      if (tab !== null && !tab.closed) tab.close()
      retryOfficeRef.current = () => navigateToPlatformPage(page)
      setOfficeUnavailable(true)
    }
  }, [handleClose, isDesktop, openPlatformPage])
  const openPage = (page: UouoWorkPage): void => {
    setMenuNotice(null)
    setOpenPanel(null)
    setIsStatusPickerOpen(false)
    setBusy(true)
    void navigateToPlatformPage(page).finally(() => { setBusy(false) })
  }
  const retryOffice = useCallback((): void => {
    const retry = retryOfficeRef.current
    if (retry === null) return
    setBusy(true)
    void retry().finally(() => { setBusy(false) })
  }, [])
  const leaveOfficeUnavailable = useCallback((): void => {
    retryOfficeRef.current = null
    setOfficeUnavailable(false)
  }, [])
  const closePanel = useCallback((panel: 'language' | 'theme'): void => {
    setOpenPanel(null)
    const trigger = panel === 'language' ? languageTriggerRef.current : themeTriggerRef.current
    trigger?.focus()
  }, [])
  const togglePanel = (panel: 'language' | 'theme'): void => {
    setOpenPanel(current => current === panel ? null : panel)
    setIsStatusPickerOpen(false)
    setMenuNotice(null)
  }
  const selectLocale = useCallback((id: string): void => {
    setLocale(id)
    closePanel('language')
  }, [closePanel, setLocale])
  const selectTheme = useCallback((id: string): void => {
    setTheme(id)
    closePanel('theme')
  }, [closePanel, setTheme])
  const closeLogin = useCallback((): void => { if (!busy) setLoginOpen(false) }, [busy])
  const chooseAvatarFile = (file: File): void => {
    const userId = user?.id
    if (userId === undefined) return
    setAvatarBusy(true)
    setAvatarFailure(null)
    void encodeAvatarFile(file).then(value => avatarUserId.current === userId
      ? saveAvatar(userId, value)
      : undefined).catch((error: unknown) => {
      if (avatarUserId.current !== userId) return
      setAvatarFailure(error instanceof AvatarFileError
        ? error.kind === 'too-large' ? 'avatarTooLarge' : 'avatarInvalid'
        : 'avatarFailed')
    }).finally(() => { setAvatarBusy(false) })
  }
  useEffect(() => {
    if (!menuOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (openPanel !== null) {
        if (event.key === 'Escape') {
          event.preventDefault()
          closePanel(openPanel)
          return
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
          const options = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(`#topbar-user-menu-${openPanel}-options [role="menuitemradio"]`) ?? [])
          if (options.length === 0) return
          event.preventDefault()
          const currentIndex = options.indexOf(document.activeElement as HTMLElement)
          const nextIndex = event.key === 'Home' ? 0
            : event.key === 'End' ? options.length - 1
              : currentIndex < 0 ? 0
                : event.key === 'ArrowDown' ? (currentIndex + 1) % options.length
                  : (currentIndex - 1 + options.length) % options.length
          options[nextIndex]?.focus()
          return
        }
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        handleClose()
        triggerRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [menuOpen, openPanel, closePanel, handleClose])
  const handleMenuFocusOut = (event: ReactFocusEvent<HTMLElement>): void => {
    const target = event.relatedTarget
    if (target === null || target === document.body || target === document.documentElement) return
    if (!(target instanceof Node)) return
    if (menuRef.current?.contains(target) === true || triggerRef.current?.contains(target) === true) return
    handleClose()
  }
  const handlePanelFocusOut = (panel: 'language' | 'theme', event: ReactFocusEvent<HTMLDivElement>): void => {
    const target = event.relatedTarget
    if (target === null || target === document.body || target === document.documentElement) return
    const trigger = panel === 'language' ? languageTriggerRef.current : themeTriggerRef.current
    if (target === trigger) return
    if (target instanceof Node && event.currentTarget.contains(target)) return
    setOpenPanel(null)
  }
  const localeLabel = localeDisplayLabel(locale.active, locale.locales.find(item => item.id === locale.active)?.label ?? locale.active,
    t('languageSimplifiedChinese'), t('languageEnglish'))
  const themeOptions = useMemo(() => {
    const order = ['system', 'light', 'dark']
    const ordered = order.map(id => preferences.themes.find(item => item.id === id)
      ?? { id, colorScheme: id === 'dark' ? 'dark' as const : 'light' as const })
    return [...ordered, ...preferences.themes.filter(item => !order.includes(item.id))]
  }, [preferences.themes])
  const themeLabelFor = useCallback((id: string): string => {
    if (id === 'light') return t('light')
    if (id === 'dark') return t('dark')
    if (id === 'system') return t('system')
    return id
  }, [t])
  const themeLabel = themeLabelFor(preferences.theme)
  const onlineStatus: StatusOption = { key: 'online', label: t('statusOnline'), icon: 'user' }
  const statusOptions: StatusOption[] = [
    { key: 'dnd', label: t('statusDoNotDisturb'), icon: 'bell' },
    { key: 'meeting', label: t('statusInMeeting'), icon: 'calendar' },
    { key: 'break', label: t('statusOnBreak'), icon: 'coffee' },
    onlineStatus,
  ]
  const selectedStatus = statusOptions.find(option => option.key === selectedStatusKey) ?? onlineStatus
  const selectStatus = (key: UserStatusKey): void => {
    setSelectedStatusKey(key)
    writeStoredStatus(statusUserId, key)
    setIsStatusPickerOpen(false)
  }
  const menuStyle: CSSProperties = { position: 'fixed', ...menuStyleFor(triggerRef.current?.getBoundingClientRect() ?? null, 'right', 264, 6, viewport) }
  const panelTrigger = openPanel === 'language' ? languageTriggerRef.current : openPanel === 'theme' ? themeTriggerRef.current : null
  const panelStyle = openPanel === null
    ? {}
    : panelStyleFor(panelTrigger?.getBoundingClientRect() ?? null, openPanel === 'language' ? locale.locales.length : themeOptions.length, viewport)
  const statusPickerStyle = isStatusPickerOpen
    ? statusPickerStyleFor(
      statusTriggerRef.current?.getBoundingClientRect() ?? null,
      menuRef.current?.getBoundingClientRect() ?? null,
      statusOptions.length,
      viewport,
    )
    : {}
  const noticeText = menuNotice === 'openFailed' ? t('pageOpenFailed')
    : preferences.syncNotice === 'failed' ? t('preferencesSyncFailed')
      : preferences.syncNotice === 'unsupported' ? t('preferencesSyncUnsupported') : ''
  return <div className={css.root}>
    <button ref={triggerRef} type="button" className={css.trigger} disabled={busy}
      data-compact={compact || undefined} aria-label={t('profileMenu')} aria-haspopup="menu"
      title={label} aria-expanded={menuOpen} onClick={() => {
        if (!menuOpen && refreshPreferences !== undefined) void refreshPreferences().catch(() => {})
        setMenuOpen(!menuOpen)
        setOpenPanel(null)
        setIsStatusPickerOpen(false)
        setMenuNotice(null)
      }}>
      <span className={css.avatar} aria-hidden="true">
        {visibleAvatarSrc !== null ? <img src={visibleAvatarSrc} alt="" referrerPolicy="no-referrer" onError={() => { setBrokenAvatarSrc(visibleAvatarSrc) }} />
          : signedIn ? avatarText : t('brandMark')}
      </span>
      {!compact && <span className={css.labelGroup}>
        <span className={css.label}>{label}</span>
      </span>}
    </button>
    {menuOpen && typeof document !== 'undefined' && createPortal(<>
      <button type="button" className={css.backdrop} aria-label={t('closeMenu')} onClick={handleClose} />
      <section ref={menuRef} className={css.userMenu} style={menuStyle} role="menu" aria-label={t('profileMenu')}
        onBlur={handleMenuFocusOut}>
        <div className={css.userMenuHeader}>
          <button type="button" className={css.avatarEdit}
            disabled={!signedIn || avatarBusy} aria-label={t('changeAvatar')}
            onClick={() => avatarInput.current?.click()}>
            <span className={`${css.headerAvatar} ${visibleAvatarSrc === null ? css.headerFallback : ''}`} aria-hidden="true">
              {visibleAvatarSrc !== null ? <img src={visibleAvatarSrc} alt="" referrerPolicy="no-referrer" onError={() => { setBrokenAvatarSrc(visibleAvatarSrc) }} />
                : signedIn ? avatarText : t('brandMark')}
            </span>
            {signedIn && <span className={css.avatarBadge} aria-hidden="true">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </span>}
          </button>
          <div className={css.headerCopy}>
            <strong>{label}</strong>
            <small>{signedIn
              ? user.matrixUsername === undefined ? user.email : matrixHandle(user.matrixUsername)
              : accountStatusDescription(accountStatus, attemptPhase, t)}</small>
          </div>
          {signedIn
            ? <button ref={statusTriggerRef} type="button" className={css.onlineStatus}
              data-status="connected" data-status-key={selectedStatus.key}
              aria-label={t('changeStatus')} aria-expanded={isStatusPickerOpen}
              onClick={(event) => {
                event.stopPropagation()
                setIsStatusPickerOpen(open => !open)
                setOpenPanel(null)
              }}>
              <i className={css.statusDot} data-status-key={selectedStatus.key} aria-hidden="true" />
              {selectedStatus.label}
              <svg className={`${css.statusChevron} ${isStatusPickerOpen ? css.statusChevronOpen : ''}`} width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            : <span className={css.accountStatus} data-status={accountStatus}>
              <span className={css.accountStatusDot} aria-hidden="true" />
              {accountStatusText(accountStatus, t)}
            </span>}
        </div>
        {isStatusPickerOpen && <div className={css.statusPicker} style={statusPickerStyle} role="dialog" aria-label={t('myStatus')}>
          <header className={css.statusPickerHeader}>
            <strong>{t('myStatus')}</strong>
            <button type="button" className={css.statusPickerClose} aria-label={t('closeStatusPicker')} title={t('closeStatusPicker')}
              onClick={() => { setIsStatusPickerOpen(false) }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </header>
          {statusOptions.map(option => <button key={option.key} type="button" className={css.statusPickerOption}
            data-active={option.key === selectedStatus.key || undefined} onClick={() => { selectStatus(option.key) }}>
            <StatusGlyph icon={option.icon} />
            <span><strong>{option.label}</strong></span>
            {option.key === selectedStatus.key && <i className={css.statusCheck} aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </i>}
          </button>)}
        </div>}
        <input ref={avatarInput} className={css.avatarInput} type="file" accept="image/jpeg,image/png,image/webp"
          aria-label={t('changeAvatar')} onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file !== undefined) chooseAvatarFile(file)
          }} />
        {account.avatarError === 'load' && <p className={css.notice} role="alert">{t('avatarLoadFailed')}</p>}
        {account.error !== null && <p className={css.notice} role="alert">{t(account.error === 'connection' ? 'connectionFailed' : account.error === 'tenant' ? 'tenantFailed' : 'operationFailed')}</p>}
        {avatarFailure !== null && <p className={css.notice} role="alert">{t(avatarFailure)}</p>}
        <div className={css.divider} role="separator" />
        <button type="button" role="menuitem" className={css.menuItem} disabled={busy} onClick={() => { openPage('messages') }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z" /></svg>
          <span className={css.menuItemLabel}>{t('messages')}</span>
          {unreadCount > 0 && <span className={css.unread} aria-label={t('unreadMessages').replace('{count}', String(unreadCount))}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>}
        </button>
        <div className={css.submenuWrap} role="none">
          <button ref={languageTriggerRef} type="button" role="menuitem" className={css.menuItem}
            data-open={openPanel === 'language' || undefined}
            aria-expanded={openPanel === 'language'}
            aria-controls={openPanel === 'language' ? 'topbar-user-menu-language-options' : undefined}
            disabled={busy}
            onClick={(event) => { event.stopPropagation(); togglePanel('language') }}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></svg>
            <span className={css.menuItemLabel}>{t('displayLanguage')}</span>
            <span className={css.menuValue}>{localeLabel}</span>
            <svg className={css.rowChevron} width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6" /></svg>
          </button>
          {openPanel === 'language' && <div id="topbar-user-menu-language-options" className={css.options} style={panelStyle}
            role="group" aria-label={t('displayLanguage')} onBlur={(event) => { handlePanelFocusOut('language', event) }}>
            {locale.locales.map(option => <button key={option.id} type="button" role="menuitemradio"
              className={css.option} aria-checked={option.id === locale.active}
              onClick={() => { selectLocale(option.id) }}>
              <span>{localeDisplayLabel(option.id, option.label, t('languageSimplifiedChinese'), t('languageEnglish'))}</span>
              {option.id === locale.active && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>}
            </button>)}
          </div>}
        </div>
        <div className={css.submenuWrap} role="none">
          <button ref={themeTriggerRef} type="button" role="menuitem" className={css.menuItem}
            data-open={openPanel === 'theme' || undefined}
            aria-expanded={openPanel === 'theme'}
            aria-controls={openPanel === 'theme' ? 'topbar-user-menu-theme-options' : undefined}
            disabled={busy}
            onClick={(event) => { event.stopPropagation(); togglePanel('theme') }}>
            {preferences.theme === 'dark'
              ? <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13z" /></svg>
              : <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></svg>}
            <span className={css.menuItemLabel}>{t('themeMode')}</span>
            <span className={css.menuValue}>{themeLabel}</span>
            <svg className={css.rowChevron} width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6" /></svg>
          </button>
          {openPanel === 'theme' && <div id="topbar-user-menu-theme-options" className={css.options} style={panelStyle}
            role="group" aria-label={t('themeMode')} onBlur={(event) => { handlePanelFocusOut('theme', event) }}>
            {themeOptions.map(option => <button key={option.id} type="button" role="menuitemradio"
              className={css.option} aria-checked={option.id === preferences.theme}
              onClick={() => { selectTheme(option.id) }}>
              <span>{themeLabelFor(option.id)}</span>
              {option.id === preferences.theme && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>}
            </button>)}
          </div>}
        </div>
        {noticeText !== '' && <p className={css.notice} role="status">{noticeText}</p>}
        <div className={css.divider} role="separator" />
        <button type="button" role="menuitem" className={css.menuItem} disabled={busy} onClick={() => { openPage('settings') }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
          <span className={css.menuItemLabel}>{t('settings')}</span>
        </button>
        <button type="button" role="menuitem" className={css.menuItem} disabled={busy} onClick={() => { openPage('profile') }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8" cy="8" r="1" /><path d="M14 17v-1h-3v1M7 13h10v1" /></svg>
          <span className={css.menuItemLabel}>{t('personalCard')}</span>
        </button>
        <button type="button" role="menuitem" className={css.menuItem} disabled={busy} onClick={() => {
          handleClose()
          if (typeof window.alert === 'function') window.alert(t('helpContactAdmin'))
        }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01" /></svg>
          <span className={css.menuItemLabel}>{t('helpCenter')}</span>
        </button>
        {isTenantAdmin && <>
          <div className={css.divider} role="separator" />
          <button type="button" role="menuitem" className={css.menuItem} disabled={busy} onClick={() => { openPage('admin') }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></svg>
            <span className={css.menuItemLabel}>{t('adminPortal')}</span>
          </button>
        </>}
        <div className={css.divider} role="separator" />
        {signedIn
          ? <button type="button" role="menuitem" className={`${css.menuItem} ${css.danger}`} disabled={busy} onClick={() => { run(logout) }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>
            <span className={css.menuItemLabel}>{t('signOut')}</span>
          </button>
          : <button type="button" role="menuitem" className={css.menuItem} disabled={busy || account.loading}
            onClick={() => {
              handleClose()
              if (loginPending) { setLoginOpen(true); setLoginFailure(false) }
              else beginLogin()
            }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
            <span className={css.menuItemLabel}>{loginPending ? t('loginProgress') : accountStatus === 'failed' ? t('retry') : t('signIn')}</span>
          </button>}
      </section>
    </>, document.body)}
    {loginOpen && !signedIn && <LoginDialog
      account={account}
      busy={busy}
      failed={loginFailure || account.error === 'operation'}
      isDesktop={isDesktop}
      reopenAuthorization={reopen}
      t={t}
      start={start}
      cancel={cancel}
      close={closeLogin} />}
    {officeUnavailable && <ServiceUnavailableOverlay
      onBack={leaveOfficeUnavailable}
      onRetry={retryOffice}
      busy={busy}
    />}
  </div>
}

/** Presence option glyph shared with the office status picker. */
function StatusGlyph({ icon }: { icon: StatusOption['icon'] }) {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {icon === 'bell' && <>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </>}
    {icon === 'calendar' && <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </>}
    {icon === 'coffee' && <>
      <path d="M18 8h1a4 4 0 0 1 0 8h-1" />
      <path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z" />
      <line x1="6" y1="1" x2="6" y2="4" />
      <line x1="10" y1="1" x2="10" y2="4" />
      <line x1="14" y1="1" x2="14" y2="4" />
    </>}
    {icon === 'user' && <>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </>}
  </svg>
}

/** Render the sanitized Matrix username as the Uouo Work account handle. */
function matrixHandle(username: string): string {
  const handle = username.startsWith('@') ? username : `@${username}`
  return handle.includes(':') ? handle : `${handle}:uouo.work`
}

type AccountMenuStatus = 'connected' | 'authorizing' | 'checking' | 'unavailable' | 'failed' | 'signed-out'

/** Localize the state of the Host-owned Uouo account session. */
function accountStatusText(status: AccountMenuStatus, t: (key: UouoAccountKey) => string): string {
  switch (status) {
    case 'connected': return t('connected')
    case 'authorizing': return t('authorizing')
    case 'checking': return t('checkingAccount')
    case 'unavailable': return t('accountStatusUnavailable')
    case 'failed': return t('authorizationFailed')
    case 'signed-out': return t('notSignedIn')
  }
}

/** Explain account state below the identity without implying platform presence. */
function accountStatusDescription(
  status: AccountMenuStatus,
  attemptPhase: 'waiting' | 'exchanging' | 'failed' | undefined,
  t: (key: UouoAccountKey) => string,
): string {
  if (status === 'authorizing') return attemptPhase === 'exchanging' ? t('loginExchanging') : t('loginWaiting')
  if (status === 'checking') return t('checkingAccount')
  if (status === 'unavailable') return t('connectionFailed')
  if (status === 'failed') return t('loginFailed')
  if (status === 'signed-out') return t('signIn')
  return t('connected')
}

/** Sign-in progress and retry controls. */
function LoginDialog({ account, busy, failed, isDesktop, reopenAuthorization, t, start, cancel, close }: {
  account: UouoAccountUiState
  busy: boolean
  failed: boolean
  isDesktop: boolean
  reopenAuthorization: () => void
  t: (key: UouoAccountKey) => string
  start: () => void
  cancel: () => void
  close: () => void
}) {
  const attempt = account.snapshot?.attempt
  const active = attempt?.phase === 'waiting' || attempt?.phase === 'exchanging'
    || (account.loginRequest !== null && attempt?.phase !== 'failed')
  const title = t('loginTitle')
  const dismiss = active ? cancel : close
  return <Modal open headless title={title} onClose={dismiss} className={css.dialog as string}>
    <div className={css.dialogContent}>
      <div className={css.dialogHeader}>
        <h2 className={css.dialogTitle}>{title}</h2>
        <button type="button" className={css.close} aria-label={t('close')} disabled={busy} onClick={dismiss}>
          <IconCloseOutlineRegular size={14} />
        </button>
      </div>
      <p className={css.description}>
        {failed || attempt?.phase === 'failed' ? t('loginFailed')
          : attempt?.phase === 'exchanging' ? t('loginExchanging')
            : active ? t('loginWaiting') : account.loading ? t('loading') : t('loginDescription')}
      </p>
      {account.loginRequest !== null && (isDesktop
        ? <button type="button" className={css.authorizationLink} onClick={() => { reopenAuthorization() }}>{t('openAuthorization')}</button>
        : <a className={css.authorizationLink} href={createUouoLoginPageUrl(account.loginRequest.authorizeUrl)}
          target="_blank" rel="noopener noreferrer">{t('openAuthorization')}</a>)}
    </div>
    <div className={css.actions}>
      <Button variant="outline" className={css.secondaryButton} disabled={busy} onClick={active ? cancel : close}>
        {active ? t('cancel') : t('close')}
      </Button>
      {!active && <Button variant="primary" className={css.primaryButton} disabled={busy || account.loading}
        onClick={start}>{t('signIn')}</Button>}
    </div>
  </Modal>
}
