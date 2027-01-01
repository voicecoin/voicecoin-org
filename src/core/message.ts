/** signmessage-compatible message signing (Bitcoin Core / Namecoin compact format). */
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { Writer, concatBytes, hash160, sha256d, utf8ToBytes } from './bytes';
import { MESSAGE_MAGIC } from './networks';

export function messageHash(message: string, magic = MESSAGE_MAGIC): Uint8Array {
  return sha256d(new Writer().varbytes(utf8ToBytes(magic)).varbytes(utf8ToBytes(message)).done());
}

/** 65 bytes: header (27 + recid + 4 for a compressed key) || r || s. */
export function signMessage(message: string, priv: Uint8Array): Uint8Array {
  const rec = secp256k1.sign(messageHash(message), priv, { prehash: false, format: 'recovered', lowS: true });
  // noble's 'recovered' format is recid || r || s
  return concatBytes(Uint8Array.of(27 + rec[0] + 4), rec.slice(1));
}

/** Returns the hash160 of the signing key, or null. */
export function recoverSigner(message: string, sig: Uint8Array, magic = MESSAGE_MAGIC): Uint8Array | null {
  if (sig.length !== 65) return null;
  const h = sig[0];
  if (h < 27 || h > 34) return null;
  const recid = (h - 27) & 3;
  const compressed = h >= 31;
  try {
    const pub = secp256k1.recoverPublicKey(concatBytes(Uint8Array.of(recid), sig.slice(1)), messageHash(message, magic), { prehash: false });
    const key = compressed ? pub : secp256k1.Point.fromBytes(pub).toBytes(false);
    return hash160(key);
  } catch {
    return null;
  }
}
