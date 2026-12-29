// A visitor with no wallet sees the voiceprint check: readVoiceID() on a backend that only
// answers nameShow, using the voiceprint the wallet itself signed (fixtures/wallet-signatures.json).
import { describe, expect, it } from 'vitest'
import fixture from './fixtures/wallet-signatures.json'
import type { Backend, NameRecord } from '../../src/core/backend'
import { hexToBytes } from '../../src/core/bytes'
import { NETWORKS } from '../../src/core/networks'
import { serializeVoiceID } from '../../src/core/voiceprint'
import { readVoiceID } from '../../src/lib/voiceid'

const v = fixture.voiceprint
const net = NETWORKS[v.chain as keyof typeof NETWORKS]
const rec = (name: string, value: Uint8Array, script: string): NameRecord =>
  ({ name, value, txid: '00'.repeat(32), vout: 0, height: 10, script: hexToBytes(script), expired: false })

function backend(names: Record<string, NameRecord>): Backend {
  // Only nameShow: anything else the lookup touched would throw.
  return new Proxy({ network: net, nameShow: async (n: string) => names[n] ?? null } as object, {
    get(t, p) { if (p in t) return (t as Record<string | symbol, unknown>)[p]; if (p === 'then') return undefined; throw new Error(`read-only lookup used backend.${String(p)}`) },
  }) as Backend
}

const domainValue = serializeVoiceID({ vi: v.name.slice(3), addr: {}, other: {} })

describe('VoiceID lookup without a wallet', () => {
  it('attributes the wallet-signed voiceprint to the current holder', async () => {
    const b = backend({
      [`dns:${v.domain}`]: rec(`dns:${v.domain}`, domainValue, fixture.owner_script),
      [v.name]: rec(v.name, hexToBytes(v.value), fixture.owner_script),
    })
    const view = await readVoiceID(b, net, v.domain)
    expect(view.error).toBeUndefined()
    expect(view.vi).toBe(v.name.slice(3))
    expect(view.voiceprint?.attribution).toBe(v.expect)
  })

  it('does not credit a new holder after the name moved', async () => {
    const other = '0014' + '22'.repeat(20)
    const b = backend({
      [`dns:${v.domain}`]: rec(`dns:${v.domain}`, domainValue, other),
      [v.name]: rec(v.name, hexToBytes(v.value), fixture.owner_script),
    })
    const view = await readVoiceID(b, net, v.domain)
    expect(view.voiceprint?.attribution).not.toBe(v.expect)
  })

  it('says when the linked voiceprint is not on chain yet', async () => {
    const b = backend({ [`dns:${v.domain}`]: rec(`dns:${v.domain}`, domainValue, fixture.owner_script) })
    const view = await readVoiceID(b, net, v.domain)
    expect(view.error).toMatch(/not on chain yet/)
  })
})
