/** Account and tenant scoped DSH Host selection and device links. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { IconLinkOutlineRegular, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UouoHostConnection, UouoHostConnectionId, UouoHostDirectory, UouoLoginAttemptId, UouoTenantId, UouoUserId } from '@deepseek-ai/dsh-uouowork-account/types'
import { isLocalDesktopTargetSelected, settleHostDirectoryRead, type DesktopLocalAgentTargetState } from './host-directory-read.ts'
import type { AccountMenuInjected } from './AccountMenu.tsx'
import css from './HostConnectionsControl.module.css'

/** Account Remote state and actions used to load and change the shared Host directory. */
export interface HostConnectionsControlInjected {
  readonly hooks: Pick<AccountMenuInjected['hooks'], 'account'>
  readonly canOpenLocalHost: boolean
  getLocalAgentTarget(): Promise<DesktopLocalAgentTargetState | null>
  readonly currentHostOrigin: string | null
  listHostConnections(userId: UouoUserId, tenantId: UouoTenantId): Promise<UouoHostDirectory>
  selectHostConnection(userId: UouoUserId, tenantId: UouoTenantId,
    hostId: UouoHostConnectionId): Promise<UouoHostConnectionId>
  renameHostConnection(userId: UouoUserId, tenantId: UouoTenantId,
    hostId: UouoHostConnectionId, name: string): Promise<UouoHostConnection>
  createHostLinkChallenge(userId: UouoUserId, tenantId: UouoTenantId, input: {
    readonly name: string
    readonly endpoint: string
    readonly kind: 'cloud' | 'desktop'
  }): Promise<{ readonly token: string; readonly expiresAt: string }>
  completeHostLinkChallenge(userId: UouoUserId, tenantId: UouoTenantId, token: string): Promise<UouoHostConnection>
  requestHostLinkReauthentication(tenantId: UouoTenantId): Promise<UouoLoginAttemptId>
  cancelHostLinkReauthentication(attemptId: UouoLoginAttemptId): Promise<void>
  unlinkHostConnection(userId: UouoUserId, tenantId: UouoTenantId, hostId: UouoHostConnectionId): Promise<void>
  openHostAuthentication(url: string): Promise<void>
  openHost(endpoint: string, tenantId: UouoTenantId): Promise<void>
}

/** Sidebar owner props, account state, Host actions, and localized labels. */
export type HostConnectionsControlProps = PropsRuntime<'sidebar.footer.action'>
  & InjectFace<HostConnectionsControlInjected> & PropsLocale<'uouowork.account'>

interface HostLinkAuthRequest {
  readonly tenantId: string
  readonly token: string
}

