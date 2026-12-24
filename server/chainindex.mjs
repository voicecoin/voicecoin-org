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
    utxos: new Map(), // "txid:vout" -> { script, addr, value, height }
    byAddr: createScriptIndex(), // addr -> Set("txid:vout") of confirmed utxos
    history: new Map(), // addr -> Map(txid -> height)
    mempool: { outs: new Map(), byAddr: createScriptIndex(), spent: new Set(), history: new Map() },
    ready: false,
  };
}

export function resetIndex(idx) {
  idx.height = -1; idx.hashes = []; idx.blocks = []; idx.utxos.clear(); idx.byAddr.clear(); idx.history.clear();
}

export function addHistory(map, addr, txid, height) {
  let m = map.get(addr);
  if (!m) map.set(addr, (m = new Map()));
  m.set(txid, height);
}

/** One output -> index entry, or null for nulldata. Never throws on odd scripts. */
export function outputEntry(out, height) {
  if (out?.scriptPubKey?.type === 'nulldata') return null;
  const script = String(out?.scriptPubKey?.hex ?? '');
  return { script, addr: addressPart(script), value: toBase(out.value), height };
}

/**
 * Apply block `h` (getblock verbosity 2) atomically. Phase 1 computes every change against
 * the current index plus this block's own outputs and may throw; the index is untouched then.
 * Phase 2 only does Map/Set writes. Applying the same height twice is refused.
 */
export function applyBlock(idx, block, h, hash) {
  if (h !== idx.height + 1) throw new Error(`applyBlock: expected height ${idx.height + 1}, got ${h}`);
  const created = new Map(); // key -> entry, created in this block and still unspent
  const spends = []; // { key, prev } of confirmed utxos spent in this block
  const hist = []; // [addr, txid]
  for (const tx of block.tx) {
    for (const vin of tx.vin) {
      if (vin.coinbase) continue;
      const key = `${vin.txid}:${vin.vout}`;
      const own = created.get(key);
      if (own) { created.delete(key); hist.push([own.addr, tx.txid]); continue; }
      const prev = idx.utxos.get(key);
      if (prev && !spends.some((s) => s.key === key)) { spends.push({ key, prev }); hist.push([prev.addr, tx.txid]); }
    }
    for (const out of tx.vout) {
      const e = outputEntry(out, h);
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
  idx.height = h;
}
