/** Block the Web workspace until its Host-owned Uouo Work account is signed in. */
import { useCallback, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UouoAccountUiState } from './account-ui.ts'
import css from './WebLoginGate.module.css'

/** Account actions and state supplied by the Uouo Work account plugin. */
export interface UouoWebLoginGateInjected {
  /** Reactive account status used to hold or release the workspace. */
  hooks: { account: ObservableSnapshot<UouoAccountUiState> }
  /** True when the Desktop carrier owns the separate welcome and login flow. */
  isDesktop: boolean
  /** @param openBrowser - redirects a tab opened by the initiating user gesture. */
  requestLogin: (openBrowser: (url: string) => void) => Promise<void>
  /** Cancel the active Host-owned authorization attempt. */
  cancelLogin: () => Promise<void>
}

/** Full-screen Web sign-in requirement; Desktop uses its own welcome flow. */
export type UouoWebLoginGateProps = PropsRuntime<'shell.overlay'>
  & InjectFace<UouoWebLoginGateInjected>
  & PropsLocale<'uouowork.account'>

/** Render a blocking Uouo Work sign-in dialog for the Web workspace.
 * @param props - account state, login actions, and localized copy.
 * @returns null for Desktop or a signed-in Web account; otherwise the blocking sign-in dialog.
 */
export function UouoWebLoginGate({ useAccount, isDesktop, requestLogin, cancelLogin, t }: UouoWebLoginGateProps) {
  const account = useAccount(value => value)
  const [busy, setBusy] = useState(false)
  const [loginFailure, setLoginFailure] = useState(false)
  const [loginFailureCode, setLoginFailureCode] = useState<string | null>(null)
  const start = useCallback((): void => {
    if (busy || account.loading) return
    setBusy(true)
    setLoginFailure(false)
    setLoginFailureCode(null)
    const tab = window.open('about:blank', '_blank')
    if (tab !== null) tab.opener = null
    void requestLogin((url) => {
      if (tab !== null && !tab.closed) tab.location.replace(url)
    }).catch((error: unknown) => {
      if (tab !== null && !tab.closed) tab.close()
      setLoginFailureCode(readSafeErrorCode(error))
      setLoginFailure(true)
    }).finally(() => { setBusy(false) })
  }, [account.loading, busy, requestLogin])
  const cancel = useCallback((): void => {
    if (busy) return
    setBusy(true)
    setLoginFailure(false)
    setLoginFailureCode(null)
    void cancelLogin().catch(() => { setLoginFailure(true) }).finally(() => { setBusy(false) })
  }, [busy, cancelLogin])
  const closeModal = useCallback((): void => {}, [])
  const reload = useCallback((): void => { window.location.reload() }, [])
  const signedIn = account.snapshot?.status === 'signed-in'
    && account.error !== 'connection'
  if (isDesktop || signedIn) return null

  const attempt = account.snapshot?.attempt
  const activeAttempt = attempt?.phase === 'waiting' || attempt?.phase === 'exchanging'
  const active = activeAttempt || (account.loginRequest !== null && attempt?.phase !== 'failed')
  const failed = loginFailure || attempt?.phase === 'failed'
  let failureDetail: string | null = null
  if (attempt?.phase === 'failed') failureDetail = attempt.message ?? t('loginFailed')
  else if (loginFailureCode === 'UOUO_CALLBACK_UNAVAILABLE') failureDetail = t('loginCallbackUnavailable')
  else if (loginFailureCode !== null) failureDetail = `${t('loginErrorCodePrefix')}${loginFailureCode}`
  let description = t('loginDescription')
  if (account.loading) description = t('loading')
  else if (account.error === 'connection') description = t('connectionFailed')
  else if (failureDetail !== null) description = failureDetail
  else if (failed || account.error !== null) description = t('loginFailed')
  else if (active) description = attempt?.phase === 'exchanging' ? t('loginExchanging') : t('loginWaiting')

  return <Modal open headless title={t('loginTitle')} onClose={closeModal} className={css.dialog as string}>
    <div className={css.content}>
      <span className={css.mark} aria-hidden="true">{t('brandMark')}</span>
      <h1 className={css.title}>{t('loginTitle')}</h1>
      <p className={css.description} role={account.loading ? 'status' : failed || account.error !== null ? 'alert' : 'status'}>
        {description}
      </p>
      {account.loginRequest !== null && active && <a className={css.authorizationLink}
        href={account.loginRequest.authorizeUrl} target="_blank" rel="noopener noreferrer">
        {t('openAuthorization')}
      </a>}
      <div className={css.actions}>
        {active && <Button variant="outline" className={css.secondaryButton} disabled={busy} onClick={cancel}>
          {t('cancel')}
        </Button>}
        {!active && !account.loading && <Button variant="primary" className={css.primaryButton} disabled={busy}
          data-modal-autofocus onClick={account.error === 'connection' ? reload : start}>
          {failed || account.error !== null ? t('retry') : t('signIn')}
        </Button>}
      </div>
    </div>
  </Modal>
}

function readSafeErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null
  const { code } = error
  return typeof code === 'string' && /^[A-Za-z][A-Za-z0-9_./-]{0,95}$/.test(code) ? code : null
}
