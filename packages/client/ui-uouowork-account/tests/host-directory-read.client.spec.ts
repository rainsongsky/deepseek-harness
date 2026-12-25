import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { UouoHostConnectionId, UouoHostDirectory } from '@deepseek-ai/dsh-uouowork-account/types'
import { isLocalDesktopTargetSelected, settleHostDirectoryRead } from '../src/client/host-directory-read.ts'

it('keeps the local Desktop choice when loading linked Hosts fails', () => {
  const localTarget = { enabled: true, activeHostId: brandString<UouoHostConnectionId>('cloud-1') }
  const result = settleHostDirectoryRead(
    { status: 'rejected', reason: new Error('Host directory unavailable') },
    { status: 'fulfilled', value: localTarget },
  )

  expect(result).toEqual({ directory: null, localTarget, failed: true })
})

it('returns the shared directory and local choice independently when both reads succeed', () => {
  const directory: UouoHostDirectory = { hosts: [], activeHostId: null }
  const localTarget = { enabled: false, activeHostId: null }
  expect(settleHostDirectoryRead(
    { status: 'fulfilled', value: directory },
    { status: 'fulfilled', value: localTarget },
  )).toEqual({ directory, localTarget, failed: false })
})

it('keeps an explicit local target selected when the shared active Host changes', () => {
  expect(isLocalDesktopTargetSelected({ enabled: true, activeHostId: brandString<UouoHostConnectionId>('cloud-1') })).toBe(true)
  expect(isLocalDesktopTargetSelected({ enabled: false, activeHostId: null })).toBe(false)
})
