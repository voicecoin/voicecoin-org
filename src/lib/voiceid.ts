// VoiceID lookup without an open wallet: a visitor on a name page sees the same voiceprint
// check the holder sees. It runs the wallet core's own voiceID()/inscription() (src/core is
// vendored, so it is not edited here); both read only `backend` and `net`, which is all a
// read-only lookup has. tests/unit/voiceid.test.ts fails if the core starts needing more.
import type { Backend } from '../core/backend'
import type { Network } from '../core/networks'
import { Wallet, type VoiceIDView } from '../core/wallet'

interface ReadOnly { backend: Backend; net: Network; inscription: Wallet['inscription'] }

export function readVoiceID(backend: Backend, net: Network, domain: string): Promise<VoiceIDView> {
  const self: ReadOnly = { backend, net, inscription: Wallet.prototype.inscription }
  return Wallet.prototype.voiceID.call(self as unknown as Wallet, domain)
}
