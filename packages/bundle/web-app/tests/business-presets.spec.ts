import { readFileSync } from 'node:fs'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { describe, expect, it } from 'vitest'

interface PluginRow {
  readonly id: string
  readonly config?: { readonly prefix?: string }
}

interface PresetRow {
  readonly id: string
  readonly config: { readonly id: string; readonly plugins: readonly PluginRow[] }
}

describe('business Agent preset composition', () => {
  it('keeps the four role presets aligned with Standard tools and gives each a role persona', () => {
    const yaml = readFileSync(new URL('../presets/standard.patch.yml', import.meta.url), 'utf8')
    const parsed = parseEntryYaml(yaml) as readonly { readonly insert: readonly PresetRow[] }[]
    const declarations = parsed.flatMap(row => row.insert)
    const standard = declarations.find(row => row.config.id === 'standard')
    if (standard === undefined) throw new Error('Expected the Standard Agent preset')

    const roles = new Map([
      ['business-sales', 'sales operations copilot'],
      ['business-production', 'production operations copilot'],
      ['business-supply-chain', 'supply-chain copilot'],
      ['business-operations', 'business operations copilot'],
    ])
    for (const [id, persona] of roles) {
      const preset = declarations.find(row => row.config.id === id)
      if (preset === undefined) throw new Error(`Expected the ${id} Agent preset`)
      expect(preset.config.plugins.map(plugin => plugin.id)).toEqual(standard.config.plugins.map(plugin => plugin.id))
      expect(preset.config.plugins[0]?.config?.prefix).toContain(persona)
      expect(preset.config.plugins.some(plugin => plugin.id === 'tool-skill')).toBe(true)
    }
  })
})
