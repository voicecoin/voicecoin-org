// Voicecoin gateway: a read-only JSON API over a voicecoind node for voicecoin.org.
//
// It serves the wallet's Backend contract (voicecoin-wallet docs/BACKEND.md) plus the
// read calls the site needs (names, VoiceID, explorer). The node's RPC is never exposed:
// only the whitelisted calls below are made, and the only write is sendrawtransaction of
// a transaction the browser already signed. Keys never reach this process.
//
// voicecoind has no address index, so the gateway keeps one in memory: it walks the chain
// from genesis, then follows new blocks and the mempool. That is fine for a young chain;
// a public deployment should move to ElectrumX (Namecoin fork) when the chain grows.
//
// Env: VC_RPC_URL (default http://127.0.0.1:18643), VC_RPC_USER, VC_RPC_PASSWORD or
// VC_RPC_COOKIE (path to .cookie), PORT (default 8787), HOST (default 127.0.0.1).
// Public: VC_ALLOWED_ORIGINS, VC_RATE_LIMIT (req/min/IP, default 120), VC_TRUST_PROXY=1.
// Regtest only (VC_ENABLE_REGTEST=1 and node on regtest): POST /api/regtest/faucet and /api/regtest/mine, using the node wallet.

import http from 'node:http';
import { readFileSync } from 'node:fs';
import { parseOrigins, corsHeaders, createRateLimiter, clientIp, rateKey, bodyLimit, regtestAllowed, preflight, createTtlCache, NodeUnavailable, errorResponse } from './guards.mjs';
import { createScriptIndex, SCRIPT_HEX_MAX, blocksLimit, latestBlocks } from './scriptindex.mjs';
import { toBase, createIndex, applyBlock, rewindToCommonAncestor, ParentMismatch, heightLookup, outputEntry, addHistory } from './chainindex.mjs';
import { checkSubdomain, parentOf, rpcTxLookup, subdomainRegexp } from './subdomains.mjs';

const RPC_URL = process.env.VC_RPC_URL || 'http://127.0.0.1:18643';
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const POLL_MS = Number(process.env.POLL_MS || 1500);
const COIN = 100_000_000n;
// Guards (deploy/README.md).
const ALLOWED_ORIGINS = parseOrigins(process.env.VC_ALLOWED_ORIGINS || '');
// Number of trusted proxy hops in front of the gateway (Caddy = 1). Unset/0 = ignore X-Forwarded-For.
const TRUST_HOPS = Number(process.env.VC_TRUST_PROXY || 0);
const limiter = createRateLimiter({ limit: Number(process.env.VC_RATE_LIMIT || 120), windowMs: 60_000, maxKeys: 100_000 });
setInterval(() => limiter.sweep(), 60_000).unref();

function rpcAuth() {
  if (process.env.VC_RPC_COOKIE) return readFileSync(process.env.VC_RPC_COOKIE, 'utf8').trim();
  return `${process.env.VC_RPC_USER || ''}:${process.env.VC_RPC_PASSWORD || ''}`;
}

let rpcId = 0;
async function rpc(method, params = [], wallet) {
  const url = wallet ? `${RPC_URL}/wallet/${encodeURIComponent(wallet)}` : RPC_URL;
  let res;
  try {
    res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(rpcAuth()).toString('base64') },
    body: JSON.stringify({ jsonrpc: '1.0', id: ++rpcId, method, params }),
    });
  } catch (e) {
    throw new NodeUnavailable(`node unreachable: ${e.cause?.code || e.message}`);
  }
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { throw new NodeUnavailable(`node: HTTP ${res.status} ${text.slice(0, 200)}`); }
  if (body.error) throw new RpcError(body.error.message, body.error.code);
  return body.result;
}
class RpcError extends Error { constructor(m, code) { super(m); this.rpcCode = code; } }

const idx = createIndex();

async function syncBlocks() {
  const tip = await rpc('getblockcount');
  const lookup = heightLookup((h) => rpc('getblockhash', [h]));
  const hashAt = async (h) => (h <= tip ? lookup(h) : null);
  // Reorg check: roll our tip back to the last block the node still has at that height.
  const r = await rewindToCommonAncestor(idx, hashAt);
  if (r) console.log(`[gateway] reorg: ${r === 'reset' ? 'undo data exhausted, rebuilding index' : `rolled back ${r} block(s)`}`);
  while (idx.height < tip) {
    const h = idx.height + 1;
    const hash = await rpc('getblockhash', [h]);
    const block = await rpc('getblock', [hash, 2]);
    try {
      applyBlock(idx, block, h, hash); // all-or-nothing, refuses a block whose parent is not ours
    } catch (e) {
      if (!(e instanceof ParentMismatch)) throw e;
      // The node reorged after our tip check: undo our stale blocks, next poll continues from the fork.
      // Only the node's 'Block height out of range' means the height is gone; any other error
      // (timeout, restart) propagates and the next poll retries, nothing is rolled back for it.
      const n = await rewindToCommonAncestor(idx, heightLookup((x) => rpc('getblockhash', [x])));
      console.log(`[gateway] reorg during sync at ${h}: ${n === 'reset' ? 'rebuilding index' : `rolled back ${n} block(s)`}`);
      return;
    }
  }
}

