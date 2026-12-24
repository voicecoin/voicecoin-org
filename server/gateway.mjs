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
import { parseOrigins, corsHeaders, createRateLimiter, clientIp, bodyLimit, regtestAllowed, preflight } from './guards.mjs';
import { createScriptIndex, SCRIPT_HEX_MAX, blocksLimit, latestBlocks } from './scriptindex.mjs';

const RPC_URL = process.env.VC_RPC_URL || 'http://127.0.0.1:18643';
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const POLL_MS = Number(process.env.POLL_MS || 1500);
const COIN = 100_000_000n;
// Public-deployment guards (deploy/README.md).
const ALLOWED_ORIGINS = parseOrigins(process.env.VC_ALLOWED_ORIGINS || '');
const TRUST_PROXY = process.env.VC_TRUST_PROXY === '1';
const limiter = createRateLimiter({ limit: Number(process.env.VC_RATE_LIMIT || 120), windowMs: 60_000 });

function rpcAuth() {
  if (process.env.VC_RPC_COOKIE) return readFileSync(process.env.VC_RPC_COOKIE, 'utf8').trim();
  return `${process.env.VC_RPC_USER || ''}:${process.env.VC_RPC_PASSWORD || ''}`;
}

let rpcId = 0;
async function rpc(method, params = [], wallet) {
  const url = wallet ? `${RPC_URL}/wallet/${encodeURIComponent(wallet)}` : RPC_URL;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(rpcAuth()).toString('base64') },
    body: JSON.stringify({ jsonrpc: '1.0', id: ++rpcId, method, params }),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { throw new RpcError(`node: HTTP ${res.status} ${text.slice(0, 200)}`, -32700); }
  if (body.error) throw new RpcError(body.error.message, body.error.code);
  return body.result;
}
class RpcError extends Error { constructor(m, code) { super(m); this.code = code; } }

// Coin amounts arrive as JSON numbers with 8 decimals; convert through the decimal string so
// no float rounding reaches the base units. The supply (2.1e18) is above 2^53.
function toBase(amount) {
  const s = typeof amount === 'number' ? amount.toFixed(8) : String(amount);
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace('-', '').split('.');
  const v = BigInt(i) * COIN + BigInt((f + '00000000').slice(0, 8));
  return neg ? -v : v;
}

/* ---------- name scripts ---------- */

// OP_NAME_NEW = OP_1, OP_NAME_FIRSTUPDATE = OP_2, OP_NAME_UPDATE = OP_3 (Namecoin).
const OP_2DROP = 0x6d, OP_DROP = 0x75;
function readPush(b, i) {
  const op = b[i];
  if (op === undefined) return null;
  let len, start;
  if (op === 0) { len = 0; start = i + 1; }
  else if (op <= 75) { len = op; start = i + 1; }
  else if (op === 0x4c) { len = b[i + 1]; start = i + 2; }
  else if (op === 0x4d) { len = b[i + 1] | (b[i + 2] << 8); start = i + 3; }
  else if (op === 0x4e) { len = b.readUInt32LE(i + 1); start = i + 5; }
  else return null;
  if (len === undefined || start + len > b.length) return null;
  return { data: b.subarray(start, start + len), next: start + len };
}
/** The address part of a script: the script itself, or what follows a name prefix. */
function addressPart(hex) {
  const b = Buffer.from(hex, 'hex');
  const op = b[0];
  const pushes = op === 0x51 ? 1 : op === 0x52 ? 3 : op === 0x53 ? 2 : 0;
  if (!pushes) return hex;
  let i = 1;
  for (let k = 0; k < pushes; k++) { const p = readPush(b, i); if (!p) return hex; i = p.next; }
  const tail = op === 0x51 ? [OP_2DROP] : op === 0x52 ? [OP_2DROP, OP_2DROP] : [OP_2DROP, OP_DROP];
  for (const t of tail) { if (b[i] !== t) return hex; i++; }
  return b.subarray(i).toString('hex');
}

/* ---------- index ---------- */

const idx = {
  height: -1,
  hashes: [], // height -> block hash
  utxos: new Map(), // "txid:vout" -> { script, addr, value, height }
  byAddr: createScriptIndex(), // addr -> Set("txid:vout") of confirmed utxos
  blocks: [], // height -> { hash, time, txs } for /api/blocks without RPC
  history: new Map(), // addr -> Map(txid -> height)
  mempool: { outs: new Map(), byAddr: createScriptIndex(), spent: new Set(), history: new Map() },
  ready: false,
};

function addHistory(map, addr, txid, height) {
  let m = map.get(addr);
  if (!m) map.set(addr, (m = new Map()));
  m.set(txid, height);
}

