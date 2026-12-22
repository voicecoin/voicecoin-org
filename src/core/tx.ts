/** Transaction model, serialisation (BIP144), sighash (legacy + BIP143) and signing. */
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { Reader, Writer, bytesToHex, concatBytes, hash160, hexToBytes, reverse, sha256d, equalBytes } from './bytes';
import { classify, p2pkhScript, pushData } from './script';

export const SIGHASH_ALL = 1;

export interface TxIn {
  /** Display order (big-endian hex), as shown by explorers. */
  txid: string;
  vout: number;
  scriptSig: Uint8Array;
  sequence: number;
  witness: Uint8Array[];
}

export interface TxOut {
  value: bigint;
  script: Uint8Array;
}

export interface Tx {
  version: number;
  inputs: TxIn[];
  outputs: TxOut[];
  locktime: number;
}

export function serializeTx(tx: Tx, withWitness = true): Uint8Array {
  const segwit = withWitness && tx.inputs.some((i) => i.witness.length > 0);
  const w = new Writer().i32(tx.version);
  if (segwit) w.u8(0).u8(1);
  w.varint(tx.inputs.length);
  for (const i of tx.inputs) w.bytes(reverse(hexToBytes(i.txid))).u32(i.vout).varbytes(i.scriptSig).u32(i.sequence);
  w.varint(tx.outputs.length);
  for (const o of tx.outputs) w.u64(o.value).varbytes(o.script);
  if (segwit) for (const i of tx.inputs) {
    w.varint(i.witness.length);
    for (const item of i.witness) w.varbytes(item);
  }
  return w.u32(tx.locktime).done();
}

export function parseTx(raw: Uint8Array): Tx {
  const r = new Reader(raw);
  const version = r.i32();
  let segwit = false;
  let nIn = r.varint();
  if (nIn === 0) {
    if (r.u8() !== 1) throw new Error('bad segwit flag');
    segwit = true;
    nIn = r.varint();
  }
  const inputs: TxIn[] = [];
  for (let i = 0; i < nIn; i++)
    inputs.push({ txid: bytesToHex(reverse(r.bytes(32))), vout: r.u32(), scriptSig: r.varbytes(), sequence: r.u32(), witness: [] });
  const outputs: TxOut[] = [];
  const nOut = r.varint();
  for (let i = 0; i < nOut; i++) outputs.push({ value: r.u64(), script: r.varbytes() });
  if (segwit) for (const inp of inputs) {
    const n = r.varint();
    for (let j = 0; j < n; j++) inp.witness.push(r.varbytes());
  }
  const locktime = r.u32();
  if (r.remaining !== 0) throw new Error('trailing bytes');
  return { version, inputs, outputs, locktime };
}

export const txid = (tx: Tx): string => bytesToHex(reverse(sha256d(serializeTx(tx, false))));

export function weight(tx: Tx): number {
  const base = serializeTx(tx, false).length;
  const total = serializeTx(tx, true).length;
  return base * 3 + total;
}
export const vsize = (tx: Tx): number => Math.ceil(weight(tx) / 4);

/** BIP143 sighash for a P2WPKH input. */
export function sighashSegwitV0(tx: Tx, index: number, scriptCode: Uint8Array, amount: bigint, hashType = SIGHASH_ALL): Uint8Array {
  const prevouts = new Writer();
  const seqs = new Writer();
  for (const i of tx.inputs) {
    prevouts.bytes(reverse(hexToBytes(i.txid))).u32(i.vout);
    seqs.u32(i.sequence);
  }
  const outs = new Writer();
  for (const o of tx.outputs) outs.u64(o.value).varbytes(o.script);
  const inp = tx.inputs[index];
  const pre = new Writer()
    .i32(tx.version)
    .bytes(sha256d(prevouts.done()))
    .bytes(sha256d(seqs.done()))
    .bytes(reverse(hexToBytes(inp.txid)))
    .u32(inp.vout)
    .varbytes(scriptCode)
    .u64(amount)
    .u32(inp.sequence)
    .bytes(sha256d(outs.done()))
    .u32(tx.locktime)
    .u32(hashType)
    .done();
  return sha256d(pre);
}

