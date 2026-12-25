import { describe, expect, it, vi } from 'vitest'
import type { ServerResponse } from 'node:http'
import {
  DIRECT_EXECUTABLE_CAPABILITY_IDS, DIRECT_HARNESS_CONFIRMATION_CAPABILITY_IDS,
  DIRECT_HUMAN_APPROVAL_CAPABILITY_IDS, DIRECT_WRITE_CAPABILITY_IDS, capabilityCatalogSchema,
  normalizeCapabilityId, officeSessionHandoffEnvelopeSchema, parseCapabilityResult, writeCallback,
  writeDesktopAuthorizationCallback,
} from '../src/protocol.ts'

const capabilityCatalog = (skill: Record<string, unknown>) => ({
  success: true,
  data: { tenantId: 'tenant-1', capabilities: [], skills: [skill] },
})

const baseSkill = {
  id: 'business-products', kind: 'skill', version: '1', name: 'Products', description: 'Products',
  instructions: 'Read products.', instructionsAvailable: true, capabilityIds: [],
}

describe('Uouo Work capability catalog protocol', () => {
  it('accepts older catalog payloads without business-domain metadata', () => {
    const parsed = capabilityCatalogSchema.parse(capabilityCatalog(baseSkill))
    expect(parsed.data.skills[0]?.businessDomains).toBeUndefined()
  })

  it('accepts server-owned domain metadata and unknown future values', () => {
    const parsed = capabilityCatalogSchema.parse(capabilityCatalog({
      ...baseSkill, businessDomains: ['product', 'future-domain'],
    }))
    expect(parsed.data.skills[0]?.businessDomains).toEqual(['product', 'future-domain'])
  })

  it('validates direct write capability results and rejects non-direct capabilities', () => {
    expect(parseCapabilityResult('platform.schedule.create', {
      scheduleId: 'schedule-1', title: '拜访 Ready Mat',
    })).toEqual({ capabilityId: 'platform.schedule.create', kind: 'capability-result',
      data: { scheduleId: 'schedule-1', title: '拜访 Ready Mat' } })
    expect(() => parseCapabilityResult('group.request.create', { roomId: '!room:uouo.work' })).toThrowError(
      expect.objectContaining({ code: 'UOUO_CAPABILITY_NOT_IMPLEMENTED' }))
  })

  it('accepts canonical uouowork.* capability IDs alongside legacy aliases', () => {
    expect(DIRECT_WRITE_CAPABILITY_IDS.has('uouowork.schedule.create')).toBe(true)
    expect(DIRECT_WRITE_CAPABILITY_IDS.has('platform.schedule.create')).toBe(true)
    expect(DIRECT_EXECUTABLE_CAPABILITY_IDS.has('uouowork.product.search')).toBe(true)
    expect(normalizeCapabilityId('uouowork.product.search')).toBe('business.products.search')
    expect(normalizeCapabilityId('uouowork.product.match')).toBe('product.search')
    expect(parseCapabilityResult('uouowork.schedule.create', {
      scheduleId: 'schedule-1', title: '拜访 Ready Mat',
    })).toEqual({ capabilityId: 'uouowork.schedule.create', kind: 'capability-result',
      data: { scheduleId: 'schedule-1', title: '拜访 Ready Mat' } })
    expect(parseCapabilityResult('uouowork.product.search', { total: 0, records: [], limit: 50, offset: 0 }))
      .toEqual({ capabilityId: 'uouowork.product.search', kind: 'internal-product-search',
        total: 0, records: [], limit: 50, offset: 0 })
    expect(() => parseCapabilityResult('uouowork.group.request_create', { roomId: '!room:uouo.work' })).toThrowError(
      expect.objectContaining({ code: 'UOUO_CAPABILITY_NOT_IMPLEMENTED' }))
  })

  it('enables the completed standard capability model in Harness direct sessions', () => {
    const detailIds = [
      'uouowork.schedule.detail', 'uouowork.member.detail', 'uouowork.department.detail',
      'uouowork.partner.detail', 'uouowork.product.detail', 'uouowork.workflow.detail',
      'uouowork.automation.detail',
    ]
    const writeIds = [
      'uouowork.schedule.archive', 'uouowork.automation.create',
      'uouowork.automation.update', 'uouowork.automation.delete',
    ]
    for (const id of [...detailIds, ...writeIds]) {
      expect(DIRECT_EXECUTABLE_CAPABILITY_IDS.has(id), id).toBe(true)
      expect(parseCapabilityResult(id, { ok: true })).toEqual({
        capabilityId: id, kind: 'capability-result', data: { ok: true },
      })
    }
    for (const id of writeIds) expect(DIRECT_WRITE_CAPABILITY_IDS.has(id), id).toBe(true)
    expect(normalizeCapabilityId('uouowork.schedule.archive')).toBe('business.schedules.archive')
    expect(normalizeCapabilityId('uouowork.automation.create')).toBe('business.automations.create')
  })
})

