// The site signs and verifies with src/core. These signatures were made by the
// voicecoin-wallet code (scripts/make-wallet-fixture.ts), so a pass means a voiceprint
// or signed message made in the wallet verifies on voicecoin.org, and the other way round.
// The strings are protocol constants: the node has the same ones
// (voicecoin master src/common/signmessage.cpp MESSAGE_MAGIC, src/voice/inscription.h SIGNATURE_TAG).
import { describe, expect, it } from 'vitest'
import fixture from './fixtures/wallet-signatures.json'
import { bytesToHex, hexToBytes } from '../../src/core/bytes'
import { recoverSigner } from '../../src/core/message'
import { MESSAGE_MAGIC } from '../../src/core/networks'
import { SIGNATURE_TAG, attribute } from '../../src/core/voiceprint'

describe('site core matches the wallet and the node', () => {
  it('uses the same protocol strings as the wallet', () => {
    expect(MESSAGE_MAGIC).toBe(fixture.message_magic)
    expect(SIGNATURE_TAG).toBe(fixture.signature_tag)
  })

  it('verifies a message signed in the wallet', () => {
    const signer = recoverSigner(fixture.signed_message.message, hexToBytes(fixture.signed_message.signature))
    expect(signer && bytesToHex(signer)).toBe(fixture.signer_hash160)
  })

  it('attributes a voiceprint signed in the wallet to its domain owner', () => {
    const v = fixture.voiceprint
    const r = attribute(v.chain, v.domain, v.name, hexToBytes(v.value), hexToBytes(fixture.owner_script))
    expect(r.attribution).toBe(v.expect)
  })
})
