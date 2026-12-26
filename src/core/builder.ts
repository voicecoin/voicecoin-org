/**
 * Transaction building: coin selection, fee, change, and the name operations.
 * Pure functions over wallet coins; signing takes a key lookup.
 */
import { COINBASE_MATURITY, DUST_LIMIT, HIGH_FEE_ABS, HIGH_FEE_PCT, HIGH_FEE_PCT_FLOOR, MAX_FEE_RATE, MIN_FEE_RATE, NAME_LOCKED_AMOUNT, NAME_TX_VERSION, TX_VERSION } from './networks';
import { formatWithTicker } from './amount';
import { classify, nameScript, addressScript, parseNameScript, type NameOp } from './script';
import { signInput, vsize, txid as txidOf, serializeTx, type Tx, type TxOut } from './tx';
import { commitmentHash } from './names';
import { utf8ToBytes } from './bytes';

export interface WalletCoin {
  txid: string;
  vout: number;
  value: bigint;
  /** Full scriptPubKey (with name prefix for name outputs). */
  script: Uint8Array;
  height: number | null;
  /** Output of a coinbase transaction (see Utxo.coinbase). */
  coinbase?: boolean;
  /** Which wallet key owns the address part. */
  keyRef: { chain: 0 | 1; index: number };
}

export type KeyLookup = (ref: { chain: 0 | 1; index: number }) => Uint8Array;

export const RBF_SEQUENCE = 0xfffffffd;

export class BuildError extends Error {}

export interface Draft {
  tx: Tx;
  txid: string;
  raw: Uint8Array;
  fee: bigint;
  feeRate: bigint;
  vsize: number;
  inputs: WalletCoin[];
  change?: TxOut;
  /** Sum of non-change outputs. */
  sent: bigint;
  /** Why the fee looks too high (see feeWarning), or null. Wallet.broadcast refuses such a draft until acceptHighFee(). */
  highFee: string | null;
  /** Set by acceptHighFee() after the user explicitly confirmed a high fee. */
  highFeeAccepted?: boolean;
}

/** Sanity check on an absolute fee: a reason when it needs a second confirmation, else null. */
export function feeWarning(fee: bigint, sent: bigint): string | null {
  if (fee > HIGH_FEE_ABS) return `The network fee (${formatWithTicker(fee)}) is above ${formatWithTicker(HIGH_FEE_ABS)}.`;
  if (fee > HIGH_FEE_PCT_FLOOR && fee * 100n > sent * HIGH_FEE_PCT) {
    const pct = sent > 0n ? `${(Number((fee * 10_000n) / sent) / 100).toFixed(2)}%` : 'more than all';
    return `The network fee (${formatWithTicker(fee)}) is ${pct} of the amount sent.`;
  }
  return null;
}

/** The user saw draft.highFee and confirmed it: returns a copy that broadcast() accepts. */
export function acceptHighFee(d: Draft): Draft {
  return { ...d, highFeeAccepted: true };
}

/** Checks a fee rate quoted by a backend; throws BuildError outside MIN_FEE_RATE..MAX_FEE_RATE. */
export function checkFeeRate(rate: bigint): bigint {
  if (rate < MIN_FEE_RATE) throw new BuildError(`Fee rate ${rate} per vbyte is below the node's relay minimum of ${MIN_FEE_RATE}.`);
  if (rate > MAX_FEE_RATE) throw new BuildError(`Fee rate ${rate} per vbyte is above the safety cap of ${MAX_FEE_RATE}. Nothing was signed; check your node.`);
  return rate;
}

/** Confirmations of a coin at chain tip `tip`: 0 while unconfirmed. */
export function confirmations(c: { height: number | null }, tip: number): number {
  return c.height === null ? 0 : Math.max(0, tip - c.height + 1);
}

/**
 * A coinbase output with fewer than COINBASE_MATURITY confirmations: the node refuses
 * a transaction that spends it (bad-txns-premature-spend-of-coinbase). Other coins are never immature.
 */
export function isImmature(c: { height: number | null; coinbase?: boolean }, tip: number): boolean {
  return !!c.coinbase && confirmations(c, tip) < COINBASE_MATURITY;
}

export const isNameCoin = (c: { script: Uint8Array }): boolean => parseNameScript(c.script) !== null;

