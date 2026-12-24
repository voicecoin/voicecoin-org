// Request guards for the public gateway (api.voicecoin.org). Pure functions, no I/O,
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

/** Fixed-window per-key rate limiter. */
export function createRateLimiter({ limit = 120, windowMs = 60_000, now = Date.now } = {}) {
  const hits = new Map();
  return {
    /** Returns { ok, retryAfter } (retryAfter in seconds). */
    take(key) {
      const t = now();
      let e = hits.get(key);
      if (!e || t >= e.reset) { e = { count: 0, reset: t + windowMs }; hits.set(key, e); }
      e.count++;
      if (hits.size > 50_000) for (const [k, v] of hits) if (t >= v.reset) hits.delete(k);
      return e.count <= limit ? { ok: true, retryAfter: 0 } : { ok: false, retryAfter: Math.ceil((e.reset - t) / 1000) };
    },
  };
}

/** Client IP. X-Forwarded-For is trusted only behind our own proxy (VC_TRUST_PROXY=1). */
export function clientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff) return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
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
