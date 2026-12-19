/** Built Desktop Host acceptance; run after the repository build, without provider credentials. */

import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DesktopHostProcess } from '../src/host-process.ts'
import { connectDesktopWelcome, type DesktopWelcomeBackend } from '../src/welcome-backend.ts'
import { builtHost, prepareDesktopHome } from './harness.ts'

afterEach(() => { vi.unstubAllEnvs() })

async function mockPlatform() {
  let origin = ''
  let authorization: { authorizeUrl: string; redirectUri: string } | undefined
  let failExchange = false
  const server = createServer((req, res) => {
    if (req.url === '/api/v1/harness/tenants' && req.method === 'GET') {
      if (req.headers.authorization !== 'Bearer dsh_mock_composition_test') { res.writeHead(401).end(); return }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        success: true,
        data: { tenants: [{ tenantId: '123e4567-e89b-42d3-a456-426614174000', name: 'Test tenant', status: 'active' }] },
      }))
      return
    }
    if (req.url === '/api/v1/auth/harness/logout' && req.method === 'POST') {
      if (req.headers.authorization !== 'Bearer dsh_mock_composition_test') { res.writeHead(401).end(); return }
      res.writeHead(503).end()
      return
    }
    if (req.url !== '/api/v1/auth/harness/exchange' || req.method !== 'POST') {
      res.writeHead(404).end()
      return
    }
    req.setEncoding('utf8')
    let body = ''
    req.on('data', (chunk: string) => { body += chunk })
    req.on('end', () => {
      const input = JSON.parse(body) as Record<string, string>
      if (failExchange) { res.writeHead(503).end(); return }
      if (authorization === undefined) { res.writeHead(400).end(); return }
      const authorizeUrl = new URL(authorization.authorizeUrl)
      const challenge = createHash('sha256').update(input.code_verifier ?? '').digest('base64url')
      if (challenge !== authorizeUrl.searchParams.get('code_challenge')
        || input.redirect_uri !== authorization.redirectUri || input.code !== 'test') {
        res.writeHead(400).end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        success: true,
        data: {
          accessToken: 'dsh_mock_composition_test', expiresAt: new Date(Date.now() + 60_000).toISOString(),
          tenantId: '123e4567-e89b-42d3-a456-426614174000',
          user: { id: 'test-user', email: 'test@example.com', name: 'Test User' },
        },
      }))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('missing mock listener')
  origin = `http://127.0.0.1:${String(address.port)}`
  return {
    origin,
    failExchange: (value: boolean) => { failExchange = value },
    authorize: (request: { authorizeUrl: string; redirectUri: string }) => { authorization = request },
    callback: () => {
      if (authorization === undefined) throw new Error('missing Uouo Work authorization request')
      const authorizeUrl = new URL(authorization.authorizeUrl)
      const callback = new URL(authorization.redirectUri)
      callback.searchParams.set('code', 'test')
      callback.searchParams.set('state', authorizeUrl.searchParams.get('state') ?? '')
      return callback.href
    },
    close: () => new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }),
  }
}

