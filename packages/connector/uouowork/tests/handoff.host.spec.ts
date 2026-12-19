import { describe, expect, it } from 'vitest'
import { toTaskHandoffResult } from '../src/handoff.ts'

describe('Uouo Work Task handoff result', () => {
  it('directs a draft Task to the existing user-controlled Agent flow', () => {
    expect(toTaskHandoffResult({ taskId: 'a4b760dd-e108-4253-aac9-f142b903a810', title: 'Review inventory',
      status: 'draft', createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z', domain: 'supply_chain' }, 'https://uouo.example')).toEqual({
      taskId: 'a4b760dd-e108-4253-aac9-f142b903a810', domain: 'supply_chain', title: 'Review inventory', status: 'draft',
      createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z',
      taskUrl: 'https://uouo.example/agent?taskId=a4b760dd-e108-4253-aac9-f142b903a810&source=harness',
      activity: null,
      nextStep: 'Open this draft in Uouo Work and start it through the existing Agent task flow.',
    })
  })

  it('keeps later status messaging tied to the server-owned status', () => {
    const result = toTaskHandoffResult({ taskId: 'a4b760dd-e108-4253-aac9-f142b903a810', title: 'Review inventory',
      status: 'waiting_approval', domain: 'workflow', createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:05:00.000Z',
      plan: { version: 3, status: 'proposed', stepCount: 4 }, runStatus: 'waiting_approval',
      approval: { status: 'pending', scope: 'plan' } }, 'https://uouo.example')
    expect(result).toMatchObject({
      domain: 'workflow', plan: { version: 3, status: 'proposed', stepCount: 4 }, runStatus: 'waiting_approval',
      approval: { status: 'pending', scope: 'plan' },
    })
    expect(result.nextStep).toContain('cannot approve it')
  })

  it('directs action approvals to the Uouo Work confirmation flow', () => {
    const result = toTaskHandoffResult({ taskId: 'a4b760dd-e108-4253-aac9-f142b903a810', title: 'Send supplier message',
      status: 'waiting_approval', createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:05:00.000Z',
      plan: { version: 3, status: 'approved', stepCount: 4 }, runStatus: 'waiting_approval',
      approval: { status: 'pending', scope: 'action' } }, 'https://uouo.example')
    expect(result.nextStep).toContain('confirm the pending action')
  })
})
