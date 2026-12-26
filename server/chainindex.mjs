// The gateway's in-memory address index: script parsing and block application.
// Pure (no I/O) so it is unit tested without a node (tests/unit/gateway-chainindex.test.ts).
// Anything on chain is attacker-controlled: parsing never throws, and a block is applied
// all-or-nothing so a failure can never leave it half in the index.

import { createScriptIndex } from './scriptindex.mjs';

const COIN = 100_000_000n;

// Coin amounts arrive as JSON numbers with 8 decimals; convert through the decimal string so
// no float rounding reaches the base units. The supply (2.1e18) is above 2^53.
export function toBase(amount) {
  const s = typeof amount === 'number' ? amount.toFixed(8) : String(amount);
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace('-', '').split('.');
  const v = BigInt(i) * COIN + BigInt((f + '00000000').slice(0, 8));
  return neg ? -v : v;
}

/* ---------- name scripts ---------- */

// OP_NAME_NEW = OP_1, OP_NAME_FIRSTUPDATE = OP_2, OP_NAME_UPDATE = OP_3 (Namecoin).
const OP_2DROP = 0x6d, OP_DROP = 0x75;

/** One push at b[i], bounds-checked: null when the opcode is not a push or the script is truncated. */
export function readPush(b, i) {
  if (i >= b.length) return null;
  const op = b[i];
  let len, start;
  if (op === 0) { len = 0; start = i + 1; }
  else if (op <= 75) { len = op; start = i + 1; }
  else if (op === 0x4c) { if (i + 2 > b.length) return null; len = b[i + 1]; start = i + 2; }
  else if (op === 0x4d) { if (i + 3 > b.length) return null; len = b.readUInt16LE(i + 1); start = i + 3; }
  else if (op === 0x4e) { if (i + 5 > b.length) return null; len = b.readUInt32LE(i + 1); start = i + 5; }
  else return null;
  if (start + len > b.length) return null;
  return { data: b.subarray(start, start + len), next: start + len };
}

/** The address part of a script: what follows a name prefix, else the script itself (also when unparseable). */
export function addressPart(hex) {
  try {
    const b = Buffer.from(hex, 'hex');
    const op = b[0];
    const pushes = op === 0x51 ? 1 : op === 0x52 ? 3 : op === 0x53 ? 2 : 0;
    if (!pushes) return hex;
    let i = 1;
    for (let k = 0; k < pushes; k++) { const p = readPush(b, i); if (!p) return hex; i = p.next; }
    const tail = op === 0x51 ? [OP_2DROP] : op === 0x52 ? [OP_2DROP, OP_2DROP] : [OP_2DROP, OP_DROP];
    for (const t of tail) { if (b[i] !== t) return hex; i++; }
    return b.subarray(i).toString('hex');
  } catch {
    return hex;
  }
}

/* ---------- index ---------- */

export function createIndex() {
  return {
    height: -1,
    hashes: [], // height -> block hash
    blocks: [], // height -> { hash, time, txs } for /api/blocks without RPC
    undo: new Map(), // height -> { spends, created, hist } for the last UNDO_DEPTH blocks (reorg rollback)
    utxos: new Map(), // "txid:vout" -> { script, addr, value, height, coinbase }
    byAddr: createScriptIndex(), // addr -> Set("txid:vout") of confirmed utxos
    history: new Map(), // addr -> Map(txid -> height)
    mempool: { outs: new Map(), byAddr: createScriptIndex(), spent: new Set(), history: new Map() },
    ready: false,
  };
}

export function resetIndex(idx) {
  idx.height = -1; idx.hashes = []; idx.blocks = []; idx.undo.clear(); idx.utxos.clear(); idx.byAddr.clear(); idx.history.clear();
}

export function addHistory(map, addr, txid, height) {
  let m = map.get(addr);
  if (!m) map.set(addr, (m = new Map()));
  m.set(txid, height);
}

/** True for a coinbase transaction (getblock verbosity 2 / getrawtransaction verbose). */
export const isCoinbaseTx = (tx) => Array.isArray(tx?.vin) && tx.vin.length > 0 && tx.vin[0]?.coinbase !== undefined;

/**
 * One output -> index entry, or null for nulldata. Never throws on odd scripts.
 * `coinbase` lets the wallet skip immature coinbase outputs (COINBASE_MATURITY); `height` is
 * null for a mempool output.
 */
export function outputEntry(out, height, coinbase = false) {
  if (out?.scriptPubKey?.type === 'nulldata') return null;
  const script = String(out?.scriptPubKey?.hex ?? '');
  return { script, addr: addressPart(script), value: toBase(out.value), height, coinbase: coinbase === true };
}

/**
 * The public UTXO shape (GET /api/script/<hex>/utxos): `coinbase` always, `height` only when
 * confirmed (absent for a mempool output).
 */
