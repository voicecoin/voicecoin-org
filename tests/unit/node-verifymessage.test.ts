// Web-signed messages must verify in voicecoind (verifymessage only accepts P2PKH).
// Runs against a real regtest node when VC_VERIFY_CLI is set, e.g.
//   VC_VERIFY_CLI="voicecoin-cli -regtest -rpcport=19697 -rpcuser=u -rpcpassword=p" npx vitest run tests/unit/node-verifymessage.test.ts
// Without it the test is skipped (CI has no node binary).
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { NETWORKS } from '../../src/core/networks'
import { Account } from '../../src/core/keys'
import { messageSigningAddress, signMessageB64, verifyMessage } from '../../src/lib/offline'

const CLI = process.env.VC_VERIFY_CLI
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe.skipIf(!CLI)('voicecoind verifymessage accepts web-wallet signatures', () => {
  const [bin, ...args] = (CLI ?? '').split(' ')
  const cli = (...a: string[]) => execFileSync(bin, [...args, ...a], { encoding: 'utf8' }).trim()
  const acct = Account.fromMnemonic(PHRASE, NETWORKS.regtest)
  const key = acct.key(0, 0)
  const msg = 'I hold this address (voicecoin.org web wallet)'
  const sig = signMessageB64(msg, acct.privateKey(key.chain, key.index))
  const signer = messageSigningAddress(key)

  it('P2PKH signer: node says true, web verify agrees', () => {
    const out = cli('verifymessage', signer, sig, msg)
    console.log(`verifymessage ${signer} ${sig} "${msg}" -> ${out}`)
    expect(out).toBe('true')
    expect(verifyMessage(signer, msg, sig, NETWORKS.regtest)).toEqual({ ok: true })
  })
  it('changed message: node says false', () => {
    expect(cli('verifymessage', signer, sig, msg + '!')).toBe('false')
  })
  it('bech32 address of the same key is refused by the node (why we sign for P2PKH)', () => {
    expect(() => cli('verifymessage', key.address, sig, msg)).toThrow()
  })
})
