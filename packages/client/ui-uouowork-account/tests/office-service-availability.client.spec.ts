// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { probeServiceUrl } from '../src/client/officeServiceAvailability.ts'

const sourceDir = resolve(__dirname, '../src/client')
function source(file: string): string {
  return readFileSync(resolve(sourceDir, file), 'utf8')
}

describe('Office mode service availability', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('probes the service root without OAuth query parameters', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ type: 'opaque', ok: false, status: 0 })))
    expect(await probeServiceUrl('https://dev.uouo.work:5174/messages?dsh_client=1&dsh_surface=web&tenant_id=t1')).toBe(true)
    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledWith(
      'https://dev.uouo.work:5174/',
      expect.objectContaining({ method: 'GET', mode: 'no-cors', cache: 'no-store' }),
    )
  })

  it('treats connection failures and server errors as unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    expect(await probeServiceUrl('https://dev.uouo.work:5174/')).toBe(false)

    vi.stubGlobal('fetch', vi.fn(async () => ({ type: 'basic', ok: false, status: 503 })))
    expect(await probeServiceUrl('https://dev.uouo.work:5174/')).toBe(false)

    expect(await probeServiceUrl('not a url')).toBe(false)
  })

  it('shows the shared friendly notice without any address for both Office and Agent entries', () => {
    const overlay = source('ServiceUnavailableOverlay.tsx')
    expect(overlay).toContain('Uouo.work 办公模式暂时无法访问')
    expect(overlay).toContain('服务可能正在重启，或当前网络连接中断，请稍后重新访问')
    expect(overlay).toContain("back: '返回'")
    expect(overlay).toContain("retry: '重新访问'")
    expect(overlay).not.toContain('targetUrl')
    expect(overlay).not.toContain('reason')
    expect(overlay).not.toContain('https://')

    const header = source('WorkspaceHeaderControls.tsx')
    expect(header).toContain('await probeServiceUrl(url)')
    expect(header).toContain('<ServiceUnavailableOverlay')
    expect(header).toContain('window.location.assign(url)')

    const menu = source('AccountMenu.tsx')
    expect(menu).toContain('await probeServiceUrl(url)')
    expect(menu).toContain('<ServiceUnavailableOverlay')
  })
})