async function syncMempool() {
  const txids = await rpc('getrawmempool');
  const outs = new Map(), byAddr = createScriptIndex(), spent = new Set(), history = new Map();
  const txs = [];
  for (const txid of txids) {
    try { txs.push(await rpc('getrawtransaction', [txid, 1])); } catch { /* left the mempool */ }
  }
  for (const tx of txs) for (const out of tx.vout) {
    const e = outputEntry(out, null);
    if (!e) continue;
    const key = `${tx.txid}:${out.n}`;
    outs.set(key, e);
    byAddr.add(e.addr, key);
    addHistory(history, e.addr, tx.txid, null);
  }
  for (const tx of txs) for (const vin of tx.vin) {
    const key = `${vin.txid}:${vin.vout}`;
    spent.add(key);
    const prev = idx.utxos.get(key) || outs.get(key);
    if (prev) addHistory(history, prev.addr, tx.txid, null);
  }
  idx.mempool = { outs, byAddr, spent, history };
}

let syncing = false;
let lastSyncOk = false;
async function sync() {
  if (syncing) return;
  syncing = true;
  try {
    await syncBlocks();
    await syncMempool();
    lastSyncOk = true;
    if (!idx.ready) { idx.ready = true; console.log(`[gateway] index ready at height ${idx.height}`); }
  } catch (e) {
    lastSyncOk = false;
    console.error('[gateway] sync failed:', e.message);
  } finally {
    syncing = false;
  }
}

/* ---------- API ---------- */

const HEX = /^[0-9a-f]*$/;
const TXID = /^[0-9a-f]{64}$/;

function utxosOf(addr) {
  const list = [];
  // Only this script's outpoints (per-script index), not a scan of the whole UTXO set.
  const keys = [...idx.byAddr.keys(addr), ...idx.mempool.byAddr.keys(addr)];
  for (const key of keys) {
    const u = idx.utxos.get(key) || idx.mempool.outs.get(key);
    if (!u || idx.mempool.spent.has(key)) continue;
    const [txid, vout] = key.split(':');
    list.push({ txid, vout: Number(vout), value: u.value.toString(), script: u.script, height: u.height });
  }
  return list;
}

function historyOf(addr) {
  const merged = new Map(idx.history.get(addr) || []);
  for (const [txid, h] of idx.mempool.history.get(addr) || []) if (!merged.has(txid)) merged.set(txid, h);
  return [...merged].map(([txid, height]) => ({ txid, height }));
}

async function nameRecord(name) {
  let r;
  try {
    r = await rpc('name_show', [name, { valueEncoding: 'hex', allowExpired: true }]);
  } catch (e) {
    if (/never existed|not found/i.test(e.message)) return null;
    throw e;
  }
  const u = idx.utxos.get(`${r.txid}:${r.vout}`) || idx.mempool.outs.get(`${r.txid}:${r.vout}`);
  let script = u?.script;
  if (!script) script = (await rpc('getrawtransaction', [r.txid, 1])).vout[r.vout].scriptPubKey.hex;
  return {
    name: r.name, value: r.value, txid: r.txid, vout: r.vout, height: r.height, script,
    expired: !!r.expired, expiresIn: r.expires_in ?? null, address: r.address ?? null,
  };
}

// D3 option B (server/subdomains.mjs): the verdict a resolver must apply to a subdomain.
// Never throws: a check that cannot run is { status: 'unknown', error } and resolves nothing.
const blockHeights = new Map();
async function subdomainVerdict(rec, get = rpcTxLookup(rpc, blockHeights)) {
  const parent = parentOf(rec.name);
  if (!parent) return null;
  try {
    return await checkSubdomain(rec.name, rec, await nameRecord(parent), get);
  } catch (e) {
    return { name: rec.name, parent, status: 'unknown', error: e.message };
  }
}

// Never quote below what the node relays: Namecoin-derived nodes default to
// minrelaytxfee 0.001/kvB = 100 base units per vbyte, not Bitcoin's 1.
async function feeRate(target) {
  const net = await rpc('getnetworkinfo');
  const relay = (toBase(net.relayfee) + 999n) / 1000n;
  let est = 0n;
  try {
    const r = await rpc('estimatesmartfee', [target]);
    if (r.feerate) est = (toBase(r.feerate) + 999n) / 1000n;
  } catch { /* no estimate yet */ }
  const floor = relay + relay / 10n; // 10% headroom over the relay minimum
  return est > floor ? est : floor;
}

