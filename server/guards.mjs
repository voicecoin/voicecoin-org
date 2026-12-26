// Request guards for the self-hosted gateway (runs next to the user's own node). Pure functions, no I/O,
// so they can be unit tested without a node (tests/unit/gateway-guards.test.ts).

/** Parse VC_ALLOWED_ORIGINS ("https://a,https://b"). Empty -> no cross-origin access. */
export function parseOrigins(env = '') {
  return new Set(env.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean));
}

/** CORS headers for a request Origin: echo it only when it is on the allow-list. */
export function corsHeaders(origin, allowed) {
  if (!origin || !allowed.has(origin)) return {};
  return { 'access-control-allow-origin': origin, vary: 'Origin' };
}

/**
 * Fixed-window per-key rate limiter with bounded memory: at most `maxKeys` live keys; when
 * full, the oldest key (Map insertion order) is evicted. Expired keys go in sweep(), which the
 * gateway runs on a timer, never per request.
 */
export function createRateLimiter({ limit = 120, windowMs = 60_000, maxKeys = 100_000, now = Date.now } = {}) {
  const hits = new Map();
  return {
    /** Returns { ok, retryAfter } (retryAfter in seconds). */
    take(key) {
      const t = now();
      let e = hits.get(key);
      if (e && t >= e.reset) { hits.delete(key); e = undefined; }
      if (!e) {
        if (hits.size >= maxKeys) hits.delete(hits.keys().next().value);
        e = { count: 0, reset: t + windowMs };
        hits.set(key, e);
      }
      e.count++;
      return e.count <= limit ? { ok: true, retryAfter: 0 } : { ok: false, retryAfter: Math.ceil((e.reset - t) / 1000) };
    },
    sweep() { const t = now(); for (const [k, v] of hits) if (t >= v.reset) hits.delete(k); },
    get size() { return hits.size; },
  };
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Client IP. X-Forwarded-For is read only when VC_TRUST_PROXY=<hops> (>= 1) is set AND the
 * TCP peer is our local proxy (loopback). Each trusted proxy appends the address it saw, so
 * the client is the entry `hops` places from the right; entries to its left are whatever the
 * client sent and are ignored. Too few entries -> the peer address.
 */
export function clientIp(req, hops) {
  const peer = req.socket?.remoteAddress || 'unknown';
  const n = Number(hops) || 0;
  if (n < 1 || !LOOPBACK.has(peer)) return peer;
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff !== 'string' || !xff) return peer;
  const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length >= n ? parts[parts.length - n] : peer;
}

/** Rate-limit key: IPv4 as is, IPv6 by its /64 (one host gets a whole /64). */
export function rateKey(ip) {
  if (!ip.includes(':') || ip.startsWith('::ffff:')) return ip.replace(/^::ffff:/, '');
  const [head, tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return full.slice(0, 4).map((g) => parseInt(g || '0', 16).toString(16)).join(':') + '::/64';
}

export const BROADCAST_MAX_BYTES = 400_000;
export const BODY_MAX_BYTES = 16_000;

/** Body size limit per route: 400 kB for /api/broadcast, 16 kB for any other POST. */
export function bodyLimit(pathname) {
  return pathname === '/api/broadcast' ? BROADCAST_MAX_BYTES : BODY_MAX_BYTES;
}

/** Regtest routes run only when the operator opts in AND the node reports regtest. */
export function regtestAllowed(env, chain) {
  return env.VC_ENABLE_REGTEST === '1' && chain === 'regtest';
}

/**
 * Checks that need no node, run before anything else so the answer does not depend on
 * whether the index is up: an oversized POST gets 413 even while the node is down.
 * Returns { status, error } to reject, or null to go on.
 */
export function preflight({ method, pathname, contentLength, ready }) {
  if (method === 'POST' && Number(contentLength || 0) > bodyLimit(pathname)) return { status: 413, error: 'body too large' };
  if (!ready && !pathname.startsWith('/api/tip')) return { status: 503, error: 'index is starting' };
  return null;
}

/** Value cache with a TTL. get(load, { fresh: true }) always reloads (used by the regtest gate). */
export function createTtlCache(ttlMs, now = Date.now) {
  let v, at = -Infinity;
  return {
    async get(load, { fresh = false } = {}) {
      if (fresh || now() - at >= ttlMs) { v = await load(); at = now(); }
      return v;
    },
  };
}

/** Node trouble (unreachable, non-JSON reply, auth page) -> fixed 502 text; details only go to the log. */
export class NodeUnavailable extends Error {}
export function errorResponse(e) {
  if (e?.status) return { status: e.status, body: { error: e.message } }; // HttpError
  if (e instanceof NodeUnavailable || e?.name === 'TypeError' && /fetch failed/.test(e.message)) return { status: 502, body: { error: 'node unavailable' } };
  if (e?.rpcCode !== undefined) return { status: 400, body: { error: String(e.message).slice(0, 300), code: e.rpcCode } }; // JSON-RPC reject reason
  return { status: 500, body: { error: 'internal error' } };
}
