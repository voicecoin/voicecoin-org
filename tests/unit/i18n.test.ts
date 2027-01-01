// The Chinese version stays complete: every t('…') string in src and every UI constant shown
// through t() has a Chinese entry, placeholders survive, and the brand stays "Voicecoin".
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ZH } from '../../src/zh'
import { translate } from '../../src/i18n'
import { ATTRIBUTION_TEXT } from '../../src/core/voiceprint'
import { NEEDS_NODE } from '../../src/lib/offline'
import { CORE_ERRORS, countdownText, errorText } from '../../src/lib/i18n-core'

const SRC = join(import.meta.dirname, '../../src')

function tStrings(dir: string, out = new Set<string>()): Set<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== 'core') tStrings(p, out); continue }
    if (!/\.tsx?$/.test(e.name)) continue
    for (const m of readFileSync(p, 'utf8').matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) out.add(m[2].replace(/\\(.)/g, '$1'))
  }
  return out
}

// Constants shown through t(variable); kept in sync by hand with the components.
function constants(): string[] {
  const vp = readFileSync(join(SRC, 'components/VoiceprintPanel.tsx'), 'utf8')
  const acks = /export const ACKS = \[([\s\S]*?)\]/.exec(vp)![1]
  const nn = readFileSync(join(SRC, 'components/NeedsNode.tsx'), 'utf8')
  const noNodeText = /NO_NODE_TEXT =([\s\S]*?)\n\n/.exec(nn)![1]
  return [
    ...[...acks.matchAll(/'((?:\\.|[^'])*)'/g)].map((m) => m[1]),
    /NO_NODE_TITLE = '([^']*)'/.exec(nn)![1],
    [...noNodeText.matchAll(/'((?:\\.|[^'])*)'/g)].map((m) => m[1]).join(''),
    NEEDS_NODE,
    ...Object.values(ATTRIBUTION_TEXT),
    ...CORE_ERRORS,
  ]
}

describe('Chinese version', () => {
  const used = [...tStrings(SRC), ...constants()]

  it('finds the strings it checks', () => {
    expect(used.length).toBeGreaterThan(200)
  })

  it('has a Chinese entry for every string the site shows', () => {
    expect(used.filter((s) => !(s in ZH))).toEqual([])
  })

  it('keeps every {placeholder}', () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
    expect(Object.entries(ZH).filter(([en, zh]) => ph(en).join() !== ph(zh).join()).map(([en]) => en)).toEqual([])
  })

  it('writes Voicecoin, never VoiceCoin', () => {
    expect(Object.values(ZH).filter((s) => /VoiceCoin|VOICECOIN/.test(s))).toEqual([])
  })

  it('falls back to English and fills placeholders', () => {
    expect(translate('zh', 'Search')).toBe('搜索')
    expect(translate('zh', 'no such line {x}', { x: 1 })).toBe('no such line 1')
    expect(translate('en', 'Register {name}', { name: 'a.voice' })).toBe('Register a.voice')
    expect(translate('zh', 'Register {name}', { name: 'a.voice' })).toBe('注册 a.voice')
  })

  it('translates core errors and the countdown without touching src/core', () => {
    const zh = (en: string, v?: Record<string, string | number>) => translate('zh', en, v)
    expect(errorText('Not enough funds: need 1.5 VC, have 0.2 VC.', zh)).toBe('余额不足：需要 1.5 VC，现有 0.2 VC。')
    expect(errorText('Wallet is locked.', zh)).toBe('钱包已锁定。')
    expect(errorText('some new gateway error', zh)).toBe('some new gateway error')
    expect(errorText('Wallet is locked.', (en) => en)).toBe('Wallet is locked.')
    const e = { expired: false, secondsLeft: 2 * 86400 + 3 * 3600, blocksLeft: 120, expiresAtHeight: 900, warn: false }
    expect(countdownText(e as never, zh)).toBe('约 2 天 3 小时（120 个区块）')
    expect(countdownText(e as never, (en, v) => translate('en', en, v))).toBe('about 2 days 3 h (120 blocks)')
  })
})