// Chain name: cached 30 s for /api/tip; the regtest gate always asks the node again, so a node
// restarted on another chain behind the same URL can never get faucet/mine calls.
const chainCache = createTtlCache(30_000);
async function chain({ fresh = false } = {}) {
  return (await chainCache.get(() => rpc('getblockchaininfo'), { fresh })).chain;
}

const routes = [
  ['GET', /^\/api\/tip$/, async () => ({ height: idx.height, hash: idx.hashes[idx.height] ?? null, chain: await chain() })],
  ['GET', new RegExp(`^/api/script/([0-9a-f]{1,${SCRIPT_HEX_MAX}})/utxos$`), async ([s]) => utxosOf(s)],
  ['GET', new RegExp(`^/api/script/([0-9a-f]{1,${SCRIPT_HEX_MAX}})/history$`), async ([s]) => historyOf(s)],
  ['GET', /^\/api\/tx\/([0-9a-f]{64})\/raw$/, async ([t]) => ({ hex: await rpc('getrawtransaction', [t, 0]) })],
  ['GET', /^\/api\/tx\/([0-9a-f]{64})$/, async ([t]) => rpc('getrawtransaction', [t, 1])],
  ['GET', /^\/api\/fee\/(\d{1,3})$/, async ([n]) => ({ rate: (await feeRate(Number(n))).toString() })],
  ['POST', /^\/api\/broadcast$/, async (_, body) => {
    if (typeof body?.hex !== 'string' || !HEX.test(body.hex) || body.hex.length > 400_000) throw new HttpError(400, 'hex required');
    const txid = await rpc('sendrawtransaction', [body.hex]);
    setTimeout(sync, 50);
    return { txid };
  }],
  ['GET', /^\/api\/name\/(.+)$/, async ([n]) => {
    const name = decodeURIComponent(n);
    if (name.length > 255) throw new HttpError(400, 'name too long');
    const r = await nameRecord(name);
    if (!r) throw new HttpError(404, 'name not found');
    // The raw chain record (wallets need it to manage the name) plus, for a subdomain, the
    // resolver verdict: anything but status 'live' must not be resolved.
    const subdomain = await subdomainVerdict(r);
    return subdomain ? { ...r, subdomain } : r;
  }],
  ['GET', /^\/api\/names\/subs\/(.+)$/, async ([n]) => {
    // Subdomains of a parent, for the registrar warning (D3/D7). Expired ones are left out.
    const parent = decodeURIComponent(n);
    const re = parent.length <= 255 ? subdomainRegexp(parent) : null;
    if (!re) throw new HttpError(400, 'parent must be dns:<label>.voice');
    const list = await rpc('name_scan', ['', 500, { prefix: 'dns:', regexp: re, valueEncoding: 'hex' }]);
    const get = rpcTxLookup(rpc, blockHeights);
    const out = [];
    for (const x of list.filter((x) => !x.expired).slice(0, 100)) {
      const r = await nameRecord(x.name);
      if (r) out.push({ ...r, subdomain: await subdomainVerdict(r, get) });
    }
    return out;
  }],
  ['GET', /^\/api\/names\/recent$/, async () => {
    const list = await rpc('name_scan', ['', 500, { prefix: 'dns:' }]);
    const recent = list.filter((n) => !n.expired).sort((a, b) => b.height - a.height).slice(0, 20);
    const out = [];
    for (const n of recent) {
      // Hidden subdomains (D3-B) are not listed as names.
      if (parentOf(n.name)) {
        const r = await nameRecord(n.name);
        if (!r || (await subdomainVerdict(r))?.status !== 'live') continue;
      }
      out.push({ name: n.name, height: n.height, expiresIn: n.expires_in ?? null });
    }
    return out;
  }],
  ['GET', /^\/api\/voice\/resolve\/(.+)$/, async ([d]) => {
    const domain = decodeURIComponent(d);
    const name = 'dns:' + domain.replace(/^dns:/, '');
    if (parentOf(name)) {
      const r = await nameRecord(name);
      const v = r && await subdomainVerdict(r);
      if (v && v.status !== 'live') throw new HttpError(404, `${domain} is hidden by this resolver (${v.status})`);
    }
    return rpc('voice_resolve', [domain]);
  }],
  ['GET', /^\/api\/voice\/show\/([0-9a-f]{64})$/, async ([h]) => rpc('voice_show', [h])],
  ['GET', /^\/api\/voice\/verify\/([0-9a-f]{64})$/, async ([h]) => rpc('voice_verify', [h])],
  ['GET', /^\/api\/blocks$/, async (_, __, q) => {
    // Served from the index: no node RPC per request, at most BLOCKS_MAX rows.
    return latestBlocks(idx.blocks, idx.height, blocksLimit(q.get('limit') ?? undefined));
  }],
  ['GET', /^\/api\/block\/([0-9a-f]{64}|\d{1,9})$/, async ([id]) => {
    const hash = TXID.test(id) ? id : await rpc('getblockhash', [Number(id)]);
    const b = await rpc('getblock', [hash, 1]);
    return { height: b.height, hash: b.hash, time: b.time, prev: b.previousblockhash ?? null, next: b.nextblockhash ?? null, size: b.size, tx: b.tx };
  }],
  ['GET', new RegExp(`^/api/address-script/([0-9a-f]{1,${SCRIPT_HEX_MAX}})$`), async ([s]) => {
    const utxos = utxosOf(s);
    const balance = utxos.reduce((a, u) => a + BigInt(u.value), 0n);
    return { balance: balance.toString(), utxos, history: historyOf(s) };
  }],
  ['POST', /^\/api\/regtest\/faucet$/, async (_, body) => {
    if (!regtestAllowed(process.env, await chain({ fresh: true }))) throw new HttpError(403, 'faucet is regtest only');
    if (typeof body?.script !== 'string' || !HEX.test(body.script)) throw new HttpError(400, 'script required');
    const { address } = await rpc('decodescript', [body.script]);
    if (!address) throw new HttpError(400, 'not an address script');
    const txid = await rpc('sendtoaddress', [address, 10], process.env.VC_FAUCET_WALLET || '');
    setTimeout(sync, 50);
    return { txid, amount: (10n * COIN).toString() };
  }],
  ['POST', /^\/api\/regtest\/mine$/, async (_, body) => {
    if (!regtestAllowed(process.env, await chain({ fresh: true }))) throw new HttpError(403, 'mining endpoint is regtest only');
    const n = Math.min(Math.max(Number(body?.blocks || 1), 1), 200);
    const w = process.env.VC_FAUCET_WALLET || '';
    const addr = await rpc('getnewaddress', [], w);
    await rpc('generatetoaddress', [n, addr], w);
    await sync();
    return { height: idx.height };
  }],
];