describe('Desktop Office session handoff protocol', () => {
  it('accepts only opaque single-use handoff credentials with an expiry', () => {
    const valid = {
      success: true,
      data: { ticket: 'T'.repeat(43), verifier: 'V'.repeat(43), expiresAt: '2026-12-23T06:30:00.000Z' },
    }
    expect(officeSessionHandoffEnvelopeSchema.parse(valid)).toEqual(valid)
    expect(officeSessionHandoffEnvelopeSchema.safeParse({
      ...valid, data: { ...valid.data, ticket: 'not-a-ticket' },
    }).success).toBe(false)
  })
})

describe('OAuth callback failure page', () => {
  const responseStub = () => ({ writeHead: vi.fn(), end: vi.fn() }) as unknown as ServerResponse

  it('renders a readable failure page with return and sign-in actions', () => {
    const response = responseStub()
    writeCallback(response, 400, 'Uouo Work login could not be completed. Return to the Harness and try again.', {
      returnUrl: 'https://dev.uouo.work:3080/?dsh_client=1&dsh_surface=web',
      retryUrl: 'https://dev.uouo.work:3080/uouo/oauth/start?dsh_client=1&dsh_surface=web',
    })
    expect(response.writeHead).toHaveBeenCalledWith(400, expect.objectContaining({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': expect.stringContaining("style-src 'nonce-"),
      'referrer-policy': 'no-referrer',
    }))
    const html = String((response.end as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])
    expect(html).toContain('登录未完成')
    expect(html).toContain('请稍等片刻后返回重试')
    expect(html).toContain('href="https://dev.uouo.work:3080/?dsh_client=1&amp;dsh_surface=web"')
    expect(html).toContain('返回并重试')
    expect(html).toContain('href="https://dev.uouo.work:3080/uouo/oauth/start?dsh_client=1&amp;dsh_surface=web"')
    expect(html).toContain('重新登录')
    expect(html).toContain('Uouo Work login could not be completed.')
    expect(html).toContain('role="dialog"')
  })

  it('maps expired and unverified callbacks to specific copy and escapes details', () => {
    const expired = responseStub()
    writeCallback(expired, 400, 'No Uouo Work login is waiting.', { returnUrl: 'https://dev.uouo.work:3080/' })
    const expiredHtml = String((expired.end as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])
    expect(expiredHtml).toContain('登录请求已失效')
    expect(expiredHtml).toContain('返回并重试')
    expect(expiredHtml).not.toContain('class="secondary"')

    const unverified = responseStub()
    writeCallback(unverified, 400, 'The login callback could not be verified. <script>alert(1)</script>', {
      returnUrl: 'https://dev.uouo.work:3080/',
    })
    const unverifiedHtml = String((unverified.end as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])
    expect(unverifiedHtml).toContain('登录回调无效')
    expect(unverifiedHtml).not.toContain('<script>alert(1)</script>')
    expect(unverifiedHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })
})

describe('Desktop OAuth callback response', () => {
  it('asks the user to open Desktop and keeps an explicit deep-link action', () => {
    const response = {
      writeHead: vi.fn(),
      end: vi.fn(),
    } as unknown as ServerResponse

    writeDesktopAuthorizationCallback(response)

    expect(response.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({
      'cache-control': 'no-store',
      'content-security-policy': expect.stringContaining("default-src 'none'"),
      'referrer-policy': 'no-referrer',
    }))
    expect(response.end).toHaveBeenCalledWith(expect.stringContaining('href="dsh://open"'))
    expect(response.end).toHaveBeenCalledWith(expect.stringContaining('打开 Desktop 客户端'))
    expect(response.end).toHaveBeenCalledWith(expect.stringContaining('role="dialog"'))
    expect(response.end).toHaveBeenCalledWith(expect.stringContaining('登录成功，要打开 Desktop 客户端吗？'))
  })
})

describe('Direct ERP capabilities in the Harness Session', () => {
  it('exposes ERP read, draft and approved-submit capabilities with canonical aliases', () => {
    const readIds = [
      'inventory.stock.search', 'master.customer.search', 'reporting.sales.summary.read',
      'crm.activity.list', 'sales.order.search', 'procurement.order.read',
    ]
    const writeIds = [...DIRECT_HARNESS_CONFIRMATION_CAPABILITY_IDS].filter(id => !id.startsWith('uouowork.'))
    expect(writeIds.length).toBe(19)
    for (const id of [...readIds, ...writeIds]) {
      expect(DIRECT_EXECUTABLE_CAPABILITY_IDS.has(id), id).toBe(true)
      expect(DIRECT_EXECUTABLE_CAPABILITY_IDS.has(normalizeCapabilityId(id)), id).toBe(true)
    }
    expect(DIRECT_EXECUTABLE_CAPABILITY_IDS.has('uouowork.crm.activity_create')).toBe(true)
    expect(DIRECT_EXECUTABLE_CAPABILITY_IDS.has('uouowork.inventory.stock_search')).toBe(true)
    for (const id of writeIds) {
      expect(DIRECT_WRITE_CAPABILITY_IDS.has(id), id).toBe(true)
    }
    const approvalIds = [
      'inventory.delivery.submit.approved', 'sales.order.submit.approved',
      'finance.invoice.submit.approved', 'procurement.submit.approved',
    ]
    expect(approvalIds.every(id => DIRECT_HUMAN_APPROVAL_CAPABILITY_IDS.has(id))).toBe(true)
  })
})
