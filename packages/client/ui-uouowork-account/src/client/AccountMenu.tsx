/** Topbar account menu and sign-in dialog. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button, IconCheckOutlineRegular, IconChevronRightOutlineRegular,
  IconCloseOutlineRegular, IconGlobeOutlineRegular, IconLightOutlineRegular, IconMailUnreadOutlineRegular,
  IconQuestionOutlineRegular, IconRightUpOutlineRegular, IconSettingsOutlineRegular, IconUserOutlineRegular, Menu, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import type { UouoTenantId, UouoUserId, UouoWorkPage } from '@deepseek-ai/dsh-uouowork-account/types'
import type { UouoAccountUiState } from './account-ui.ts'
import type { UouoAccountKey } from './locales.ts'
import css from './AccountMenu.module.css'
import { AvatarFileError, encodeAvatarFile } from './avatar-file.ts'

/** Data and actions supplied by the Uouo account plugin. */
export interface AccountMenuInjected {
  hooks: {
    account: ObservableSnapshot<UouoAccountUiState>
    locale: ObservableSnapshot<LocaleSnapshot>
    preferences: ObservableSnapshot<AccountMenuPreferences>
  }
  /** Whether the Desktop mode and authorization bridge is present. */
  isDesktop: boolean
  /** Begin account authorization and send its URL to the reserved browser tab.
   * @param openBrowser - navigate an already opened tab to the authorize URL.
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
  /** Open the Desktop Office mode. */
  openOffice: () => Promise<string | undefined>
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

/** @param props - topbar width, account state and Uouo Work actions. @returns the account menu and sign-in dialog. */
export function AccountMenu({ compact, useAccount, useLocale, usePreferences, isDesktop, requestLogin, cancelLogin,
  reopenAuthorization, logout, saveAvatar, openPlatformPage, refreshPreferences, setLocale, setTheme, t }: AccountMenuProps) {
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
  const [menuOpen, setMenuOpen] = useState(false)
  const [openPanel, setOpenPanel] = useState<'language' | 'theme' | null>(null)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarFailure, setAvatarFailure] = useState<'avatarInvalid' | 'avatarTooLarge' | 'avatarFailed' | null>(null)
  const [brokenAvatarSrc, setBrokenAvatarSrc] = useState<string | null>(null)
  const [menuNotice, setMenuNotice] = useState<'help' | 'openFailed' | null>(null)
  const [loginOpen, setLoginOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loginFailure, setLoginFailure] = useState(false)
  const avatarInput = useRef<HTMLInputElement>(null)
  const avatarUserId = useRef<UouoUserId | undefined>(user?.id)
  useEffect(() => {
    avatarUserId.current = user?.id
    setBrokenAvatarSrc(null)
  }, [user?.id])
  const label = signedIn ? user.name || user.email || t('accountMenu')
    : accountStatus === 'authorizing' ? t('loginInProgress')
      : accountStatus === 'checking' ? t('checkingAccount')
        : accountStatus === 'unavailable' ? t('accountStatusUnavailable') : t('signedOut')
  const avatarText = Array.from((user?.name || user?.email || t('brandMark')).trim())[0]?.toUpperCase() ?? t('brandMark')
  const avatarSrc = signedIn ? account.avatarSrc : null
  const visibleAvatarSrc = avatarSrc !== null && avatarSrc !== brokenAvatarSrc ? avatarSrc : null
  const accessibleLabel = signedIn
    ? [t('agentMode'), user.name, user.email, activeTenant?.name].filter(Boolean).join(', ')
    : [t('agentMode'), label, accountStatusText(accountStatus, t)].join(', ')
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
  const run = (action: () => Promise<void>): void => {
    setMenuOpen(false)
    setBusy(true)
    void action().catch((_error: unknown) => {
      // The injected action publishes its localized failure through account state.
    }).finally(() => { setBusy(false) })
  }
  const openPage = (page: UouoWorkPage): void => {
    setMenuNotice(null)
    setBusy(true)
    if (openPlatformPage === undefined) {
      setMenuNotice('openFailed')
      setBusy(false)
      return
    }
    let tab: Window | null = null
    if (!isDesktop) {
      tab = window.open('about:blank', '_blank')
      if (tab !== null) tab.opener = null
    }
    void openPlatformPage(page).then((url) => {
      if (url !== undefined) {
        if (tab !== null && !tab.closed) tab.location.replace(url)
        else window.location.assign(url)
      }
      setMenuOpen(false)
    }).catch(() => {
      if (tab !== null && !tab.closed) tab.close()
      setMenuNotice('openFailed')
    }).finally(() => { setBusy(false) })
  }
  const handleClose = useCallback((): void => {
    setMenuOpen(false)
    setOpenPanel(null)
    setMenuNotice(null)
  }, [])
  const closePanel = useCallback((): void => { setOpenPanel(null) }, [])
  const selectLocale = useCallback((id: string): void => { setLocale(id); setOpenPanel(null) }, [setLocale])
  const selectTheme = useCallback((id: string): void => { setTheme(id); setOpenPanel(null) }, [setTheme])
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
  const localeLabel = locale.locales.find(item => item.id === locale.active)?.label ?? locale.active
  const languageItems = useMemo(() => locale.locales.map(option => ({
    id: option.id,
    label: <span className={css.choiceLabel} data-selected={option.id === locale.active || undefined}>
      <span>{option.label}</span>{option.id === locale.active && <IconCheckOutlineRegular className={css.choiceCheck} />}
    </span>,
  })), [locale.locales, locale.active])
  const themeOptions = useMemo(() => [
    ...preferences.themes.filter(item => item.id === 'light' || item.id === 'dark'),
    { id: 'system', colorScheme: 'light' as const },
    ...preferences.themes.filter(item => item.id !== 'light' && item.id !== 'dark' && item.id !== 'system'),
  ], [preferences.themes])
  const themeItems = useMemo(() => themeOptions.map((option) => {
    const selected = option.id === preferences.theme
    const label = option.id === 'light' ? t('light') : option.id === 'dark' ? t('dark') : option.id === 'system' ? t('system') : option.id
    return {
      id: option.id,
      label: <span className={css.choiceLabel} data-selected={selected || undefined}>
        <span>{label}</span>{selected && <IconCheckOutlineRegular className={css.choiceCheck} />}
      </span>,
    }
  }), [preferences.theme, t, themeOptions])
  const themeLabel = preferences.theme === 'dark' ? t('dark')
    : preferences.theme === 'light' ? t('light')
      : preferences.theme === 'system' ? t('system') : preferences.theme
  return <div className={css.root}>
    <button type="button" className={css.trigger} disabled={busy}
      data-compact={compact || undefined} aria-label={accessibleLabel} aria-haspopup="dialog"
      aria-expanded={menuOpen} onClick={() => {
        if (!menuOpen && refreshPreferences !== undefined) void refreshPreferences().catch(() => {})
        setMenuOpen(!menuOpen)
        setOpenPanel(null)
        setMenuNotice(null)
      }}>
      <span className={css.avatar} aria-hidden="true">
        {visibleAvatarSrc !== null ? <img src={visibleAvatarSrc} alt="" referrerPolicy="no-referrer" onError={() =>{  setBrokenAvatarSrc(visibleAvatarSrc) }} />
          : signedIn ? avatarText : t('brandMark')}
      </span>
      {!compact && <span className={css.labelGroup}>
        <span className={css.label}>{label}</span>
      </span>}
    </button>
    {menuOpen && <Modal open headless title={t('profileMenu')} onClose={handleClose} className={css.profileDialog ?? ''}>
      <div className={css.profileHeader}>
        <button type="button" className={css.profileAvatarButton}
          disabled={!signedIn || avatarBusy} aria-label={t('changeAvatar')}
          onClick={() => avatarInput.current?.click()}>
          <span className={css.profileAvatar} aria-hidden="true">
            {visibleAvatarSrc !== null ? <img src={visibleAvatarSrc} alt="" referrerPolicy="no-referrer" onError={() =>{  setBrokenAvatarSrc(visibleAvatarSrc) }} />
              : signedIn ? avatarText : t('brandMark')}
          </span>
          {signedIn && <span className={css.avatarEditBadge} aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path d="M2.3 5.2h2l1-1.5h5.4l1 1.5h2v7.2H2.3V5.2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
              <circle cx="8" cy="8.8" r="2.1" stroke="currentColor" strokeWidth="1.3" />
            </svg>
          </span>}
        </button>
        <span className={css.profileIdentity}>
          <strong>{label}</strong>
          <small>{signedIn
            ? user.matrixUsername === undefined ? user.email : matrixHandle(user.matrixUsername)
            : accountStatusDescription(accountStatus, attemptPhase, t)}</small>
        </span>
        <span className={css.accountStatus} data-status={accountStatus}>
          <span className={css.accountStatusDot} aria-hidden="true" />
          {accountStatusText(accountStatus, t)}
        </span>
      </div>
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
      <button type="button" className={css.menuItem} onClick={() => { openPage('messages') }}>
        <IconMailUnreadOutlineRegular size={18} />
        <span>{t('messages')}</span>
      </button>
      <Menu open={openPanel === 'language'} items={languageItems}
        side="right" portal maxVisibleRows={5} listClassName={css.choiceMenu} onClose={closePanel}
        onSelect={selectLocale}
        anchor={<button type="button" className={css.menuItem} data-open={openPanel === 'language' || undefined}
          aria-haspopup="menu" aria-expanded={openPanel === 'language'}
          onClick={() => { setOpenPanel(value => value === 'language' ? null : 'language'); setMenuNotice(null) }}>
          <IconGlobeOutlineRegular size={18} />
          <span className={css.menuItemLabel}>{t('displayLanguage')}</span>
          <span className={css.menuValue}>{localeLabel}</span>
          <IconChevronRightOutlineRegular size={15} className={css.chevron} />
        </button>} />
      <Menu open={openPanel === 'theme'} items={themeItems}
        side="right" portal listClassName={css.choiceMenu} onClose={closePanel}
        onSelect={selectTheme}
        anchor={<button type="button" className={css.menuItem} data-open={openPanel === 'theme' || undefined}
          aria-haspopup="menu" aria-expanded={openPanel === 'theme'}
          onClick={() => { setOpenPanel(value => value === 'theme' ? null : 'theme'); setMenuNotice(null) }}>
          <IconLightOutlineRegular size={18} />
          <span className={css.menuItemLabel}>{t('themeMode')}</span>
          <span className={css.menuValue}>{themeLabel}</span>
          <IconChevronRightOutlineRegular size={15} className={css.chevron} />
        </button>} />
      {(menuNotice !== null || preferences.syncNotice != null) && <p className={css.notice} role="status">
        {menuNotice === 'help' ? t('helpContactAdmin')
          : menuNotice === 'openFailed' ? t('pageOpenFailed')
            : preferences.syncNotice === 'failed' ? t('preferencesSyncFailed')
              : preferences.syncNotice === 'unsupported' ? t('preferencesSyncUnsupported') : ''}
      </p>}
      <div className={css.divider} role="separator" />
      <button type="button" className={css.menuItem} onClick={() => { openPage('settings') }}>
        <IconSettingsOutlineRegular size={18} /><span>{t('settings')}</span>
      </button>
      <button type="button" className={css.menuItem} onClick={() => { openPage('profile') }}>
        <IconUserOutlineRegular size={18} /><span>{t('personalCard')}</span>
      </button>
      <button type="button" className={css.menuItem} onClick={() => { setMenuNotice('help') }}>
        <IconQuestionOutlineRegular size={18} /><span>{t('helpCenter')}</span>
      </button>
      <div className={css.divider} role="separator" />
      <button type="button" className={css.menuItem} onClick={() => { openPage('admin') }}>
        <IconRightUpOutlineRegular size={18} /><span>{t('adminPortal')}</span>
      </button>
      <div className={css.divider} role="separator" />
      {signedIn
        ? <button type="button" className={`${css.menuItem} ${css.danger}`} disabled={busy} onClick={() => { run(logout) }}>
          <IconCloseOutlineRegular size={18} /><span>{t('signOut')}</span>
        </button>
        : <button type="button" className={css.menuItem} disabled={busy || account.loading}
          onClick={() => {
            handleClose()
            if (loginPending) { setLoginOpen(true); setLoginFailure(false) }
            else beginLogin()
          }}>
          <IconUserOutlineRegular size={18} /><span>{loginPending ? t('loginProgress') : accountStatus === 'failed' ? t('retry') : t('signIn')}</span>
        </button>}
    </Modal>}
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
  </div>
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
        ? <button type="button" className={css.authorizationLink} onClick={() => {  reopenAuthorization() }}>{t('openAuthorization')}</button>
        : <a className={css.authorizationLink} href={account.loginRequest.authorizeUrl}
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