class HttpError extends Error { constructor(status, m) { super(m); this.status = status; } }

function send(res, status, obj, extra = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...corsHeaders(res.req.headers.origin, ALLOWED_ORIGINS), ...extra });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') {
    const cors = corsHeaders(req.headers.origin, ALLOWED_ORIGINS);
    // A page from https://www.voicecoin.org calling this gateway on 127.0.0.1 is a private-network request;
    // Chromium asks for this header in the preflight.
    const pna = cors['access-control-allow-origin'] && req.headers['access-control-request-private-network'] === 'true' ? { 'access-control-allow-private-network': 'true' } : {};
    res.writeHead(cors['access-control-allow-origin'] ? 204 : 403, { ...cors, ...pna, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' });
    return res.end();
  }
  if (url.pathname === '/healthz') {
    const ok = idx.ready;
    return send(res, ok ? 200 : 503, { ok, height: idx.height, synced: lastSyncOk });
  }
  const rl = limiter.take(rateKey(clientIp(req, TRUST_HOPS)));
  if (!rl.ok) return send(res, 429, { error: 'rate limited' }, { 'retry-after': String(rl.retryAfter) });
  for (const [method, re, fn] of routes) {
    const m = url.pathname.match(re);
    if (!m || req.method !== method) continue;
    try {
      // Size first, readiness second: an oversized POST is 413 even while the node is down.
      // Declared size first (no read needed), then the streamed size (chunked bodies), then readiness.
      const pre = preflight({ method, pathname: url.pathname, contentLength: req.headers['content-length'], ready: true });
      if (pre) throw new HttpError(pre.status, pre.error);
      let raw = '';
      if (method === 'POST') {
        const max = bodyLimit(url.pathname);
        const chunks = []; let size = 0;
        for await (const c of req) { size += c.length; if (size > max) throw new HttpError(413, 'body too large'); chunks.push(c); }
        raw = Buffer.concat(chunks).toString('utf8');
      }
      const notReady = preflight({ method: 'GET', pathname: url.pathname, ready: idx.ready });
      if (notReady) throw new HttpError(notReady.status, notReady.error);
      let body;
      if (method === 'POST') {
        try { body = raw ? JSON.parse(raw) : {}; } catch { throw new HttpError(400, 'invalid JSON'); }
      }
      return send(res, 200, await fn(m.slice(1), body, url.searchParams));
    } catch (e) {
      const out = errorResponse(e);
      if (out.status >= 500) console.error('[gateway]', url.pathname, e.message);
      return send(res, out.status, out.body);
    }
  }
  send(res, 404, { error: 'not found' });
});

await sync();
setInterval(sync, POLL_MS);
server.listen(PORT, HOST, () => console.log(`[gateway] listening on http://${HOST}:${PORT} -> ${RPC_URL}`));
