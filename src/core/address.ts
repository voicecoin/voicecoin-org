import { bech32, createBase58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, reverse } from './bytes';
import { classify, p2pkhScript, p2wpkhScript } from './script';
import { NETWORKS, type Network } from "./networks";

const b58c = createBase58check(sha256);

export function encodeP2WPKH(pkh: Uint8Array, net: Network): string {
  if (pkh.length !== 20) throw new Error('P2WPKH needs a 20-byte hash');
  return bech32.encode(net.bech32Hrp, [0, ...bech32.toWords(pkh)]);
}

export function encodeP2PKH(pkh: Uint8Array, net: Network): string {
  if (pkh.length !== 20) throw new Error('P2PKH needs a 20-byte hash');
  return b58c.encode(Uint8Array.of(net.p2pkhVersion, ...pkh));
}

export class AddressError extends Error {}

/** Decodes a Voicecoin address into its scriptPubKey. Only P2WPKH and P2PKH are accepted. */
export function addressToScript(address: string, net: Network): Uint8Array {
  const a = address.trim();
  for (const other of Object.values(NETWORKS))
    if (other.bech32Hrp !== net.bech32Hrp && a.toLowerCase().startsWith(other.bech32Hrp + "1") && !a.toLowerCase().startsWith(net.bech32Hrp + "1"))
      throw new AddressError("Address is for another network.");
  if (a.toLowerCase().startsWith(net.bech32Hrp + '1')) {
    // BIP173: all lower or all upper case; mixed case is invalid (the node's DecodeDestination refuses it).
    if (a !== a.toLowerCase() && a !== a.toUpperCase()) throw new AddressError('Address mixes upper and lower case.');
    let dec;
    try {
      dec = bech32.decode(a.toLowerCase() as `${string}1${string}`);
    } catch {
      throw new AddressError('Address checksum is wrong.');
    }
    if (dec.prefix !== net.bech32Hrp) throw new AddressError('Address is for another network.');
    const [version, ...rest] = dec.words;
    if (version !== 0) throw new AddressError('Only version 0 segwit addresses are supported.');
    const prog = bech32.fromWords(rest);
    if (prog.length !== 20) throw new AddressError('Only P2WPKH segwit addresses are supported.');
    return p2wpkhScript(prog);
  }
  let raw: Uint8Array;
  try {
    raw = b58c.decode(a);
  } catch {
    throw new AddressError('Not a valid Voicecoin address.');
  }
  if (raw.length !== 21) throw new AddressError('Not a valid Voicecoin address.');
  if (raw[0] === net.p2pkhVersion) return p2pkhScript(raw.slice(1));
  if (raw[0] === net.p2shVersion) throw new AddressError('P2SH addresses are not supported yet.');
  throw new AddressError('Address is for another network.');
}

export function scriptToAddress(script: Uint8Array, net: Network): string | null {
  const c = classify(script);
  if (c.kind === 'p2wpkh') return encodeP2WPKH(c.hash!, net);
  if (c.kind === 'p2pkh') return encodeP2PKH(c.hash!, net);
  return null;
}

export function isValidAddress(address: string, net: Network): boolean {
  try {
    addressToScript(address, net);
    return true;
  } catch {
    return false;
  }
}

/** Electrum protocol script hash: reversed SHA-256 of the scriptPubKey, hex. */
export const electrumScriptHash = (script: Uint8Array): string => bytesToHex(reverse(sha256(script)));
