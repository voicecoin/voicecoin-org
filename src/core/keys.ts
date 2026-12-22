/**
 * Keys: BIP39 mnemonic -> BIP32 seed -> BIP84 account m/84'/coinType'/account'.
 * Receive chain 0, change chain 1. Each key has one primary P2WPKH address and
 * a legacy P2PKH form ('v...') of the same key, which the wallet also watches.
 */
import { HDKey } from '@scure/bip32';
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { hash160 } from './bytes';
import { encodeP2PKH, encodeP2WPKH } from './address';
import { p2pkhScript, p2wpkhScript } from './script';
import { accountPath, type Network } from './networks';

export const GAP_LIMIT = 20;

export function newMnemonic(words: 12 | 24 = 24): string {
  return generateMnemonic(wordlist, words === 24 ? 256 : 128);
}

export function normalizeMnemonic(m: string): string {
  return m.normalize('NFKD').trim().toLowerCase().split(/\s+/).join(' ');
}

export function isValidMnemonic(m: string): boolean {
  return validateMnemonic(normalizeMnemonic(m), wordlist);
}

export interface DerivedKey {
  chain: 0 | 1;
  index: number;
  path: string;
  publicKey: Uint8Array;
  pkh: Uint8Array;
  address: string; // P2WPKH, primary
  legacyAddress: string; // P2PKH, display + watched
  scripts: { p2wpkh: Uint8Array; p2pkh: Uint8Array };
}

export class Account {
  readonly path: string;
  private readonly node: HDKey;
  private cache = new Map<string, DerivedKey>();

  constructor(
    seed: Uint8Array,
    readonly net: Network,
    readonly account = 0,
  ) {
    const master = HDKey.fromMasterSeed(seed, net.bip32);
    this.path = accountPath(net, account);
    this.node = master.derive(this.path);
  }

  static fromMnemonic(mnemonic: string, net: Network, passphrase = '', account = 0): Account {
    const m = normalizeMnemonic(mnemonic);
    if (!validateMnemonic(m, wordlist)) throw new Error('The recovery phrase is not valid.');
    return new Account(mnemonicToSeedSync(m, passphrase), net, account);
  }

  /** Account-level extended public key (watch-only export). */
  get xpub(): string {
    return this.node.publicExtendedKey;
  }

  key(chain: 0 | 1, index: number): DerivedKey {
    const id = `${chain}/${index}`;
    const hit = this.cache.get(id);
    if (hit) return hit;
    const child = this.node.deriveChild(chain).deriveChild(index);
    const publicKey = child.publicKey!;
    const pkh = hash160(publicKey);
    const k: DerivedKey = {
      chain,
      index,
      path: `${this.path}/${id}`,
      publicKey,
      pkh,
      address: encodeP2WPKH(pkh, this.net),
      legacyAddress: encodeP2PKH(pkh, this.net),
      scripts: { p2wpkh: p2wpkhScript(pkh), p2pkh: p2pkhScript(pkh) },
    };
    this.cache.set(id, k);
    return k;
  }

  /** Private key for signing. Never stored; derived on demand while unlocked. */
  privateKey(chain: 0 | 1, index: number): Uint8Array {
    return this.node.deriveChild(chain).deriveChild(index).privateKey!;
  }
}
