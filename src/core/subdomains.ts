/**
 * D3 option B (testnet, no consensus change; Adam's 2LD review D3/D7, issue #7).
 *
 * On chain a subdomain dns:<sub>.<label>.voice is independent of its parent
 * once created: when dns:<label>.voice expires and is registered again, or is
 * sold, the old owner's subdomains stay valid. Resolvers (this wallet, the
 * gateway) therefore HIDE a subdomain that predates the parent's current
 * owner. The rule, exactly:
 *
 *   parent "owner since" = the block height of the oldest transaction in the
 *     unbroken run of the parent's name operations, counted back from its
 *     current output, whose output pays the same owner script as the current
 *     output, and never further back than the parent's latest
 *     name_firstupdate. (A renewal or value change by the same owner keeps the
 *     run; a transfer to another script starts a new run at the transfer; a
 *     re-registration after expiry starts a new run at its name_firstupdate.)
 *   sub "registered" = the block height of the subdomain's latest
 *     name_firstupdate (its own renewals and transfers do not change it).
 *
 *   A subdomain is LIVE only if its parent exists, is not expired, and
 *     registered > ownerSince, or
 *     registered == ownerSince and its name_firstupdate spends a plain coin
 *       paying the parent's current owner script (the consensus proof coin,
 *       src/names/main.cpp CheckSubdomainParentProof: same block, so the
 *       proof tells which owner signed).
 *   Otherwise it is hidden: 'stale' (older than the parent's owner),
 *   'parent-expired' or 'parent-missing'. A mempool tx counts as height +inf.
 *
 * This file has no imports on purpose: the gateway (voicecoin-org
 * server/subdomains.mjs) ports it line for line and a parity test runs both
 * over the same cases (tests/subdomains.test.ts here, tests/unit there).
 */

/** A transaction as the resolver needs it. Scripts are full scriptPubKeys, lower-case hex. */
export interface ChainTx {
  /** Block height, or null while in the mempool. */
  height: number | null;
  /** Inputs; a coinbase input has no txid. */
  vin: { txid?: string; vout?: number }[];
  /** scriptPubKey hex of every output, in order. */
  vout: string[];
}
export type TxLookup = (txid: string) => Promise<ChainTx>;

export type NameOpKind = 'name_new' | 'name_firstupdate' | 'name_update';

export interface NameOutput {
  op: NameOpKind;
  /** The name (UTF-8), absent for name_new. */
  name?: string;
  /** Address part of the script (name prefix stripped), hex. */
  owner: string;
}

export interface NameStep {
  txid: string;
  vout: number;
  height: number | null;
  op: 'name_firstupdate' | 'name_update';
  owner: string;
}

export type SubdomainStatus = 'live' | 'stale' | 'parent-expired' | 'parent-missing';

export interface SubdomainCheck {
  name: string;
  parent: string;
  status: SubdomainStatus;
  /** Height of the subdomain's latest name_firstupdate (null: mempool). */
  registered: number | null;
  /** Height the parent's current owner took it (null: mempool, or no live parent). */
  parentOwnerSince: number | null;
  /** Address part of the parent's current owner script, hex ('' when there is no parent). */
  parentOwner: string;
}

/** Minimal view of a name record (wallet NameRecord or gateway JSON). */
export interface NameHead {
  txid: string;
  vout: number;
  expired: boolean;
}

/** Walks at most this many name operations back; past it the name is treated as stale (fail closed). */
export const MAX_NAME_STEPS = 1000;

const OP_PUSHDATA1 = 0x4c;
const OP_PUSHDATA2 = 0x4d;
const OP_PUSHDATA4 = 0x4e;
const OP_NOP = 0x61;
const OP_DROP = 0x75;
const OP_2DROP = 0x6d;
const NAME_OPS: Record<number, NameOpKind> = { 0x51: 'name_new', 0x52: 'name_firstupdate', 0x53: 'name_update' };
const NAME_ARGS: Record<NameOpKind, number> = { name_new: 1, name_firstupdate: 3, name_update: 2 };

function hexByte(h: string, i: number): number {
  const b = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  if (Number.isNaN(b)) throw new Error('bad hex');
  return b;
}

