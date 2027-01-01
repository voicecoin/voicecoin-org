// Chinese for text that comes out of the vendored src/core (which stays English and untouched):
// the expiry countdown and the error messages people actually see. Each entry is an English
// template with {placeholders}; tests/unit/i18n.test.ts checks every template has a ZH entry.
import type { Expiry } from '../core/names'
import type { T } from '../i18n'

/** Same output as core formatCountdown, but through t(). */
export function countdownText(e: Expiry, t: T): string {
  if (e.expired) return t('Expired')
  const days = Math.floor(e.secondsLeft / 86400)
  const hours = Math.floor((e.secondsLeft % 86400) / 3600)
  const blocks = e.blocksLeft === 1 ? t('1 block') : t('{n} blocks', { n: e.blocksLeft })
  return days > 0
    ? (days === 1 ? t('about 1 day {h} h ({blocks})', { h: hours, blocks }) : t('about {d} days {h} h ({blocks})', { d: days, h: hours, blocks }))
    : t('about {h} h ({blocks})', { h: hours, blocks })
}

// Error templates: '{x}' matches any text. Exact strings are just templates without placeholders.
export const CORE_ERRORS: string[] = [
  'Not enough funds: need {need}, have {have}.',
  'The balance does not cover the fee.',
  'Not a valid Voicecoin address.',
  'Address is for another network.',
  'Wrong passphrase, or the file is damaged.',
  'Wallet is locked.',
  'The recovery phrase is not valid.',
  'This is not a wallet backup file.',
  'Use at least {n} characters.',
  'At most {n} decimal places.',
  'Domain too long.',
  'Use name.voice or sub.name.voice (one subdomain level).',
  'You no longer hold {name}.',
  'You need to hold {name} to create its subdomain.',
  '{name} must be confirmed and not expired.',
  'The commit transaction is not in this wallet (yet).',
  'Inscription not found.',
  'The node sent a malformed fee rate.',
  'The node quoted a fee rate of {rate} per vB; it must be at least 1.',
  'The node quoted {rate} per vB, above the safety cap of {cap} per vB. Nothing was signed. Check your node.',
  'This browser has no WebCrypto (use https or localhost).',
  'A template file is 192 bytes (int8) or 384 bytes (fp16); this one is {n}.',
  'Template does not match its name.',
  'Value is over 520 bytes.',
  // Verify-a-message reasons (src/lib/offline.ts)
  'Not a {net} P2WPKH or P2PKH address.',
  'The signature is not base64.',
  'The signature is malformed.',
  'The signature was not made by this address for this message.',
]

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const MATCHERS = CORE_ERRORS.map((tpl) => {
  const keys: string[] = []
  const re = new RegExp('^' + tpl.split(/(\{\w+\})/).map((p) => {
    const m = /^\{(\w+)\}$/.exec(p)
    if (m) { keys.push(m[1]); return '(.+?)' }
    return esc(p)
  }).join('') + '$')
  return { tpl, re, keys }
})

/** Chinese for a known core error message; anything else (or English) passes through. */
export function errorText(msg: string, t: T): string {
  for (const { tpl, re, keys } of MATCHERS) {
    const m = re.exec(msg)
    if (m) return t(tpl, Object.fromEntries(keys.map((k, i) => [k, m[i + 1]])))
  }
  return t(msg)
}
