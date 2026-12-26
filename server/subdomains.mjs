// D3 option B for the gateway: hide a subdomain that predates the parent's current owner.
//
// Line-for-line port of the wallet's src/core/subdomains.ts (vendored from voicecoin-wallet).
// The rule is documented there; tests/unit/subdomains-parity.test.ts runs both over the
// wallet's vectors (tests/unit/fixtures/subdomains.json) and must agree. Change both together.
//
//   parent ownerSince = height of the oldest tx in the unbroken run of the parent's name ops
//     (counted back from its current output) that pay the current owner script, never further
//     back than the latest name_firstupdate.
//   sub registered   = height of the subdomain's latest name_firstupdate.
//   live iff parent exists and is not expired and (registered > ownerSince, or equal and the
//     sub's firstupdate spends a plain coin paying the parent's current owner script).
//   Otherwise 'stale' | 'parent-expired' | 'parent-missing'. Mempool = height +inf.

export const MAX_NAME_STEPS = 1000;

const OP_PUSHDATA1 = 0x4c;
const OP_PUSHDATA2 = 0x4d;
const OP_PUSHDATA4 = 0x4e;
const OP_NOP = 0x61;
const OP_DROP = 0x75;
const OP_2DROP = 0x6d;
const NAME_OPS = { 0x51: 'name_new', 0x52: 'name_firstupdate', 0x53: 'name_update' };
const NAME_ARGS = { name_new: 1, name_firstupdate: 3, name_update: 2 };

function hexByte(h, i) {
  const b = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  if (Number.isNaN(b)) throw new Error('bad hex');
  return b;
}

function readOp(h, i) {
  const n = h.length / 2;
  if (i >= n) throw new Error('script ends early');
  const op = hexByte(h, i);
  let len = -1;
  let at = i + 1;
  if (op === 0) len = 0;
  else if (op < OP_PUSHDATA1) len = op;
  else if (op === OP_PUSHDATA1) { len = hexByte(h, at); at += 1; }
  else if (op === OP_PUSHDATA2) { len = hexByte(h, at) | (hexByte(h, at + 1) << 8); at += 2; }
  else if (op === OP_PUSHDATA4) { len = hexByte(h, at) + (hexByte(h, at + 1) << 8) + (hexByte(h, at + 2) << 16) + hexByte(h, at + 3) * 2 ** 24; at += 4; }
  if (len < 0) return { next: i + 1, op };
  if (at + len > n) throw new Error('push past the end');
  return { next: at + len, op, data: h.slice(at * 2, (at + len) * 2) };
}

const utf8 = (hex) => new TextDecoder().decode(Buffer.from(hex, 'hex'));

/** Parses a Namecoin name script (hex): { op, name?, owner } or null. */
export function parseNameOutput(scriptHex) {
  const h = String(scriptHex).toLowerCase();
  if (h.length < 2 || h.length % 2) return null;
  const kind = NAME_OPS[hexByte(h, 0)];
  if (!kind) return null;
  try {
    const args = [];
    let i = 1;
    for (;;) {
      const o = readOp(h, i);
      i = o.next;
      if (o.op === OP_DROP || o.op === OP_2DROP || o.op === OP_NOP) break;
      if (o.data === undefined) return null;
      args.push(o.data);
    }
    let start = i;
    while (start < h.length / 2) {
      const o = readOp(h, start);
      if (o.op !== OP_DROP && o.op !== OP_2DROP && o.op !== OP_NOP) break;
      start = o.next;
    }
    if (args.length !== NAME_ARGS[kind]) return null;
    const owner = h.slice(start * 2);
    return kind === 'name_new' ? { op: kind, owner } : { op: kind, name: utf8(args[0]), owner };
  } catch {
    return null;
  }
}