function indexTx(tx, height) {
  for (const vin of tx.vin) {
    if (vin.coinbase) continue;
    const key = `${vin.txid}:${vin.vout}`;
    const prev = idx.utxos.get(key);
    if (prev) { idx.utxos.delete(key); idx.byAddr.remove(prev.addr, key); addHistory(idx.history, prev.addr, tx.txid, height); }
  }
  for (const out of tx.vout) {
    const script = out.scriptPubKey.hex;
    if (out.scriptPubKey.type === 'nulldata') continue;
    const addr = addressPart(script);
    const key = `${tx.txid}:${out.n}`;
    idx.utxos.set(key, { script, addr, value: toBase(out.value), height });
    idx.byAddr.add(addr, key);
    addHistory(idx.history, addr, tx.txid, height);
  }
}

function resetIndex() {
  idx.height = -1; idx.hashes = []; idx.blocks = []; idx.utxos.clear(); idx.byAddr.clear(); idx.history.clear();
}

async function syncBlocks() {
  const tip = await rpc('getblockcount');
  // Reorg check: if our tip is no longer on the main chain, rebuild (fine for a small chain).
  if (idx.height >= 0) {
    const ours = idx.hashes[idx.height];
    const theirs = idx.height <= tip ? await rpc('getblockhash', [idx.height]) : null;
    if (ours !== theirs) { console.log(`[gateway] reorg at ${idx.height}, rebuilding index`); resetIndex(); }
  }
  while (idx.height < tip) {
    const h = idx.height + 1;
    const hash = await rpc('getblockhash', [h]);
    const block = await rpc('getblock', [hash, 2]);
    for (const tx of block.tx) indexTx(tx, h);
    idx.hashes[h] = hash;
    idx.blocks[h] = { hash, time: block.time, txs: block.tx.length };
    idx.height = h;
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
    if (out.scriptPubKey.type === 'nulldata') continue;
    const addr = addressPart(out.scriptPubKey.hex);
    const key = `${tx.txid}:${out.n}`;
    outs.set(key, { script: out.scriptPubKey.hex, addr, value: toBase(out.value), height: null });
    byAddr.add(addr, key);
    addHistory(history, addr, tx.txid, null);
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

let chainInfo = null;
async function chain() {
  if (!chainInfo) chainInfo = await rpc('getblockchaininfo');
  return chainInfo.chain;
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
    return r;
  }],
  ['GET', /^\/api\/names\/recent$/, async () => {
    const list = await rpc('name_scan', ['', 500, { prefix: 'dns:' }]);
    return list.filter((n) => !n.expired).sort((a, b) => b.height - a.height).slice(0, 20)
      .map((n) => ({ name: n.name, height: n.height, expiresIn: n.expires_in ?? null }));
  }],
  ['GET', /^\/api\/voice\/resolve\/(.+)$/, async ([d]) => rpc('voice_resolve', [decodeURIComponent(d)])],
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
    if (!regtestAllowed(process.env, await chain())) throw new HttpError(403, 'faucet is regtest only');
    if (typeof body?.script !== 'string' || !HEX.test(body.script)) throw new HttpError(400, 'script required');
    const { address } = await rpc('decodescript', [body.script]);
    if (!address) throw new HttpError(400, 'not an address script');
    const txid = await rpc('sendtoaddress', [address, 10], process.env.VC_FAUCET_WALLET || '');
    setTimeout(sync, 50);
    return { txid, amount: (10n * COIN).toString() };
  }],
  ['POST', /^\/api\/regtest\/mine$/, async (_, body) => {
    if (!regtestAllowed(process.env, await chain())) throw new HttpError(403, 'mining endpoint is regtest only');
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
    res.writeHead(cors['access-control-allow-origin'] ? 204 : 403, { ...cors, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' });
    return res.end();
  }
  if (url.pathname === '/healthz') {
    const ok = idx.ready;
    return send(res, ok ? 200 : 503, { ok, height: idx.height, synced: lastSyncOk });
  }
  const rl = limiter.take(clientIp(req, TRUST_PROXY));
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
      if (e instanceof HttpError) return send(res, e.status, { error: e.message });
      if (e instanceof RpcError) return send(res, 400, { error: e.message, code: e.code });
      console.error('[gateway]', e);
      return send(res, 500, { error: 'internal error' });
    }
  }
  send(res, 404, { error: 'not found' });
});

await sync();
setInterval(sync, POLL_MS);
server.listen(PORT, HOST, () => console.log(`[gateway] listening on http://${HOST}:${PORT} -> ${RPC_URL}`));