export function utxoJson(key, u) {
  const i = key.lastIndexOf(':');
  const o = { txid: key.slice(0, i), vout: Number(key.slice(i + 1)), value: u.value.toString(), script: u.script, coinbase: u.coinbase === true };
  if (typeof u.height === 'number') o.height = u.height;
  return o;
}

/** JSON-RPC code of getblockhash for a height above the node's tip ("Block height out of range"). */
export const RPC_INVALID_PARAMETER = -8;

/**
 * Wrap getblockhash for rewindToCommonAncestor: the node's out-of-range error means "no block
 * there" (null); every other error (node restart, timeout, 502) is thrown so the caller retries
 * on the next poll instead of rolling back hundreds of blocks over a blip.
 */
export function heightLookup(getHash) {
  return async (h) => {
    try { return await getHash(h); } catch (e) {
      if (e?.rpcCode === RPC_INVALID_PARAMETER && /out of range/i.test(String(e.message))) return null;
      throw e;
    }
  };
}

/** How many blocks can be rolled back one by one; a deeper reorg resets and resyncs. */
export const UNDO_DEPTH = 288;

/** The block's parent is not our block h-1 (the node reorged between tip check and fetch). */
export class ParentMismatch extends Error {}

/**
 * Apply block `h` (getblock verbosity 2) atomically. It must extend our tip: for h > 0
 * block.previousblockhash has to equal hashes[h-1], else ParentMismatch and nothing changes. Phase 1 computes every change against
 * the current index plus this block's own outputs and may throw; the index is untouched then.
 * Phase 2 only does Map/Set writes. Applying the same height twice is refused.
 */
export function applyBlock(idx, block, h, hash) {
  if (h !== idx.height + 1) throw new Error(`applyBlock: expected height ${idx.height + 1}, got ${h}`);
  if (h > 0 && block.previousblockhash !== idx.hashes[h - 1]) {
    throw new ParentMismatch(`block ${h} (${hash}) builds on ${block.previousblockhash}, our ${h - 1} is ${idx.hashes[h - 1]}`);
  }
  const created = new Map(); // key -> entry, created in this block and still unspent
  const spends = []; // { key, prev } of confirmed utxos spent in this block
  const spentKeys = new Set(); // O(1) double-spend check inside the block
  const hist = []; // [addr, txid]
  for (const tx of block.tx) {
    for (const vin of tx.vin) {
      if (vin.coinbase) continue;
      const key = `${vin.txid}:${vin.vout}`;
      const own = created.get(key);
      if (own) { created.delete(key); hist.push([own.addr, tx.txid]); continue; }
      const prev = idx.utxos.get(key);
      if (prev && !spentKeys.has(key)) { spentKeys.add(key); spends.push({ key, prev }); hist.push([prev.addr, tx.txid]); }
    }
    const cb = isCoinbaseTx(tx);
    for (const out of tx.vout) {
      const e = outputEntry(out, h, cb);
      if (!e) continue;
      created.set(`${tx.txid}:${out.n}`, e);
      hist.push([e.addr, tx.txid]);
    }
  }
  // Phase 2: commit.
  for (const { key, prev } of spends) { idx.utxos.delete(key); idx.byAddr.remove(prev.addr, key); }
  for (const [key, e] of created) { idx.utxos.set(key, e); idx.byAddr.add(e.addr, key); }
  for (const [addr, txid] of hist) addHistory(idx.history, addr, txid, h);
  idx.hashes[h] = hash;
  idx.blocks[h] = { hash, time: block.time, txs: block.tx.length };
  idx.undo.set(h, { spends, created: [...created].map(([key, e]) => [key, e.addr]), hist });
  idx.undo.delete(h - UNDO_DEPTH);
  idx.height = h;
}

/** Undo the tip block. Returns false (index untouched) when no undo data is kept for it. */
export function rollbackBlock(idx) {
  const h = idx.height;
  const u = idx.undo.get(h);
  if (h < 0 || !u) return false;
  for (const [key, addr] of u.created) { idx.utxos.delete(key); idx.byAddr.remove(addr, key); }
  for (const { key, prev } of u.spends) { idx.utxos.set(key, prev); idx.byAddr.add(prev.addr, key); }
  for (const [addr, txid] of u.hist) {
    const m = idx.history.get(addr);
    if (m?.get(txid) === h) { m.delete(txid); if (!m.size) idx.history.delete(addr); }
  }
  idx.undo.delete(h);
  idx.hashes.length = h; idx.blocks.length = h;
  idx.height = h - 1;
  return true;
}

/**
 * Walk back from our tip until our block at that height is the node's (hashAt(h) is the node's
 * hash at h, or null above its tip). Rolls back block by block; if undo data runs out, resets
 * so the caller resyncs from genesis. Returns the number of blocks undone (or 'reset').
 */
export async function rewindToCommonAncestor(idx, hashAt) {
  let undone = 0;
  while (idx.height >= 0 && idx.hashes[idx.height] !== (await hashAt(idx.height))) {
    if (!rollbackBlock(idx)) { resetIndex(idx); return 'reset'; }
    undone++;
  }
  return undone;
}