/** Reads one opcode at byte `i`; returns the next position and the pushed data (hex) if it is a push. */
function readOp(h: string, i: number): { next: number; op: number; data?: string } {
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

function utf8(hex: string): string {
  const b = new Uint8Array(hex.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = hexByte(hex, i);
  return new TextDecoder().decode(b);
}

/** Parses a Namecoin name script (hex). Null for a plain script or a malformed name prefix. */
export function parseNameOutput(scriptHex: string): NameOutput | null {
  const h = scriptHex.toLowerCase();
  if (h.length < 2 || h.length % 2) return null;
  const kind = NAME_OPS[hexByte(h, 0)];
  if (!kind) return null;
  try {
    const args: string[] = [];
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

/**
 * The name's operations from its current output back, newest first. Stops at
 * the latest name_firstupdate, or earlier when `stop(step)` returns true for
 * an older step given the newest one (that step is not included). Throws past MAX_NAME_STEPS.
 */
export async function nameSteps(name: string, head: { txid: string; vout: number }, get: TxLookup, stop?: (s: NameStep, newest: NameStep) => boolean): Promise<NameStep[]> {
  const steps: NameStep[] = [];
  let cur = { txid: head.txid, vout: head.vout };
  for (;;) {
    if (steps.length >= MAX_NAME_STEPS) throw new Error(`${name}: more than ${MAX_NAME_STEPS} name operations`);
    const tx = await get(cur.txid);
    const out = parseNameOutput(tx.vout[cur.vout] ?? '');
    if (!out || out.op === 'name_new' || out.name !== name) throw new Error(`${cur.txid}:${cur.vout} is not an output of ${name}`);
    const step: NameStep = { txid: cur.txid, vout: cur.vout, height: tx.height, op: out.op, owner: out.owner };
    if (stop && steps.length > 0 && stop(step, steps[0])) return steps;
    steps.push(step);
    if (out.op === 'name_firstupdate') return steps;
    let prev: { txid: string; vout: number } | null = null;
    for (const i of tx.vin) {
      if (i.txid === undefined || i.vout === undefined) continue;
      const p = parseNameOutput((await get(i.txid)).vout[i.vout] ?? '');
      if (p && p.op !== 'name_new' && p.name === name) { prev = { txid: i.txid, vout: i.vout }; break; }
    }
    if (!prev) throw new Error(`${cur.txid}: name_update of ${name} without its previous output`);
    cur = prev;
  }
}

/** Height the parent's current owner took it (oldest step of the current owner's run), and that owner. */
export async function parentOwnerSince(parent: string, head: { txid: string; vout: number }, get: TxLookup): Promise<{ height: number | null; owner: string }> {
  const steps = await nameSteps(parent, head, get, (s, top) => s.owner !== top.owner);
  return { height: steps[steps.length - 1].height, owner: steps[0].owner };
}

const h = (x: number | null): number => (x === null ? Infinity : x);

/** The parent domain of a dns: subdomain ("dns:mail.bob.voice" -> "dns:bob.voice"), or null for a top-level name. */
export function parentOf(name: string): string | null {
  const m = /^dns:[^.]+\.([^.]+\.voice)$/.exec(name);
  return m ? `dns:${m[1]}` : null;
}

/**
 * Applies the D3-B rule to subdomain `name` (record `sub`) given the parent's
 * record (null if it never existed).
 */
export async function checkSubdomain(name: string, sub: NameHead, parentRec: NameHead | null, get: TxLookup): Promise<SubdomainCheck> {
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

/** Text for a hidden subdomain, shared by the wallet and the site. */
export function hiddenReason(c: Pick<SubdomainCheck, 'status' | 'parent'>): string {
  const p = c.parent.replace(/^dns:/, '');
  switch (c.status) {
    case 'stale': return `Created before the current holder of ${p} took it. Hidden: it is not controlled by the holder of ${p}.`;
    case 'parent-expired': return `${p} has expired. Hidden until ${p} is active again.`;
    case 'parent-missing': return `${p} was never registered. Hidden.`;
    default: return '';
  }
}

/** Memoises a TxLookup (one resolution fetches the same transactions several times). */
export function cachedLookup(get: TxLookup): TxLookup {
  const m = new Map<string, Promise<ChainTx>>();
  return (txid) => {
    let p = m.get(txid);
    if (!p) { p = get(txid); m.set(txid, p); p.catch(() => m.delete(txid)); }
    return p;
  };
}
