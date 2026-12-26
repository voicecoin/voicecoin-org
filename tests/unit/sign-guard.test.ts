// The sign-message panel signs with the same MESSAGE_MAGIC as voiceprint attestations
// (SIGNATURE_TAG 'Voicecoin voiceprint v2'), so a phishing page that gets a user to sign
// "Voicecoin voiceprint ..." text would hold a usable attestation. The panel refuses any
// message that, after normalisation, starts with "Voicecoin voiceprint". One case per bypass.
import { describe, expect, it } from 'vitest'
import { SIGNATURE_TAG, signatureMessage } from '../../src/core/voiceprint'
import { SIGNATURE_TAG3, signatureMessage3 } from '../../src/core/inscription3'
import { signMessageB64 } from '../../src/lib/offline'
import { isReservedMessage, signUserMessage, ReservedMessageError } from '../../src/lib/signguard'

const PRIV = new Uint8Array(32).fill(7)

describe('sign-message panel refuses voiceprint attestation text', () => {
  const refused: [string, string][] = [
    ['exact', 'Voicecoin voiceprint'],
    ['the real tag', `${SIGNATURE_TAG} alice.voice`],
    ['leading space', ' Voicecoin voiceprint v2'],
    ['leading tab', '\tVoicecoin voiceprint v2'],
    ['leading newline', '\nVoicecoin voiceprint v2'],
    ['leading CRLF', '\r\nVoicecoin voiceprint v2'],
    ['BOM U+FEFF', '\uFEFFVoicecoin voiceprint v2'],
    ['ZWSP U+200B', '\u200BVoicecoin voiceprint v2'],
    ['ZWSP inside a word', 'Voice\u200Bcoin voice\u2060print v2'],
    ['case change', 'VOICECOIN VoicePrint v2'],
    ['fullwidth', '\uFF36\uFF4F\uFF49\uFF43\uFF45\uFF43\uFF4F\uFF49\uFF4E voiceprint v2'],
    ['NBSP between words', 'Voicecoin\u00A0voiceprint v2'],
    ['several spaces between words', 'Voicecoin   voiceprint'],
    ['real v2 attestation message', signatureMessage('main', '00'.repeat(32), 'alice.voice', 1)],
    ['the v3 tag', SIGNATURE_TAG3],
    ['real v3 attestation message', signatureMessage3('main', '00'.repeat(32), 'alice.voice', 1)],
    ['v3 prefix, case and ZWSP', '\u200Bvoicecoin INSCRIPTION'],
  ]
  for (const [label, msg] of refused) {
    it(`refuses: ${label}`, () => {
      expect(isReservedMessage(msg)).toBe(true)
      expect(() => signUserMessage(msg, PRIV)).toThrow(ReservedMessageError)
      // The exported low-level signer is guarded too: no caller can bypass the check.
      expect(() => signMessageB64(msg, PRIV)).toThrow(ReservedMessageError)
    })
  }
  const allowed = ['I hold this address', 'Voicecoin', 'Voicecoin is great', 'My voiceprint is on Voicecoin', '']
  for (const msg of allowed) {
    it(`still signs: ${JSON.stringify(msg)}`, () => {
      expect(isReservedMessage(msg)).toBe(false)
      if (msg) expect(signUserMessage(msg, PRIV)).toMatch(/^[A-Za-z0-9+/]{86}[A-Za-z0-9+/=]{2}$/)
    })
  }
})
