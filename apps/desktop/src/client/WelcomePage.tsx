/** Desktop welcome presentation; account and credential operations stay in the preload. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/src/client/Toast.tsx'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/src/client/StateDot.tsx'
import type { UouoAccountSnapshot, UouoHostConnectionId, UouoHostDirectory } from '@deepseek-ai/dsh-uouowork-account/types'
import type { WelcomeApi, WelcomeLocalAgentTarget } from '../welcome-api.ts'

type Page = 'key' | 'account' | 'target'

/**
 * Render the standalone welcome flow using shell-owned operations and localized copy.
 * Clearing the account attempt returns to the Agent target selector.
 * @param props.api - isolated preload API; no account credentials reach the renderer.
 * @returns welcome pages with fixed bottom actions.
 */
export function Welcome({ api }: { api: WelcomeApi }) {
  const { messages: m } = api
  const [expiryNotice, setExpiryNotice] = useState(false)
  const [page, setPage] = useState<Page>('target')
  const pageRef = useRef<Page>('target')
  const [attempt, setAttempt] = useState<UouoAccountSnapshot['attempt']>(null)
  const [accountStatus, setAccountStatus] = useState<UouoAccountSnapshot['status']>('signed-out')
  const [activeTenantId, setActiveTenantId] = useState<UouoAccountSnapshot['activeTenantId']>(null)
  const [hostDirectory, setHostDirectory] = useState<UouoHostDirectory>({ hosts: [], activeHostId: null })
  const [localTarget, setLocalTarget] = useState<WelcomeLocalAgentTarget>({ enabled: false, activeHostId: null })
  const [targetLoading, setTargetLoading] = useState(false)
  const [targetBusy, setTargetBusy] = useState(false)
  const [targetError, setTargetError] = useState('')
  const attemptRef = useRef<UouoAccountSnapshot['attempt']>(null)
  const [starting, setStarting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [copyFeedback, setCopyFeedback] = useState<{ status: 'idle' | 'busy' | 'copied' | 'failed' }>({ status: 'idle' })
  const copyState = copyFeedback.status
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const mounted = useRef(true)
  const revision = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const targetApiKeyButton = useRef<HTMLButtonElement>(null)
  const visiblePage = useRef<Page>('target')
  const focusTargetKey = useRef(false)

  function navigate(next: Page) {
    pageRef.current = next
    setPage(next)
  }
  function showAccount(state: UouoAccountSnapshot) {
    if (pageRef.current === 'key') return
    setAccountStatus(state.status)
    setActiveTenantId(state.activeTenantId)
    attemptRef.current = state.attempt
    setAttempt(state.attempt)
    setStarting(false)
    setCopyFeedback({ status: 'idle' })
    setTargetError('')
    navigate(state.attempt === null ? 'target' : 'account')
  }

  useEffect(() => {
    mounted.current = true
    document.documentElement.lang = api.id
    document.title = m.welcomeTitle
    const takeNotice = (): void => {
      void api.takeNotice().then((notice) => {
        if (mounted.current && notice === 'session-expired') setExpiryNotice(true)
      }).catch((_closedChannel: unknown) => {
        // A closed Welcome IPC channel must not interrupt the sign-in page.
      })
    }
    takeNotice()
    const stop = api.onAccountState((state) => {
      revision.current++
      takeNotice()
      showAccount(state)
    })
    const current = revision.current
    void api.getAccountState().then((state) => {
      if (mounted.current && revision.current === current) showAccount(state)
    }).catch(() => {
      // The initial snapshot can fail while a starting Host is still recovering.
    })
    return () => { mounted.current = false; stop() }
  }, [api, m.welcomeTitle])

  useEffect(() => {
    if (page !== 'target') return
    if (accountStatus !== 'signed-in') {
      setHostDirectory({ hosts: [], activeHostId: null })
      setLocalTarget({ enabled: false, activeHostId: null })
      setTargetLoading(false)
      setTargetError('')
      return
    }
    let active = true
    setTargetLoading(true)
    setTargetError('')
    void Promise.all([api.getHostDirectory(), api.getLocalAgentTarget()]).then(([directory, target]) => {
      if (!active) return
      setHostDirectory(directory)
      setLocalTarget(target)
    }).catch(() => {
      if (active) setTargetError(m.welcomeAgentTargetsFailed)
    }).finally(() => {
      if (active) setTargetLoading(false)
    })
    return () => { active = false }
  }, [accountStatus, api, activeTenantId, m.welcomeAgentTargetsFailed, page])

  useEffect(() => {
    if (page === 'key') input.current?.focus()
    else if (page === 'target' && focusTargetKey.current) {
      focusTargetKey.current = false
      targetApiKeyButton.current?.focus()
    }
    if (page === 'target' && visiblePage.current !== 'target') void api.analytics?.('auth_page_view', {})
    visiblePage.current = page
  }, [page, api])

  useEffect(() => {
    if (copyState !== 'copied' && copyState !== 'failed') return
    const timer = setTimeout(() => { setCopyFeedback({ status: 'idle' }) }, 2000)
    return () => { clearTimeout(timer) }
  }, [copyFeedback])

  async function saveKey(event: SyntheticEvent) {
    event.preventDefault()
    if (busyRef.current) return
    void api.analytics?.('api_key_save_click', {})
    const value = draft.trim()
    if (!/^[\x21-\x7e]+$/.test(value) || /^[A-Z][A-Z0-9_]*=[^=]/.test(value)
      || ((value.startsWith('"') || value.startsWith("'") || value.charCodeAt(0) === 96) && value.at(-1) === value[0])) {
      setError(value === '' ? m.welcomeKeyBlank : m.welcomeKeyInvalid)
      input.current?.focus()
      return
    }
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await api.saveApiKey(value)
      if (!mounted.current) return
      if (result.ok) { setDraft(''); navigate('target') }
      else setError(m.welcomeKeyFailed)
    } catch {
      if (mounted.current) setError(m.welcomeKeyFailed)
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }
  async function skip() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await api.skip()
      if (mounted.current) { setDraft(''); navigate('target') }
    } catch {
      if (mounted.current) setError(m.welcomeContinueFailed)
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }
  async function openLocalAgent() {
    if (busyRef.current) return
    busyRef.current = true
    setTargetBusy(true)
    setTargetError('')
    try {
      await api.openLocalAgent()
    } catch {
      if (mounted.current) setTargetError(m.welcomeContinueFailed)
    } finally {
      busyRef.current = false
      if (mounted.current) setTargetBusy(false)
    }
  }
  async function openCloudAgent() {
    if (busyRef.current) return
    busyRef.current = true
    setTargetBusy(true)
    setTargetError('')
    try {
      await api.openCloudAgent()
    } catch {
      if (mounted.current) setTargetError(m.welcomeAgentTargetsFailed)
    } finally {
      busyRef.current = false
      if (mounted.current) setTargetBusy(false)
    }
  }
  async function openRegisteredAgent(hostId: UouoHostConnectionId) {
    if (busyRef.current) return
    busyRef.current = true
    setTargetBusy(true)
    setTargetError('')
    try {
      await api.openAgentHost(hostId)
    } catch {
      if (mounted.current) setTargetError(m.welcomeAgentTargetsFailed)
    } finally {
      busyRef.current = false
      if (mounted.current) setTargetBusy(false)
    }
  }
  async function start() {
    navigate('account')
    setStarting(true)
    setAttempt(null)
    attemptRef.current = null
    const current = ++revision.current
    try {
      const state = await api.startSignIn()
      if (mounted.current && revision.current === current) showAccount(state)
    } catch {
      if (mounted.current && revision.current === current) setStarting(false)
    }
  }
  async function cancel() {
    if (cancelling || attemptRef.current === null) return
    setCancelling(true)
    const current = ++revision.current
    let state: UouoAccountSnapshot | undefined
    try {
      state = await api.cancelSignIn(attemptRef.current.id)
    } catch (_cancelFailed) {
      // The current attempt remains visible so cancellation can be retried.
    } finally {
      if (mounted.current) setCancelling(false)
    }
    if (state !== undefined && mounted.current && revision.current === current) showAccount(state)
  }
  async function copyLink() {
    const current = attemptRef.current
    if (current?.phase !== 'waiting' || (copyState === 'busy' || copyState === 'copied')) return
    setCopyFeedback({ status: 'busy' })
    try {
      await api.copySignInLink(current.id)
      if (mounted.current && attemptRef.current === current) setCopyFeedback({ status: 'copied' })
    } catch {
      if (mounted.current && attemptRef.current === current) setCopyFeedback({ status: 'failed' })
    }
  }

  const phase = starting ? 'waiting' : attempt?.phase ?? 'failed'
  const waiting = phase === 'waiting'
  const failed = phase === 'failed'
  const exchanging = phase === 'exchanging'
  const title = starting ? m.welcomeAuthStarting
    : waiting ? m.welcomeAuthWaiting : failed ? m.welcomeAuthFailed : m.welcomeAuthExchanging
  const heading = page === 'key' ? 'key-title' : page === 'target' ? 'agent-target-title' : 'auth-status'
  const dismissExpiry = useCallback((): void => { setExpiryNotice(false) }, [])
  const signedIn = accountStatus === 'signed-in'
  const activeHostId = hostDirectory.activeHostId
  const cloudHost = signedIn
    ? hostDirectory.hosts.find(host => host.kind === 'cloud' && host.id === activeHostId)
      ?? hostDirectory.hosts.find(host => host.kind === 'cloud')
    : undefined
  const linkedHosts = hostDirectory.hosts.filter(host => host.kind !== 'cloud')
  const localSelected = signedIn
    && (localTarget.enabled || activeHostId === null)
  const cloudSelected = cloudHost !== undefined && signedIn && !localSelected && activeHostId === cloudHost.id

  return <>
    {expiryNotice && <Toast text={m.welcomeSessionExpired} onDone={dismissExpiry} />}
    <div className="titlebar" aria-hidden="true" />
    <main className="welcome" aria-labelledby={heading}>
      <img className="brand" src="assets/welcome-brand.svg" alt={m.welcomeBrand} width="472" height="40" />
      <form id="key-form" className="key-form" hidden={page !== 'key'} noValidate onSubmit={(event) => { void saveKey(event) }} aria-busy={busy}>
        <header className="key-heading"><h1 id="key-title">{m.welcomeKeyTitle}</h1><p id="key-description">{m.welcomeKeyDescription}</p></header>
        <div className="key-field">
          <label className="visually-hidden" htmlFor="key-input">{m.welcomeKeyPlaceholder}</label>
          <input ref={input} id="key-input" type="password" autoComplete="new-password" autoCapitalize="off" spellCheck={false} required
            aria-describedby="key-description key-error" aria-invalid={error !== ''} placeholder={m.welcomeKeyPlaceholder}
            value={draft} disabled={busy} onChange={(event) => { setDraft(event.target.value); setError('') }} />
          <p id="key-error" className="key-error" role="alert" hidden={error === ''}>{error}</p>
        </div>
      </form>
      <section id="auth-page" className={`key-heading ${waiting ? 'auth-waiting' : ''}`}
        hidden={page !== 'account'} aria-live="polite">
        <h1 id="auth-status">{title}</h1>
        <p id="auth-description" hidden={!waiting}>{m.welcomeAuthWaitingDescription}</p>
        <button id="auth-copy" className="copy-link" type="button" hidden={!waiting} disabled={!waiting || (copyState === 'busy' || copyState === 'copied')} onClick={() => { void copyLink() }}>
          {copyState === 'copied' ? m.welcomeAuthCopied : copyState === 'failed' ? m.welcomeAuthCopyFailed : m.welcomeAuthCopyLink}
        </button>
      </section>
      <section id="agent-targets" className="agent-targets" hidden={page !== 'target'} aria-live="polite" aria-busy={targetLoading || targetBusy}>
        <header className="target-heading">
          <h1 id="agent-target-title">{m.welcomeAgentTargetTitle}</h1>
          <p>{m.welcomeAgentTargetDescription}</p>
        </header>
        <div className="target-list">
          <button className="target-card local-target" type="button" disabled={targetLoading || targetBusy}
            aria-current={localSelected ? 'true' : undefined} onClick={() => { void openLocalAgent() }}>
            <span className="target-copy"><strong>{m.welcomeAgentLocalTitle}</strong><small>{m.welcomeAgentLocalDescription}</small></span>
            <span className={`target-badge ${localSelected ? 'target-current' : ''}`}>
              {localSelected ? m.welcomeAgentCurrent : m.welcomeAgentDesktop}
            </span>
          </button>
          <button className="target-card cloud-target" type="button" disabled={targetLoading || targetBusy}
            aria-current={cloudSelected ? 'true' : undefined} onClick={() => { void openCloudAgent() }}>
            <span className="target-copy"><strong>{cloudHost?.name ?? m.welcomeAgentCloudTitle}</strong><small>{m.welcomeAgentCloudDescription}</small></span>
            <span className={`target-badge ${cloudSelected ? 'target-current' : ''}`}>
              {cloudSelected ? m.welcomeAgentCurrent : m.welcomeAgentCloud}
            </span>
          </button>
          {linkedHosts.map((host) => {
            const selected = !localSelected && host.id === activeHostId
            return <button key={host.id} className="target-card" type="button" disabled={targetLoading || targetBusy}
              aria-current={selected ? 'true' : undefined}
              onClick={() => { void openRegisteredAgent(host.id) }}>
              <span className="target-copy"><strong>{host.name}</strong><small>{m.welcomeAgentLinkedDesktopDescription}</small></span>
              <span className={`target-badge ${selected ? 'target-current' : ''}`}>
                {selected ? m.welcomeAgentCurrent : m.welcomeAgentDesktop}
              </span>
            </button>
          })}
        </div>
        <p className="target-error" role="alert" hidden={targetError === ''}>{targetError}</p>
        {targetLoading && <p className="target-loading">{m.welcomeAgentTargetsLoading}</p>}
        {!targetLoading && accountStatus === 'signed-out' && (
          <div className="target-sign-in">
            <p>{m.welcomeAgentTargetDescription}</p>
            <div className="target-actions">
              <button id="sign-in" className="secondary" type="button" onClick={() => {
                void api.analytics?.('auth_page_click', { button_name: 'sign_in' }); void start()
              }}>{m.welcomeSignIn}</button>
              <button ref={targetApiKeyButton} id="api-key" className="back" type="button" onClick={() => {
                void api.analytics?.('auth_page_click', { button_name: 'api-key' }); navigate('key')
              }}>{m.welcomeApiKey}</button>
            </div>
          </div>
        )}
        {!targetLoading && accountStatus === 'signed-in' && hostDirectory.hosts.length === 0 && (
          <p className="target-empty">{m.welcomeAgentNoLinkedHosts}</p>
        )}
      </section>
      <div id="auth-actions" className="actions" hidden={page !== 'account'}>
        <button id="auth-loading" className="primary" type="button" hidden={failed} disabled aria-label={exchanging ? m.welcomeAuthExchanging : starting ? m.welcomeAuthStarting : m.welcomeAuthInProgress}>
          <StateDot state="ongoing" size={16} className="welcome-loading" />
        </button>
        <button id="auth-retry" className="primary" type="button" hidden={!failed} onClick={() => { void api.analytics?.('auth_page_click', { button_name: 'sign_in' }); void start() }}>{m.welcomeAuthRetry}</button>
        <button id="auth-api-key" className="secondary" type="button" hidden={!failed} onClick={() => { void api.analytics?.('auth_page_click', { button_name: 'api-key' }); navigate('key') }}>{m.welcomeApiKey}</button>
        <button id="auth-cancel" className="secondary" type="button" hidden={failed}
          disabled={cancelling || exchanging || (starting && !attempt?.id)}
          onClick={() => { void cancel() }}>{m.welcomeAuthCancel}</button>
      </div>
      <div id="key-actions" className="actions" hidden={page !== 'key'}>
        <button id="save-key" className="primary" type="submit" form="key-form" disabled={busy || draft.trim() === ''}>{m.welcomeKeySave}</button>
        <button id="skip-key" className="secondary" type="button" disabled={busy} onClick={() => { void skip() }}>{m.welcomeKeyLater}</button>
        <button id="back-to-login" className="back" type="button" disabled={busy} onClick={() => {
          if (busyRef.current) return
          setDraft(''); setError(''); focusTargetKey.current = true; navigate('target')
        }}>{m.welcomeKeyBack}</button>
      </div>
    </main>
  </>
}