/** The name's operations from its current output back, newest first (see the wallet). */
export async function nameSteps(name, head, get, stop) {
  const steps = [];
  let cur = { txid: head.txid, vout: head.vout };
  for (;;) {
    if (steps.length >= MAX_NAME_STEPS) throw new Error(`${name}: more than ${MAX_NAME_STEPS} name operations`);
    const tx = await get(cur.txid);
    const out = parseNameOutput(tx.vout[cur.vout] ?? '');
    if (!out || out.op === 'name_new' || out.name !== name) throw new Error(`${cur.txid}:${cur.vout} is not an output of ${name}`);
    const step = { txid: cur.txid, vout: cur.vout, height: tx.height, op: out.op, owner: out.owner };
    if (stop && steps.length > 0 && stop(step, steps[0])) return steps;
    steps.push(step);
    if (out.op === 'name_firstupdate') return steps;
    let prev = null;
    for (const i of tx.vin) {
      if (i.txid === undefined || i.vout === undefined) continue;
      const p = parseNameOutput((await get(i.txid)).vout[i.vout] ?? '');
      if (p && p.op !== 'name_new' && p.name === name) { prev = { txid: i.txid, vout: i.vout }; break; }
    }
    if (!prev) throw new Error(`${cur.txid}: name_update of ${name} without its previous output`);
    cur = prev;
  }
}

export async function parentOwnerSince(parent, head, get) {
  const steps = await nameSteps(parent, head, get, (s, top) => s.owner !== top.owner);
  return { height: steps[steps.length - 1].height, owner: steps[0].owner };
}

const h = (x) => (x === null ? Infinity : x);

export function parentOf(name) {
  const m = /^dns:[^.]+\.([^.]+\.voice)$/.exec(name);
  return m ? `dns:${m[1]}` : null;
}

/** D3-B verdict for subdomain `name`: { name, parent, status, registered, parentOwnerSince, parentOwner }. */
export async function checkSubdomain(name, sub, parentRec, get) {
  const parent = parentOf(name);
  if (!parent) throw new Error(`${name} is not a subdomain`);
  const steps = await nameSteps(name, sub, get);
  const first = steps[steps.length - 1];
  const base = { name, parent, registered: first.height };
  if (!parentRec) return { ...base, status: 'parent-missing', parentOwnerSince: null, parentOwner: '' };
  const since = await parentOwnerSince(parent, parentRec, get);
  const res = { ...base, parentOwnerSince: since.height, parentOwner: since.owner };
  if (parentRec.expired) return { ...res, status: 'parent-expired' };
  const reg = h(first.height);
  const own = h(since.height);
  if (reg > own) return { ...res, status: 'live' };
  if (reg < own) return { ...res, status: 'stale' };
  const tx = await get(first.txid);
  for (const i of tx.vin) {
    if (i.txid === undefined || i.vout === undefined) continue;
    const s = ((await get(i.txid)).vout[i.vout] ?? '').toLowerCase();
    if (!parseNameOutput(s) && s === since.owner) return { ...res, status: 'live' };
  }
  return { ...res, status: 'stale' };
}

export function cachedLookup(get) {
  const m = new Map();
  return (txid) => {
    let p = m.get(txid);
    if (!p) { p = get(txid); m.set(txid, p); p.catch(() => m.delete(txid)); }
    return p;
  };
}

/**
 * TxLookup over the node's RPC: getrawtransaction verbose (needs -txindex, like the rest of
 * the gateway) and the block height of its blockhash. `rpc(method, params)`.
 */
export function rpcTxLookup(rpc, heightCache = new Map()) {
  const heightOf = async (hash) => {
    if (!heightCache.has(hash)) heightCache.set(hash, (await rpc('getblockheader', [hash])).height);
    return heightCache.get(hash);
  };
  return cachedLookup(async (txid) => {
    const t = await rpc('getrawtransaction', [txid, 1]);
    return {
      height: t.blockhash ? await heightOf(t.blockhash) : null,
      vin: t.vin.map((i) => (i.coinbase !== undefined ? {} : { txid: i.txid, vout: i.vout })),
      vout: t.vout.map((o) => o.scriptPubKey.hex),
    };
  });
}

/** Regexp for name_scan: every dns:<sub>.<label>.voice of parent dns:<label>.voice. */
export function subdomainRegexp(parent) {
  const m = /^dns:([a-z0-9-]+)\.voice$/.exec(parent);
  if (!m) return null;
  return `^dns:[a-z0-9-]+\\.${m[1]}\\.voice$`;
}