/** Legacy sighash (SIGHASH_ALL only) for a P2PKH input. */
export function sighashLegacy(tx: Tx, index: number, scriptCode: Uint8Array, hashType = SIGHASH_ALL): Uint8Array {
  const copy: Tx = {
    ...tx,
    inputs: tx.inputs.map((i, n) => ({ ...i, witness: [], scriptSig: n === index ? scriptCode : new Uint8Array() })),
  };
  return sha256d(concatBytes(serializeTx(copy, false), new Writer().u32(hashType).done()));
}

/** P2WPKH scriptCode (BIP143): the P2PKH script of the key hash. */
export const p2wpkhScriptCode = (pkh: Uint8Array): Uint8Array => p2pkhScript(pkh);

export function signDigest(digest: Uint8Array, priv: Uint8Array): Uint8Array {
  const der = secp256k1.sign(digest, priv, { prehash: false, format: 'der', lowS: true });
  return concatBytes(der, Uint8Array.of(SIGHASH_ALL));
}

export interface SpentOutput {
  value: bigint;
  /** Address part of the spent script (name prefix stripped). */
  script: Uint8Array;
}

/** Signs input `index`, which spends a P2WPKH or P2PKH output (with or without a name prefix). */
export function signInput(tx: Tx, index: number, prev: SpentOutput, priv: Uint8Array, fullPrevScript?: Uint8Array): void {
  const pub = secp256k1.getPublicKey(priv, true);
  const pkh = hash160(pub);
  const c = classify(prev.script);
  if (!c.hash || !equalBytes(c.hash, pkh)) throw new Error('key does not match the spent output');
  if (c.kind === 'p2wpkh') {
    const sig = signDigest(sighashSegwitV0(tx, index, p2wpkhScriptCode(pkh), prev.value), priv);
    tx.inputs[index].scriptSig = new Uint8Array();
    tx.inputs[index].witness = [sig, pub];
  } else if (c.kind === 'p2pkh') {
    // A legacy input signs over the full previous scriptPubKey (including any name prefix).
    const sig = signDigest(sighashLegacy(tx, index, fullPrevScript ?? prev.script), priv);
    tx.inputs[index].scriptSig = concatBytes(pushData(sig), pushData(pub));
    tx.inputs[index].witness = [];
  } else throw new Error('unsupported script');
}

/** Verifies input `index` (used by the mock backend and tests). */
export function verifyInput(tx: Tx, index: number, prev: SpentOutput, fullPrevScript: Uint8Array): boolean {
  const c = classify(prev.script);
  const inp = tx.inputs[index];
  let sig: Uint8Array, pub: Uint8Array, digest: Uint8Array;
  if (c.kind === 'p2wpkh') {
    if (inp.witness.length !== 2 || inp.scriptSig.length !== 0) return false;
    [sig, pub] = inp.witness;
    if (!equalBytes(hash160(pub), c.hash!)) return false;
    digest = sighashSegwitV0(tx, index, p2wpkhScriptCode(c.hash!), prev.value, sig[sig.length - 1]);
  } else if (c.kind === 'p2pkh') {
    const r = new Reader(inp.scriptSig);
    try {
      sig = r.bytes(r.u8());
      pub = r.bytes(r.u8());
    } catch {
      return false;
    }
    if (!equalBytes(hash160(pub), c.hash!)) return false;
    digest = sighashLegacy(tx, index, fullPrevScript, sig[sig.length - 1]);
  } else return false;
  if (sig[sig.length - 1] !== SIGHASH_ALL) return false;
  try {
    return secp256k1.verify(sig.slice(0, -1), digest, pub, { prehash: false, format: 'der', lowS: true });
  } catch {
    return false;
  }
}
