// In-memory lookups for the gateway index. Pure data structures, no I/O, unit tested in
// tests/unit/gateway-index.test.ts.

/** Script (address part) -> set of "txid:vout" outpoints, so a balance query touches only its own coins. */
export function createScriptIndex() {
  const m = new Map();
  return {
    add(addr, key) { let s = m.get(addr); if (!s) m.set(addr, (s = new Set())); s.add(key); },
    remove(addr, key) { const s = m.get(addr); if (!s) return; s.delete(key); if (!s.size) m.delete(addr); },
    keys(addr) { return m.get(addr) ?? EMPTY; },
    clear() { m.clear(); },
    get size() { return m.size; },
  };
}
const EMPTY = new Set();

/** Longest script hex accepted in /api/script/* and /api/address-script/* (bounds per-request work). */
export const SCRIPT_HEX_MAX = 10_000;

export const BLOCKS_DEFAULT = 10;
export const BLOCKS_MAX = 20;

/** ?limit= for /api/blocks, clamped to 1..BLOCKS_MAX (the explorer asks for 15). */
export function blocksLimit(raw) {
  const n = Math.floor(Number(raw ?? BLOCKS_DEFAULT));
  if (!Number.isFinite(n)) return BLOCKS_DEFAULT;
  return Math.min(Math.max(n, 1), BLOCKS_MAX);
}

/** Latest blocks served from the index (no node RPC). meta[h] = { hash, time, txs }. */
export function latestBlocks(meta, height, limit) {
  const out = [];
  for (let h = height; h >= 0 && out.length < limit; h--) {
    const b = meta[h];
    if (b) out.push({ height: h, hash: b.hash, time: b.time, txs: b.txs });
  }
  return out;
}
