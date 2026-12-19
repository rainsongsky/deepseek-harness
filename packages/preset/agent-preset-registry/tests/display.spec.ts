/**
 * Display resolution: shipped presets resolve through dictionary keys, and
 * user-authored metadata is never translated.
 */

import { describe, expect, it } from 'vitest'
import { presetDisplayText } from '../src/display.ts'
import type { BuiltInPresetCopyKey } from '../src/types.ts'

const t = (key: BuiltInPresetCopyKey): string => `t:${key}`

describe('presetDisplayText', () => {
  it('resolves a shipped preset through its dictionary keys', () => {
    expect(presetDisplayText({ id: 'standard' }, t)).toEqual({
      name: 't:presetStandardName',
      description: 't:presetStandardDescription',
    })
  })

  it('resolves each business role preset through its localized copy keys', () => {
    for (const id of ['business-sales', 'business-production', 'business-supply-chain', 'business-operations']) {
      const key = id.split('-').map(part => `${part[0]!.toUpperCase()}${part.slice(1)}`).join('')
      expect(presetDisplayText({ id }, t)).toEqual({
        name: `t:preset${key}Name`,
        description: `t:preset${key}Description`,
      })
    }
  })

  it('keeps user-authored metadata untranslated', () => {
    expect(presetDisplayText({ id: 'mine', name: '我的模式', description: '自述' }, t))
      .toEqual({ name: '我的模式', description: '自述' })
  })

  it('falls back to the id for a preset publishing no metadata', () => {
    // A system id outside the shipped set behaves like authored metadata:
    // there is no dictionary copy to resolve.
    expect(presetDisplayText({ id: 'future' }, t)).toEqual({ name: 'future' })
    expect(presetDisplayText({ id: 'bare' }, t)).toEqual({ name: 'bare' })
  })
})