describe.skipIf(!existsSync(builtHost))('built Desktop welcome flow', () => {
  it('persists API keys while requiring account authorization again after Host restarts', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-desktop-welcome-'))
    let host: DesktopHostProcess | undefined
    const platform = await mockPlatform()
    try {
      const { home, project, paths } = await prepareDesktopHome(root)
      const nodeBin = join(root, 'runtime/primary-runtime/dependencies/node/bin')
      mkdirSync(nodeBin, { recursive: true })
      cpSync(process.execPath, join(nodeBin, process.platform === 'win32' ? 'node.exe' : 'node'))
      writeFileSync(join(paths.profile, 'cordis.patch.yml'), `- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n- id: uouowork-account\n  config:\n    uouoOrigin: ${platform.origin}\n    allowLoopbackHttp: true\n`)
      let backend: DesktopWelcomeBackend
      let hostOrigin = ''
      const restart = async (): Promise<void> => {
        await host?.stop()
        host = new DesktopHostProcess(process.execPath, project, paths.profile, undefined,
          process.env, undefined, join(root, 'runtime', 'primary-runtime'))
        const { url, authenticationCookie } = await host.start()
        hostOrigin = new URL(url).origin
        backend = connectDesktopWelcome(url, authenticationCookie)
      }
      const status = async () => backend.read()
      const fingerprint = (): string => createHash('sha256')
        .update(readFileSync(join(home, '.credentials.yaml'))).digest('hex')
      await restart()
      expect(await status()).toMatchObject({ hasApiKey: false, localePreference: null })
      const before = fingerprint()
      await host!.stop()
      writeFileSync(join(paths.profile, 'cordis.patch.yml'),
        readFileSync(join(paths.profile, 'cordis.patch.yml'), 'utf8') + '- id: locale\n  config:\n    preference: zh\n')
      await restart()
      expect(await status()).toMatchObject({ hasApiKey: false, localePreference: 'zh' })
      expect(fingerprint()).toBe(before)
      expect(await backend!.save('sk-local-onboarding-test')).toEqual({ ok: true })
      expect(await status()).toMatchObject({ hasApiKey: true, localePreference: 'zh' })
      await restart()
      expect(await status()).toMatchObject({ hasApiKey: true })
      const failedLogin = await backend!.account.startLogin()
      platform.authorize(failedLogin)
      await expect.poll(async () => (await backend!.account.getSnapshot()).attempt?.phase).toBe('waiting')
      expect(new URL(platform.callback()).origin).toBe(hostOrigin)
      platform.failExchange(true)
      const failed = await fetch(platform.callback(), { redirect: 'manual' })
      expect(failed.status).toBe(200)
      await expect.poll(async () => (await backend!.account.getSnapshot()).attempt?.phase).toBe('failed')
      expect(await backend!.account.getSnapshot()).toMatchObject({ status: 'signed-out' })
      expect(await status()).toMatchObject({ hasApiKey: true, loggedIn: false })
      platform.failExchange(false)
      const successfulLogin = await backend!.account.startLogin()
      platform.authorize(successfulLogin)
      await expect.poll(async () => (await backend!.account.getSnapshot()).attempt?.phase).toBe('waiting')
      const response = await fetch(platform.callback(), { redirect: 'manual' })
      expect(response.status).toBe(200)
      expect(response.headers.get('location')).toBeNull()
      await expect.poll(async () => (await backend!.account.getSnapshot()).status).toBe('signed-in')
      expect(await status()).toMatchObject({ hasApiKey: true, loggedIn: true })
      await restart()
      expect(await status()).toMatchObject({ hasApiKey: true, loggedIn: false })
      const reauthorizationLogin = await backend!.account.startLogin()
      platform.authorize(reauthorizationLogin)
      await expect.poll(async () => (await backend!.account.getSnapshot()).attempt?.phase).toBe('waiting')
      const reauthorized = await fetch(platform.callback(), { redirect: 'manual' })
      expect(reauthorized.status).toBe(200)
      await expect.poll(async () => (await backend!.account.getSnapshot()).status).toBe('signed-in')
      expect(await status()).toMatchObject({ hasApiKey: true, loggedIn: true })
      // A failed remote logout must not block local sign-out through the real Host composition.
      const logout = await backend!.account.logout()
      expect(logout.revocation).toBe('unconfirmed')
      expect(await status()).toMatchObject({ hasApiKey: true, loggedIn: false })
      const canceledLogin = await backend!.account.startLogin()
      platform.authorize(canceledLogin)
      await expect.poll(async () => (await backend!.account.getSnapshot()).attempt?.phase).toBe('waiting')
      const waiting = await backend!.account.getSnapshot()
      const late = platform.callback()
      await backend!.account.cancelLogin(waiting.attempt!.id)
      expect((await fetch(late, { redirect: 'manual' })).status).toBe(400)
      expect(await status()).toMatchObject({ loggedIn: false })
      // A handle left open after acknowledged teardown must not fail the update handoff.
      vi.stubEnv('NODE_OPTIONS', `--import=data:text/javascript,${encodeURIComponent(
        "process.on('message', message => { if (message?.type === 'shutdown') setInterval(() => {}, 1000) })")}`)
      await restart()
      await host!.stop(true)
    } finally {
      await host?.stop()
      await platform.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