/** Dummy-sign to measure size: a P2WPKH witness is [72-byte sig, 33-byte key]; P2PKH scriptSig is 107 bytes. */
function sizeOf(tx: Tx, inputs: WalletCoin[]): number {
  const t: Tx = {
    ...tx,
    inputs: tx.inputs.map((inp, i) => {
      const kind = classify(addressScript(inputs[i].script)).kind;
      return kind === 'p2wpkh'
        ? { ...inp, scriptSig: new Uint8Array(), witness: [new Uint8Array(72), new Uint8Array(33)] }
        : { ...inp, scriptSig: new Uint8Array(107), witness: [] };
    }),
  };
  return vsize(t);
}

export interface BuildParams {
  version?: number;
  /** Inputs that must be spent (name outputs), in order, before any coins. */
  fixedInputs?: WalletCoin[];
  outputs: TxOut[];
  /** Spendable plain coins to pick from. */
  coins: WalletCoin[];
  feeRate: bigint;
  changeScript: Uint8Array;
  /** Spend everything: no change; the first output absorbs value minus fee. */
  sweep?: boolean;
}

/**
 * Largest-first selection until inputs cover outputs + fee. Change below the
 * dust limit goes to the fee. Deterministic, so previews equal what is signed.
 */
export function build(p: BuildParams, sign: KeyLookup): Draft {
  checkFeeRate(p.feeRate);
  const fixed = p.fixedInputs ?? [];
  const pool = [...p.coins].filter((c) => !isNameCoin(c)).sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
  const chosen: WalletCoin[] = [...fixed];
  let outputs = p.outputs.map((o) => ({ ...o }));
  const make = (ins: WalletCoin[], outs: TxOut[]): Tx => ({
    version: p.version ?? TX_VERSION,
    inputs: ins.map((c) => ({ txid: c.txid, vout: c.vout, scriptSig: new Uint8Array(), sequence: RBF_SEQUENCE, witness: [] })),
    outputs: outs,
    locktime: 0,
  });
  const sum = (xs: { value: bigint }[]) => xs.reduce((a, x) => a + x.value, 0n);

  if (p.sweep) {
    chosen.push(...pool);
    if (chosen.length === 0) throw new BuildError('Nothing to send.');
    const fee = p.feeRate * BigInt(sizeOf(make(chosen, outputs), chosen));
    const value = sum(chosen) - sum(outputs.slice(1)) - fee;
    if (value < DUST_LIMIT) throw new BuildError('The balance does not cover the fee.');
    outputs[0].value = value;
    return finish(make(chosen, outputs), chosen, fee, p.feeRate, undefined, sign, sum(outputs));
  }

  const target = sum(outputs);
  let i = 0;
  for (;;) {
    const withChange = [...outputs, { value: 0n, script: p.changeScript }];
    const feeWith = p.feeRate * BigInt(sizeOf(make(chosen, withChange), chosen));
    const feeWithout = p.feeRate * BigInt(sizeOf(make(chosen, outputs), chosen));
    const have = sum(chosen);
    if (chosen.length > 0 && have >= target + feeWithout) {
      const change = have - target - feeWith;
      if (change >= DUST_LIMIT) {
        withChange[withChange.length - 1].value = change;
        return finish(make(chosen, withChange), chosen, feeWith, p.feeRate, withChange.at(-1), sign, target);
      }
      return finish(make(chosen, outputs), chosen, have - target, p.feeRate, undefined, sign, target);
    }
    if (i >= pool.length) throw new BuildError(`Not enough funds: need ${target + feeWithout}, have ${have}.`);
    chosen.push(pool[i++]);
  }
}

function finish(tx: Tx, inputs: WalletCoin[], fee: bigint, feeRate: bigint, change: TxOut | undefined, sign: KeyLookup, sent: bigint): Draft {
  inputs.forEach((c, i) => signInput(tx, i, { value: c.value, script: addressScript(c.script) }, sign(c.keyRef), c.script));
  return { tx, txid: txidOf(tx), raw: serializeTx(tx), fee, feeRate, vsize: vsize(tx), inputs, change, sent, highFee: feeWarning(fee, sent) };
}

/* ---------------- Name operations ---------------- */

const enc = (s: string) => utf8ToBytes(s);

