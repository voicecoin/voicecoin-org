// The web wallet without a node: network params ship with the site, so keys, addresses,
// message signing and voiceprint checks are local. Only chain calls need a node.
import { describe, it, expect } from 'vitest'
import fixture from './fixtures/wallet-signatures.json'
import { NETWORKS } from '../../src/core/networks'
import { Account } from '../../src/core/keys'
import { Wallet } from '../../src/core/wallet'
import { addressToScript, encodeP2PKH, encodeP2WPKH } from '../../src/core/address'
import { classify } from '../../src/core/script'
import { hexToBytes } from '../../src/core/bytes'
import { BackendError } from '../../src/core/backend'
import { NEEDS_NODE, NoNodeBackend, addressHash, messageSigningAddress, effectiveNetwork, isOffline, signMessageB64, verifyMessage, verifyVoiceprint, isNetworkId } from '../../src/lib/offline'

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe('network choice', () => {
  it('defaults to the user choice, follows the node when connected, flags a mismatch', () => {
    expect(effectiveNetwork('main', null)).toEqual({ net: NETWORKS.main, mismatch: false })
    expect(effectiveNetwork('test', null).net.id).toBe('test')
    expect(effectiveNetwork('main', NETWORKS.regtest)).toEqual({ net: NETWORKS.regtest, mismatch: true })
    expect(effectiveNetwork('regtest', NETWORKS.regtest).mismatch).toBe(false)
    expect(isNetworkId('main') && isNetworkId('test') && isNetworkId('regtest')).toBe(true)
    expect(isNetworkId('mainnet')).toBe(false)
  })
  it('ships distinct address params per network (HRP, versions)', () => {
    const pkh = new Uint8Array(20).fill(7)
    expect(encodeP2WPKH(pkh, NETWORKS.main)).toMatch(/^vc1/)
    expect(encodeP2WPKH(pkh, NETWORKS.test)).toMatch(/^tv1/)
    expect(encodeP2WPKH(pkh, NETWORKS.regtest)).toMatch(/^vcrt1/)
    expect(encodeP2PKH(pkh, NETWORKS.main)).toMatch(/^v/)
  })
})

describe('wallet without a node', () => {
  it('creates keys and a receive address offline; chain calls fail with the needs-a-node message', async () => {
    const b = new NoNodeBackend(NETWORKS.main)
    expect(isOffline(b)).toBe(true)
    const w = new Wallet(Account.fromMnemonic(PHRASE, NETWORKS.main), b)
    const k = w.receiveKey()
    expect(k.address).toMatch(/^vc1/)
    expect(addressHash(k.address, NETWORKS.main)).toEqual(k.pkh)
    await expect(w.sync()).rejects.toThrow(NEEDS_NODE)
    await expect(b.broadcast()).rejects.toBeInstanceOf(BackendError)
  })
  it('restores the same address from the same phrase, and another one on another network', () => {
    const a = Account.fromMnemonic(PHRASE, NETWORKS.main).key(0, 0).address
    expect(Account.fromMnemonic(PHRASE, NETWORKS.main).key(0, 0).address).toBe(a)
    expect(Account.fromMnemonic(PHRASE, NETWORKS.test).key(0, 0).address).not.toBe(a)
  })
})

describe('message sign / verify offline', () => {
  const acct = Account.fromMnemonic(PHRASE, NETWORKS.main)
  const k = acct.key(0, 0)
  it('round-trips with the receive key (bech32 and legacy address)', () => {
    const sig = signMessageB64('hello voicecoin', acct.privateKey(0, 0))
    expect(verifyMessage(k.address, 'hello voicecoin', sig, NETWORKS.main)).toEqual({ ok: true })
    expect(verifyMessage(k.legacyAddress, 'hello voicecoin', sig, NETWORKS.main)).toEqual({ ok: true })
  })
  it('rejects a changed message, another address, a wrong network and junk', () => {
    const sig = signMessageB64('hello voicecoin', acct.privateKey(0, 0))
    expect(verifyMessage(k.address, 'hello voicecoin!', sig, NETWORKS.main).ok).toBe(false)
    expect(verifyMessage(acct.key(0, 1).address, 'hello voicecoin', sig, NETWORKS.main).ok).toBe(false)
    expect(verifyMessage(k.address, 'hello voicecoin', sig, NETWORKS.test)).toMatchObject({ ok: false, reason: /Testnet/ })
    expect(verifyMessage(k.address, 'hello voicecoin', '***', NETWORKS.main).ok).toBe(false)
  })
  it('signs for the P2PKH address, the only type voicecoind verifymessage accepts', () => {
    for (const [net, re] of [[NETWORKS.main, /^v/], [NETWORKS.test, /^[1-9A-HJ-NP-Za-km-z]/], [NETWORKS.regtest, /^[mn]/]] as const) {
      const kk = Account.fromMnemonic(PHRASE, net).key(0, 0)
      const signer = messageSigningAddress(kk)
      expect(signer).toBe(kk.legacyAddress)
      expect(signer).toMatch(re)
      expect(signer.startsWith(net.bech32Hrp + '1')).toBe(false) // never bech32
      expect(classify(addressToScript(signer, net)).kind).toBe('p2pkh')
    }
  })
  it('verifies the message signed by voicecoin-wallet (hex signature accepted too)', () => {
    const addr = encodeP2WPKH(hexToBytes(fixture.signer_hash160), NETWORKS.main)
    expect(verifyMessage(addr, fixture.signed_message.message, fixture.signed_message.signature, NETWORKS.main)).toEqual({ ok: true })
  })
})

describe('voiceprint verify offline', () => {
  it('attributes the wallet-made voiceprint to its holder from the values alone', () => {
    const v = fixture.voiceprint
    const owner = encodeP2WPKH(hexToBytes(fixture.owner_script).slice(2), NETWORKS.main)
    const r = verifyVoiceprint(NETWORKS.main, v.domain, v.value, owner)
    expect(r.name).toBe(v.name)
    expect(r.attribution).toBe(v.expect)
    const other = encodeP2WPKH(new Uint8Array(20).fill(9), NETWORKS.main)
    expect(verifyVoiceprint(NETWORKS.main, v.domain, v.value, other).attribution).toBe('NOT_OWNER')
  })
})
