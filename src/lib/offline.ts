// What works without a node. The network parameters ship with the site (src/core/networks.ts),
// so keys, addresses, message signing and voiceprint checks run entirely in the browser.
// Only balances, sending and broadcasting read or write the chain.
import { base64 } from '@scure/base'
import { BackendError, type Backend, type ChainTip, type HistoryEntry, type NameRecord, type Utxo } from '../core/backend'
import { NETWORKS, type Network, type NetworkId } from '../core/networks'
import { addressToScript } from '../core/address'
import { classify } from '../core/script'
import { equalBytes, hexToBytes } from '../core/bytes'
import { recoverSigner } from '../core/message'
import { signUserMessage } from './signguard'
import { attribute, hashTemplate, parseInscription, voiceprintName } from '../core/voiceprint'

/* ---------- network choice ---------- */

export const NET_KEY = 'voicecoin-net/v1'
export const NETWORK_IDS: NetworkId[] = ['main', 'test', 'regtest']

export function isNetworkId(v: unknown): v is NetworkId {
  return typeof v === 'string' && (NETWORK_IDS as string[]).includes(v)
}

/** The network the user picked on this device; mainnet by default. */
export function chosenNetwork(): NetworkId {
  try {
    const v = globalThis.localStorage?.getItem(NET_KEY)
    return isNetworkId(v) ? v : 'main'
  } catch { return 'main' }
}

export function saveNetwork(id: NetworkId): void {
  globalThis.localStorage?.setItem(NET_KEY, id)
}

/**
 * Network in effect: the node's when a gateway is connected (it decides which chain the
 * coins are on), else the user's choice. `mismatch` says the two differ.
 */
export function effectiveNetwork(chosen: NetworkId, nodeNet: Network | null): { net: Network; mismatch: boolean } {
  if (!nodeNet) return { net: NETWORKS[chosen], mismatch: false }
  return { net: nodeNet, mismatch: nodeNet.id !== chosen }
}

/* ---------- a backend for "no node" ---------- */

export const NEEDS_NODE = 'Balances, sending and broadcasting need a Voicecoin node.'

/** Stands in for a gateway when there is none: every chain call fails with a clear message. */
export class NoNodeBackend implements Backend {
  readonly kind = 'gateway' as const
  readonly offline = true
  constructor(readonly network: Network) {}
  private no(): never { throw new BackendError(NEEDS_NODE, 'no-node') }
  async getTip(): Promise<ChainTip> { return this.no() }
  async listUnspent(): Promise<Utxo[]> { return this.no() }
  async getHistory(): Promise<HistoryEntry[]> { return this.no() }
  async getTransaction(): Promise<Uint8Array> { return this.no() }
  async estimateFeeRate(): Promise<bigint> { return this.no() }
  async broadcast(): Promise<string> { return this.no() }
  async nameShow(): Promise<NameRecord | null> { return this.no() }
}

export const isOffline = (b: Backend | null | undefined): boolean => !b || (b as { offline?: boolean }).offline === true

/* ---------- message signing (Bitcoin Core signmessage format, base64) ---------- */

/** Hash160 behind a P2WPKH or P2PKH address of `net`, or null. */
export function addressHash(address: string, net: Network): Uint8Array | null {
  try { return classify(addressToScript(address.trim(), net)).hash ?? null } catch { return null }
}

/** Sign a message, base64. Guarded: refuses attestation-like text (see signguard.ts). */
export const signMessageB64 = signUserMessage

/**
 * The address a signed message is shown and checked against. voicecoind's verifymessage
 * (common/signmessage.cpp) only accepts P2PKH, so the wallet signs for the receive key's
 * legacy address ('v...' on mainnet): the same key as the bech32 receive address, and the
 * (address, message, signature) triple then verifies in voicecoin-qt and voicecoin-cli too.
 */
export function messageSigningAddress(key: { legacyAddress: string }): string {
  return key.legacyAddress
}

export type VerifyResult = { ok: true } | { ok: false; reason: string }

export function verifyMessage(address: string, message: string, signature: string, net: Network): VerifyResult {
  const want = addressHash(address, net)
  if (!want) return { ok: false, reason: `Not a ${net.label} P2WPKH or P2PKH address.` }
  let sig: Uint8Array
  try {
    const s = signature.trim()
    sig = /^[0-9a-f]{130}$/i.test(s) ? hexToBytes(s.toLowerCase()) : base64.decode(s)
  } catch { return { ok: false, reason: 'The signature is not base64.' } }
  const got = recoverSigner(message, sig)
  if (!got) return { ok: false, reason: 'The signature is malformed.' }
  return equalBytes(got, want) ? { ok: true } : { ok: false, reason: 'The signature was not made by this address for this message.' }
}

/* ---------- voiceprint check, from the values themselves ---------- */

export interface VoiceprintCheck { name: string; attribution: string; domain: string; flags: number }

/**
 * Check a voiceprint inscription (the vi: name's value, hex) against a domain and the address
 * that holds that domain. Same rules as the node's voice_verify, computed locally.
 */
export function verifyVoiceprint(net: Network, domain: string, valueHex: string, ownerAddress: string): VoiceprintCheck {
  const value = hexToBytes(valueHex.trim().toLowerCase())
  const i = parseInscription(value)
  const name = voiceprintName(hashTemplate(i.model, i.embedding))
  const owner = addressToScript(ownerAddress.trim(), net)
  const r = attribute(net.chain, domain.trim().toLowerCase(), name, value, owner)
  return { name, attribution: r.attribution, domain: r.inscription.domain, flags: r.inscription.flags }
}