/** Open Host settings from the sidebar footer and manage linked Hosts. */
export function HostConnectionsControl({
  useAccount, canOpenLocalHost, getLocalAgentTarget, currentHostOrigin, listHostConnections, selectHostConnection, renameHostConnection,
  createHostLinkChallenge, completeHostLinkChallenge,
  requestHostLinkReauthentication, cancelHostLinkReauthentication,
  unlinkHostConnection, openHostAuthentication, openHost, t,
}: HostConnectionsControlProps) {
  const account = useAccount(value => value)
  const user = account.snapshot?.status === 'signed-in' ? account.snapshot.user : null
  const tenantId = account.snapshot?.status === 'signed-in' ? account.snapshot.activeTenantId : null
  const userId = user?.id ?? null
  const [directory, setDirectory] = useState<UouoHostDirectory | null>(null)
  const [localCurrentOverride, setLocalCurrentOverride] = useState<{ readonly activeHostId: string | null } | null>(null)
  const [hostLinkRequest, setHostLinkRequest] = useState<HostLinkAuthRequest | null>(() => readHostLinkAuthRequest())
  const [dialogOpen, setDialogOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const closeDialog = useCallback((): void => { if (busyId === null) setDialogOpen(false) }, [busyId])
  const [error, setError] = useState<string | null>(null)
  const [hostAuthNotice, setHostAuthNotice] = useState<'pending' | 'linking' | 'added' | 'failed' | 'mismatch' | null>(null)
  const [reauthAttemptId, setReauthAttemptId] = useState<UouoLoginAttemptId | null>(null)
  const [pendingHostEndpoint, setPendingHostEndpoint] = useState<string | null>(null)
  const [editingHostId, setEditingHostId] = useState<UouoHostConnectionId | null>(null)
  const [editedName, setEditedName] = useState('')
  const [name, setName] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const [kind, setKind] = useState<'cloud' | 'desktop'>(canOpenLocalHost ? 'desktop' : 'cloud')
  const navigationTarget = useRef<string | null>(null)
  const attemptedHostLink = useRef<string | null>(null)
  const observedReauthAttempt = useRef<UouoLoginAttemptId | null>(null)
  const selectedHostId = localCurrentOverride === null ? directory?.activeHostId ?? null : null

  const applyDirectorySnapshot = (next: UouoHostDirectory, localTarget: DesktopLocalAgentTargetState | null,
    expectedUser: UouoUserId, expectedTenant: UouoTenantId): void => {
    const savedOverride = readLocalCurrentOverride(expectedUser, expectedTenant)
    const localTargetSelected = isLocalDesktopTargetSelected(localTarget)
    const localOverride = localTargetSelected ? { activeHostId: next.activeHostId } : savedOverride
    if (!localTargetSelected && savedOverride !== null && savedOverride.activeHostId !== next.activeHostId) {
      clearLocalCurrentOverride(expectedUser, expectedTenant)
      setLocalCurrentOverride(null)
    } else {
      if (localTargetSelected && (savedOverride === null || savedOverride.activeHostId !== next.activeHostId)) {
        writeLocalCurrentOverride(expectedUser, expectedTenant, { activeHostId: next.activeHostId })
      }
      setLocalCurrentOverride(localOverride)
    }
    setDirectory(next)
  }

  const applyLocalTargetSnapshot = (localTarget: DesktopLocalAgentTargetState | null,
    expectedUser: UouoUserId, expectedTenant: UouoTenantId): void => {
    if (localTarget === null || !localTarget.enabled) return
    const localOverride = { activeHostId: localTarget.activeHostId }
    setLocalCurrentOverride(localOverride)
    try {
      writeLocalCurrentOverride(expectedUser, expectedTenant, localOverride)
    } catch (error: unknown) {
      console.warn('uouowork-account: Desktop target preference could not be saved', error)
    }
  }

  useEffect(() => {
    if (userId === null || tenantId === null) {
      setLocalCurrentOverride(null)
      setDirectory(null)
      return
    }
    try {
      setLocalCurrentOverride(readLocalCurrentOverride(userId, tenantId))
    } catch { setLocalCurrentOverride(null) }
  }, [userId, tenantId])

  useEffect(() => {
    if (hostLinkRequest === null || user === null || tenantId === null || currentHostOrigin === null) return
    setDialogOpen(true)
    if (tenantId !== hostLinkRequest.tenantId) {
      setHostAuthNotice('mismatch')
      return
    }
    if (reauthAttemptId === null) {
      if (hostAuthNotice !== 'added') setHostAuthNotice('pending')
      return
    }
    const activeAttempt = account.snapshot?.attempt
    if (activeAttempt?.id === reauthAttemptId) {
      if (activeAttempt.phase === 'failed') {
        observedReauthAttempt.current = null
        setReauthAttemptId(null)
        setHostAuthNotice('failed')
        setError('auth')
        return
      }
      observedReauthAttempt.current = reauthAttemptId
      return
    }
    if (observedReauthAttempt.current !== reauthAttemptId) return
    observedReauthAttempt.current = null
    const requestKey = hostLinkRequest.token
    if (attemptedHostLink.current === requestKey) return
    attemptedHostLink.current = requestKey
    setHostAuthNotice('linking')
    setError(null)
    let disposed = false
    void completeHostLinkChallenge(user.id, tenantId, hostLinkRequest.token).then(async () => {
      if (disposed) return
      clearHostLinkAuthRequest()
      setHostLinkRequest(null)
      setHostAuthNotice('added')
      try {
        setDirectory(await listHostConnections(user.id, tenantId))
      } catch {
        setError('load')
      }
    }).catch(() => {
      if (disposed) return
      attemptedHostLink.current = null
      setReauthAttemptId(null)
      setHostAuthNotice('failed')
      setError('save')
    })
    return () => { disposed = true }
  }, [account.snapshot?.attempt, completeHostLinkChallenge, currentHostOrigin, hostAuthNotice, hostLinkRequest,
    listHostConnections, reauthAttemptId, tenantId, user])

  useEffect(() => {
    if (pendingHostEndpoint === null || directory === null
      || !directory.hosts.some(host => host.endpoint === pendingHostEndpoint)) return
    setPendingHostEndpoint(null)
    setHostAuthNotice('added')
  }, [directory, pendingHostEndpoint])

  useEffect(() => {
    if (userId === null || tenantId === null) {
      setDirectory(null)
      return
    }
    setDirectory(null)
    let disposed = false
    let generation = 0
    const refreshDirectory = async (): Promise<void> => {
      const currentGeneration = ++generation
      const [directoryResult, localTargetResult] = await Promise.allSettled([
        listHostConnections(userId, tenantId), getLocalAgentTarget(),
      ])
      if (disposed || currentGeneration !== generation) return
      const read = settleHostDirectoryRead(directoryResult, localTargetResult)
      const { localTarget } = read
      applyLocalTargetSnapshot(localTarget, userId, tenantId)
      if (read.failed || read.directory === null) {
        setError('load')
        return
      }
      applyDirectorySnapshot(read.directory, localTarget, userId, tenantId)
      setError(null)
    }
    const refreshWhenVisible = (): void => {
      if (document.visibilityState === 'visible') void refreshDirectory()
    }
    void refreshDirectory()
    const interval = window.setInterval(refreshWhenVisible, 30_000)
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      disposed = true
      generation++
      window.clearInterval(interval)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [getLocalAgentTarget, listHostConnections, userId, tenantId])

  const selectedHost = directory?.hosts.find(host => host.id === selectedHostId)
  const currentHostName = canOpenLocalHost ? t('hostDesktop') : t('hostCloud')
  const selectedHostName = selectedHost === undefined
    ? undefined : getHostDisplayName(selectedHost.name, selectedHost.kind, t('hostCloud'))
  const label = selectedHostName ?? (currentHostOrigin === null ? t('hostConnections') : currentHostName)
  const errorLabel = error === 'load' ? t('hostErrorLoad')
    : error === 'save' ? t('hostErrorSave')
      : error === 'connect' ? t('hostErrorConnect')
        : error === 'hostLocalOnly' ? t('hostErrorLocalOnly')
          : error === 'hostExists' ? t('hostErrorExists')
            : error === 'auth' ? t('hostErrorAuth') : null

  useEffect(() => {
    if (user === null || tenantId === null || directory === null || selectedHost === undefined
      || currentHostOrigin === selectedHost.endpoint || navigationTarget.current === selectedHost.id) return
    if (!canOpenLocalHost && isLoopbackOrigin(selectedHost.endpoint)) {
      setError('hostLocalOnly')
      return
    }
    navigationTarget.current = selectedHost.id
    void openHost(selectedHost.endpoint, tenantId).catch(() => {
      navigationTarget.current = null
      setError('connect')
    })
  }, [canOpenLocalHost, currentHostOrigin, directory, openHost, selectedHost, tenantId, user])

  const refresh = async (expectedUser: UouoUserId, expectedTenant: UouoTenantId): Promise<void> => {
    const [directoryResult, localTargetResult] = await Promise.allSettled([
      listHostConnections(expectedUser, expectedTenant), getLocalAgentTarget(),
    ])
    const read = settleHostDirectoryRead(directoryResult, localTargetResult)
    const { localTarget } = read
    applyLocalTargetSnapshot(localTarget, expectedUser, expectedTenant)
    if (read.failed || read.directory === null) throw new Error('Host directory could not be loaded')
    applyDirectorySnapshot(read.directory, localTarget, expectedUser, expectedTenant)
  }

  const retryDirectory = (): void => {
    if (user === null || tenantId === null) return
    setError(null)
    void refresh(user.id, tenantId).catch(() => { setError('load') })
  }

  const connect = async (host: UouoHostConnection): Promise<void> => {
    if (user === null || tenantId === null) return
    if (host.endpoint !== currentHostOrigin && !canOpenLocalHost && isLoopbackOrigin(host.endpoint)) {
      setError('hostLocalOnly')
      return
    }
    setBusyId(host.id)
    setError(null)
    try {
      const activeHostId = await selectHostConnection(user.id, tenantId, host.id)
      clearLocalCurrentOverride(user.id, tenantId)
      setLocalCurrentOverride(null)
      setDirectory(previous => previous === null ? previous : { ...previous, activeHostId })
      navigationTarget.current = host.endpoint === currentHostOrigin ? null : activeHostId
      if (host.endpoint !== currentHostOrigin || canOpenLocalHost) await openHost(host.endpoint, tenantId)
      setDialogOpen(false)
    } catch {
      navigationTarget.current = null
      setError('connect')
    } finally {
      setBusyId(null)
    }
  }

  const connectCurrentHost = async (): Promise<void> => {
    if (user === null || tenantId === null || currentHostOrigin === null) return
    setBusyId('current')
    setError(null)
    try {
      const override = { activeHostId: directory?.activeHostId ?? null }
      writeLocalCurrentOverride(user.id, tenantId, override)
      setLocalCurrentOverride(override)
      if (canOpenLocalHost) await openHost(currentHostOrigin, tenantId)
      setDialogOpen(false)
    } catch {
      setError('save')
    } finally {
      setBusyId(null)
    }
  }

  const addHost = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (user === null || tenantId === null || currentHostOrigin === null) return
    setBusyId('add')
    setError(null)
    setHostAuthNotice(null)
    try {
      const candidateOrigin = new URL(endpoint.trim()).origin
      if (directory?.hosts.some(host => host.endpoint === candidateOrigin)) {
        setError('hostExists')
        return
      }
      const challenge = await createHostLinkChallenge(user.id, tenantId, {
        endpoint: endpoint.trim(), name: name.trim(), kind,
      })
      const authUrl = buildHostAuthenticationUrl({
        endpoint: endpoint.trim(), tenantId, challengeToken: challenge.token,
      })
      await openHostAuthentication(authUrl.href)
      setPendingHostEndpoint(authUrl.origin)
      setHostAuthNotice('pending')
    } catch {
      setError('connect')
    } finally {
      setBusyId(null)
    }
  }

  const verifyHostLink = async (): Promise<void> => {
    if (tenantId === null || hostLinkRequest === null || tenantId !== hostLinkRequest.tenantId) return
    setBusyId('reauth')
    setError(null)
    setHostAuthNotice('pending')
    try {
      const attemptId = await requestHostLinkReauthentication(tenantId)
      observedReauthAttempt.current = null
      attemptedHostLink.current = null
      setReauthAttemptId(attemptId)
    } catch {
      setHostAuthNotice('failed')
      setError('auth')
    } finally {
      setBusyId(null)
    }
  }

  const cancelHostLinkVerification = async (): Promise<void> => {
    if (reauthAttemptId === null) return
    setBusyId('reauth')
    try {
      await cancelHostLinkReauthentication(reauthAttemptId)
      observedReauthAttempt.current = null
      setReauthAttemptId(null)
      setHostAuthNotice('pending')
    } catch {
      setError('auth')
    } finally {
      setBusyId(null)
    }
  }

  const unlink = async (host: UouoHostConnection): Promise<void> => {
    if (user === null || tenantId === null) return
    setBusyId(host.id)
    setError(null)
    try {
      await unlinkHostConnection(user.id, tenantId, host.id)
      await refresh(user.id, tenantId)
    } catch {
      setError('save')
    } finally {
      setBusyId(null)
    }
  }

  const rename = async (host: UouoHostConnection): Promise<void> => {
    if (user === null || tenantId === null) return
    const nextName = editedName.trim()
    if (nextName.length === 0) return
    setBusyId(host.id)
    setError(null)
    try {
      await renameHostConnection(user.id, tenantId, host.id, nextName)
      await refresh(user.id, tenantId)
      setEditingHostId(null)
      setEditedName('')
    } catch {
      setError('save')
    } finally {
      setBusyId(null)
    }
  }

  return <>
    <Tooltip label={t('hostConnections')} side="top" portal>
      <button
        type="button"
        className={css.trigger}
        disabled={user === null || tenantId === null}
        aria-label={`${t('hostConnections')}: ${label}`}
        onClick={() => {
          setError(null)
          setDialogOpen(true)
          if (user !== null && tenantId !== null) void refresh(user.id, tenantId).catch(() => { setError('load') })
        }}
      >
        <HostDevicesIcon />
      </button>
    </Tooltip>
    <Modal
      open={dialogOpen}
      onClose={closeDialog}
      title={t('hostConnections')}
      closeLabel={t('close')}
      description={t('hostConnectionsDescription')}
      className={css.dialog as string}
      contentClassName={css.dialogContent as string}
    >
      {errorLabel !== null && <p className={css.error} role="status">{errorLabel}{error === 'load' && <button type="button" className={css.retry} onClick={retryDirectory}>{t('retry')}</button>}</p>}
      {hostAuthNotice !== null && <p className={css.authNotice} role="status">
        {hostAuthNotice === 'pending' ? t('hostAuthPending')
          : hostAuthNotice === 'linking' ? t('hostAuthLinking')
            : hostAuthNotice === 'added' ? t('hostAuthAdded')
              : hostAuthNotice === 'mismatch' ? t('hostAuthMismatch') : t('hostAuthFailed')}
        {hostAuthNotice === 'failed' && <button type="button" className={css.retry} onClick={() => {
          attemptedHostLink.current = null
          observedReauthAttempt.current = null
          setReauthAttemptId(null)
          setError(null)
          setHostAuthNotice('pending')
        }}>{t('hostAuthRetry')}</button>}
      </p>}
      {hostLinkRequest !== null && hostAuthNotice !== 'mismatch' && hostAuthNotice !== 'added' && <div className={css.authActions}>
        <button type="button" className={css.submit} disabled={busyId !== null || reauthAttemptId !== null}
          onClick={() => { void verifyHostLink() }}>
          {busyId === 'reauth' ? t('hostAuthStarting') : reauthAttemptId !== null ? t('hostAuthWaiting') : t('hostVerifyAndAdd')}
        </button>
        {reauthAttemptId !== null && <button type="button" className={css.rowAction} disabled={busyId !== null}
          onClick={() => { void cancelHostLinkVerification() }}>{t('hostAuthCancel')}</button>}
      </div>}
      {directory === null
        ? error === 'load'
          ? localCurrentOverride !== null && currentHostOrigin !== null
            ? <div className={css.hostList}><div className={css.hostRow}>
              <span className={css.hostIcon}><HostDevicesIcon /></span>
              <span className={css.hostInfo}><strong>{currentHostName}</strong>
                <small>{t('hostDesktop') + ' · ' + currentHostOrigin}</small></span>
              <span className={css.rowActions}><span className={css.current}>{t('hostCurrent')}</span></span><span />
            </div></div>
            : null
          : <div className={css.hostLoading} role="status" aria-label={t('hostConnectionsLoading')} aria-busy="true">
            {[0, 1].map(index => <div key={index} className={css.hostLoadingRow} aria-hidden="true">
              <span className={css.hostLoadingIcon} />
              <span className={css.hostLoadingText}>
                <span className={css.hostLoadingName} />
                <span className={css.hostLoadingDetail} />
              </span>
            </div>)}
          </div>
        : directory.hosts.length === 0 && currentHostOrigin === null
          ? <p className={css.empty}>{t('hostConnectionsEmpty')}</p>
          : <div className={css.hostList}>
            {currentHostOrigin !== null
              && !directory.hosts.some(host => host.endpoint === currentHostOrigin) && <div className={css.hostRow}>
              <span className={css.hostIcon}><HostDevicesIcon /></span>
              <span className={css.hostInfo}>
                <strong>{currentHostName}</strong>
                <small>{(canOpenLocalHost ? t('hostDesktop') : t('hostCloud')) + ' · ' + currentHostOrigin}</small>
              </span>
              <span className={css.rowActions}>
                {selectedHostId === null
                  ? <span className={css.current}>{t('hostCurrent')}</span>
                  : <button type="button" className={css.rowAction} disabled={busyId !== null} onClick={() => { void connectCurrentHost() }}>
                    {busyId === 'current' ? t('hostConnecting') : t('hostSwitch')}
                  </button>}
              </span>
              <span />
            </div>}
            {directory.hosts.map((host) => {
              const hostName = getHostDisplayName(host.name, host.kind, t('hostCloud'))
              const active = host.id === selectedHostId
                || (selectedHostId === null && host.endpoint === currentHostOrigin)
              return <div key={host.id} className={css.hostRow}>
                <span className={css.hostIcon}><IconLinkOutlineRegular size={18} /></span>
                <span className={css.hostInfo}>
                  {editingHostId === host.id
                    ? <input className={css.renameInput} aria-label={t('hostName')} value={editedName} maxLength={100}
                      onChange={event => setEditedName(event.currentTarget.value)} />
                    : <strong>{hostName}</strong>}
                  <small>{host.kind === 'cloud' ? t('hostCloud') : t('hostDesktop')} · {host.endpoint}</small>
                </span>
                <span className={css.rowActions}>
                  {editingHostId === host.id
                    ? <button type="button" className={css.rowAction} disabled={busyId !== null || editedName.trim().length === 0}
                      aria-label={`${t('hostSave')}: ${hostName}`} onClick={() => { void rename(host) }}>
                      {busyId === host.id ? t('hostSaving') : t('hostSave')}
                    </button>
                    : active
                      ? <span className={css.current}>{t('hostCurrent')}</span>
                      : <button type="button" className={css.rowAction} disabled={busyId !== null} onClick={() => { void connect(host) }}>
                        {busyId === host.id ? t('hostConnecting') : t('hostSwitch')}
                      </button>}
                  {editingHostId === host.id
                    ? <button type="button" className={css.rowAction} disabled={busyId !== null}
                      aria-label={`${t('hostCancel')}: ${hostName}`} onClick={() => { setEditingHostId(null); setEditedName('') }}>{t('hostCancel')}</button>
                    : <button type="button" className={css.rowAction} disabled={busyId !== null}
                      aria-label={`${t('hostRename')}: ${hostName}`} onClick={() => { setEditingHostId(host.id); setEditedName(hostName) }}>{t('hostRename')}</button>}
                </span>
                <button type="button" className={css.unlink} aria-label={`${t('hostUnlink')}: ${hostName}`} disabled={busyId !== null} onClick={() => { void unlink(host) }}>{t('hostUnlink')}</button>
              </div>
            })}
          </div>}
      {hostLinkRequest === null && <form className={css.form} onSubmit={(event) => { void addHost(event) }}>
        <h3><IconPlusOutlineRegular size={16} />{t('hostAdd')}</h3>
        <label>{t('hostName')}<input value={name} maxLength={100} required data-modal-autofocus onChange={event => setName(event.currentTarget.value)} /></label>
        <label>{t('hostAddress')}<input value={endpoint} type="url" inputMode="url" placeholder={t('hostAddressPlaceholder')} required onChange={event => setEndpoint(event.currentTarget.value)} /></label>
        <label>{t('hostKind')}<span className={css.selectControl}>
          <select value={kind} onChange={event => setKind(event.currentTarget.value === 'desktop' ? 'desktop' : 'cloud')}>
            <option value="cloud">{t('hostCloud')}</option>
            <option value="desktop">{t('hostDesktop')}</option>
          </select>
          <span className={css.selectChevron} aria-hidden="true" />
        </span></label>
        <p className={css.hint}>{t('hostExecutionNote')}</p>
        <button type="submit" className={css.submit} disabled={busyId !== null || directory === null}>{busyId === 'add' ? t('hostConnecting') : t('hostVerifyAndAdd')}</button>
      </form>}
    </Modal>
  </>
}

function isLoopbackOrigin(endpoint: string): boolean {
  const host = new URL(endpoint).hostname
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
}

/** Replace the legacy generic cloud label while preserving user-defined Host names. */
function getHostDisplayName(name: string, kind: 'cloud' | 'desktop', cloudLabel: string): string {
  return kind === 'cloud' && name.trim() === 'web端' ? cloudLabel : name
}

function localCurrentOverrideKey(userId: UouoUserId, tenantId: UouoTenantId): string {
  return `dsh:uouowork:host-selection-local:v1:${userId}:${tenantId}`
}

function readLocalCurrentOverride(userId: UouoUserId, tenantId: UouoTenantId): { readonly activeHostId: string | null } | null {
  const raw = window.localStorage.getItem(localCurrentOverrideKey(userId, tenantId))
  if (raw === null) return null
  let value: unknown
  try { value = JSON.parse(raw) } catch { return null }
  if (typeof value !== 'object' || value === null || !('activeHostId' in value)
    || !(value.activeHostId === null || typeof value.activeHostId === 'string')) return null
  return { activeHostId: value.activeHostId }
}

function writeLocalCurrentOverride(userId: UouoUserId, tenantId: UouoTenantId,
  value: { readonly activeHostId: string | null }): void {
  window.localStorage.setItem(localCurrentOverrideKey(userId, tenantId), JSON.stringify(value))
}

function clearLocalCurrentOverride(userId: UouoUserId, tenantId: UouoTenantId): void {
  window.localStorage.removeItem(localCurrentOverrideKey(userId, tenantId))
}

function buildHostAuthenticationUrl(input: { readonly endpoint: string; readonly tenantId: string; readonly challengeToken: string }): URL {
  const candidateEndpoint = new URL(input.endpoint)
  const hostname = candidateEndpoint.hostname.toLowerCase()
  const loopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
  if (candidateEndpoint.username !== '' || candidateEndpoint.password !== ''
    || !(candidateEndpoint.protocol === 'https:' || (loopback && candidateEndpoint.protocol === 'http:'))
    || !/^[A-Za-z0-9_-]{43}$/u.test(input.challengeToken)) {
    throw new Error('Host authentication requires a reachable HTTPS URL or local Desktop loopback URL.')
  }
  const url = new URL('/', candidateEndpoint.origin)
  url.searchParams.set('dsh_client', '1')
  url.searchParams.set('dsh_surface', 'web')
  url.searchParams.set('tenant_id', input.tenantId)
  const handoff = new URLSearchParams({ dsh_host_link: input.challengeToken })
  url.hash = handoff.toString()
  return url
}

function readHostLinkAuthRequest(): HostLinkAuthRequest | null {
  if (typeof window === 'undefined' || window.location.hash.length <= 1) return null
  const values = new URLSearchParams(window.location.hash.slice(1))
  const tenantId = new URLSearchParams(window.location.search).get('tenant_id') ?? ''
  const token = values.get('dsh_host_link') ?? ''
  if ([...values.keys()].length !== 1 || values.getAll('dsh_host_link').length !== 1
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(tenantId)
    || !/^[A-Za-z0-9_-]{43}$/u.test(token)) return null
  return { tenantId, token }
}

function clearHostLinkAuthRequest(): void {
  if (typeof window === 'undefined' || window.location.hash.length <= 1) return
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
}

/** Render the desktop-and-phone mark used by the linked-device control. */
function HostDevicesIcon() {
  return (
    <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.5" y="3.5" width="14.4" height="10.6" rx="2.2" />
        <path d="M7.1 17.6h6.1m-3.05-3.4v3.4" />
        <rect x="15.1" y="10" width="6.5" height="9.6" rx="1.6" fill="var(--dsw-alias-bg-layer-1)" />
        <path d="M17.5 17.1h1.7" />
      </g>
    </svg>
  )
}
