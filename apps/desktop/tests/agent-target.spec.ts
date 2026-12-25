import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { UouoHostConnection, UouoHostConnectionId, UouoHostDirectory } from '@deepseek-ai/dsh-uouowork-account/types'
import { resolveCloudAgentHost, resolveDesktopAgentTarget } from '../src/agent-target.ts'

const cloudId = brandString<UouoHostConnectionId>('cloud-host')
const desktopId = brandString<UouoHostConnectionId>('desktop-host')
const hosts: readonly UouoHostConnection[] = [
  { id: cloudId, name: 'Cloud', endpoint: 'https://cloud.example.test', kind: 'cloud', updatedAt: '2026-12-20T00:00:00.000Z' },
  { id: desktopId, name: 'Office Desktop', endpoint: 'https://desktop.example.test', kind: 'desktop', updatedAt: '2026-12-20T00:00:00.000Z' },
]

function directory(activeHostId: UouoHostConnectionId | null): UouoHostDirectory {
  return { hosts, activeHostId }
}

describe('Desktop Agent target resolution', () => {
  it('keeps the explicit local selection when the shared Host selection is unchanged', () => {
    expect(resolveDesktopAgentTarget(directory(cloudId), { enabled: true })).toEqual({ kind: 'local' })
  })

  it('keeps the explicit local selection when the shared Host selection changes', () => {
    expect(resolveDesktopAgentTarget(directory(desktopId), { enabled: true }))
      .toEqual({ kind: 'local' })
  })

  it('uses this Desktop when the tenant has no linked Host selection', () => {
    expect(resolveDesktopAgentTarget(directory(null), { enabled: false })).toEqual({ kind: 'local' })
  })

  it('rejects an active Host that is absent from the validated directory', () => {
    expect(() => resolveDesktopAgentTarget({ hosts: [], activeHostId: cloudId }, { enabled: false }))
      .toThrow('selected Host is not in the tenant directory')
  })

  it('selects the active cloud Host when it is cloud-kind', () => {
    expect(resolveCloudAgentHost(directory(cloudId))).toEqual(hosts[0])
  })

  it('falls back to the tenant cloud Host when another Host is active', () => {
    expect(resolveCloudAgentHost(directory(desktopId))).toEqual(hosts[0])
  })

  it('reports a missing cloud Host when the tenant has none', () => {
    expect(resolveCloudAgentHost({ hosts: [hosts[1]!], activeHostId: null })).toBeUndefined()
  })
})
