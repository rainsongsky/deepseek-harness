/** Web-localized copy for all shipped presets and declared copy for every other row. */

import { describe, expect, it } from 'vitest'
import { en, ja, presetDisplayText, zh } from '../src/client/locales.ts'

const translate = (bundle: typeof en) => (key: keyof typeof en): string => bundle[key]

describe('preset display copy', () => {
  it('names the business operations preset Office copilot in English and 办公 Copilot in Chinese', () => {
    expect(en.presetBusinessOperationsName).toBe('Office copilot')
    expect(zh.presetBusinessOperationsName).toBe('办公 Copilot')
  })

  it.each([
    ['standard', 'presetStandardName', 'presetStandardDescription'],
    ['chat', 'presetChatName', 'presetChatDescription'],
    ['ptc', 'presetPtcName', 'presetPtcDescription'],
    ['minimal', 'presetMinimalName', 'presetMinimalDescription'],
    ['cordis', 'presetCordisName', 'presetCordisDescription'],
    ['business-sales', 'presetBusinessSalesName', 'presetBusinessSalesDescription'],
    ['business-production', 'presetBusinessProductionName', 'presetBusinessProductionDescription'],
    ['business-supply-chain', 'presetBusinessSupplyChainName', 'presetBusinessSupplyChainDescription'],
    ['business-operations', 'presetBusinessOperationsName', 'presetBusinessOperationsDescription'],
  ] as const)('localizes the shipped %s preset in English, Chinese, and Japanese', (id, nameKey, descriptionKey) => {
    const preset = { id }

    expect(presetDisplayText(preset, translate(en)))
      .toEqual({ name: en[nameKey], description: en[descriptionKey] })
    expect(presetDisplayText(preset, translate(zh)))
      .toEqual({ name: zh[nameKey], description: zh[descriptionKey] })
    expect(presetDisplayText(preset, translate(ja)))
      .toEqual({ name: ja[nameKey], description: ja[descriptionKey] })
  })

  it('describes direct Uouo Work Skill capability execution for all four business copilots', () => {
    for (const key of [
      'presetBusinessSalesDescription', 'presetBusinessProductionDescription',
      'presetBusinessSupplyChainDescription', 'presetBusinessOperationsDescription',
    ] as const) {
      expect(zh[key]).toContain('直接调用')
      expect(zh[key]).toContain('仅群协作请求仍走 Uouo.Work Task')
      expect(en[key].toLowerCase()).toContain('directly')
      expect(en[key]).toContain('group collaboration requests')
    }
  })

  it('keeps declared metadata untranslated for named and unknown presets', () => {
    const fileCopy = { name: '我的标准', description: '团队自己的 preset。' }

    expect(presetDisplayText({ id: 'standard', ...fileCopy }, translate(en)))
      .toEqual(fileCopy)
    expect(presetDisplayText({ id: 'deployment-extra', ...fileCopy }, translate(en)))
      .toEqual(fileCopy)
    expect(presetDisplayText({ id: 'bare' }, translate(en)))
      .toEqual({ name: 'bare' })
  })
})