export interface NameCommon {
  coins: WalletCoin[];
  feeRate: bigint;
  changeScript: Uint8Array;
}

/**
 * Step 1 of registration: commit Hash160(salt || name). The name stays secret until the reveal.
 * `extraOutputs` (a subdomain's proof coin, see buildSubdomainFirstUpdate) follow the name output.
 */
export function buildNameNew(p: NameCommon & { name: string; salt: Uint8Array; ownerScript: Uint8Array; extraOutputs?: TxOut[] }, sign: KeyLookup): Draft {
  const op: NameOp = { op: 'name_new', hash: commitmentHash(p.name, p.salt) };
  return build(
    {
      version: NAME_TX_VERSION,
      outputs: [{ value: NAME_LOCKED_AMOUNT, script: nameScript(op, p.ownerScript) }, ...(p.extraOutputs ?? [])],
      coins: p.coins,
      feeRate: p.feeRate,
      changeScript: p.changeScript,
    },
    sign,
  );
}

/** Step 2: reveal name, salt and value by spending the name_new output. */
export function buildNameFirstUpdate(
  p: NameCommon & { name: string; salt: Uint8Array; value: Uint8Array; nameNewCoin: WalletCoin; ownerScript: Uint8Array },
  sign: KeyLookup,
): Draft {
  const op: NameOp = { op: 'name_firstupdate', name: enc(p.name), rand: p.salt, value: p.value };
  return build(
    {
      version: NAME_TX_VERSION,
      fixedInputs: [p.nameNewCoin],
      outputs: [{ value: NAME_LOCKED_AMOUNT, script: nameScript(op, p.ownerScript) }],
      coins: p.coins,
      feeRate: p.feeRate,
      changeScript: p.changeScript,
    },
    sign,
  );
}

/**
 * name_update: renew (same value, same owner), transfer (new owner script) or
 * change the value. Spends the current name output.
 */
export function buildNameUpdate(
  p: NameCommon & { name: string; value: Uint8Array; nameCoin: WalletCoin; toScript: Uint8Array },
  sign: KeyLookup,
): Draft {
  const op: NameOp = { op: 'name_update', name: enc(p.name), value: p.value };
  const locked = p.nameCoin.value > NAME_LOCKED_AMOUNT ? p.nameCoin.value : NAME_LOCKED_AMOUNT;
  return build(
    {
      version: NAME_TX_VERSION,
      fixedInputs: [p.nameCoin],
      outputs: [{ value: locked, script: nameScript(op, p.toScript) }],
      coins: p.coins,
      feeRate: p.feeRate,
      changeScript: p.changeScript,
    },
    sign,
  );
}

/** Value of the plain coin a subdomain reveal spends to prove control of the parent. */
export const SUBDOMAIN_PROOF_AMOUNT = 10_000n;

/**
 * Subdomain reveal, node rule (voicecoin src/names/main.cpp CheckSubdomainParentProof):
 * the child's name_firstupdate must also spend a plain (non-name) coin whose
 * scriptPubKey is exactly the parent's current owner script. The parent's name
 * output is not touched (Namecoin allows one name input per tx). The proof
 * coin's value comes back as change.
 */
export function buildSubdomainFirstUpdate(
  p: NameCommon & {
    name: string;
    salt: Uint8Array;
    value: Uint8Array;
    nameNewCoin: WalletCoin;
    ownerScript: Uint8Array;
    proofCoin: WalletCoin;
  },
  sign: KeyLookup,
): Draft {
  if (isNameCoin(p.proofCoin)) throw new BuildError('The parent proof must be a plain coin, not a name output.');
  const child: NameOp = { op: 'name_firstupdate', name: enc(p.name), rand: p.salt, value: p.value };
  const key = (c: WalletCoin) => `${c.txid}:${c.vout}`;
  return build(
    {
      version: NAME_TX_VERSION,
      fixedInputs: [p.nameNewCoin, p.proofCoin],
      outputs: [{ value: NAME_LOCKED_AMOUNT, script: nameScript(child, p.ownerScript) }],
      coins: p.coins.filter((c) => key(c) !== key(p.proofCoin)),
      feeRate: p.feeRate,
      changeScript: p.changeScript,
    },
    sign,
  );
}
