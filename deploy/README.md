# Running the public gateway (api.voicecoin.org)

```
 browser (page from www.voicecoin.org, Vercel) --fetch, CORS--> api.voicecoin.org (Caddy, TLS) --> 127.0.0.1:8787 gateway --> voicecoind RPC (localhost only)
```

Ops (Satoshi) provides the host and the node; this guide is the rest.

1. Node: `voicecoind` synced, RPC bound to `127.0.0.1` only, cookie auth. Never open the RPC port.
2. Code: `git clone` this repo to `/opt/voicecoin-org`, `npm ci --omit=dev` (the gateway uses only Node built-ins; Node >= 20).
3. Config: copy `deploy/gateway.env.example` to `/etc/voicecoin/gateway.env`, set the RPC port of the network.
   The `voicecoin` user must be able to read the node's `.cookie`.
4. Service: `cp deploy/voicecoin-gateway.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now voicecoin-gateway`.
5. TLS proxy (Caddy): 
   ```
   api.voicecoin.org {
     request_body { max_size 400KB }
     reverse_proxy 127.0.0.1:8787
   }
   ```
   Caddy (default config) drops any incoming `X-Forwarded-For` and sets it to the peer it saw; that is why
   `VC_TRUST_PROXY=1` (= one trusted hop). The gateway reads XFF only when the TCP peer is loopback, and takes
   the entry `VC_TRUST_PROXY` places from the right, never the client-supplied left end. Without a proxy, leave it unset.
   Set `VC_TRUST_PROXY` only if Caddy is the ONLY loopback client of port 8787 on this host: no `ssh -L` tunnels,
   socat, docker-proxy or other local forwarders, because any of them would arrive from 127.0.0.1 and could then
   supply its own `X-Forwarded-For`.

   Why the browser calls api.voicecoin.org directly (no Vercel `/api` rewrite): through a rewrite every request
   reaches Caddy from a Vercel edge IP, so all site users would share a few rate-limit buckets and one abuser
   could 429 the whole site. Vercel's egress ranges are not a fixed list we can put in `trusted_proxies`, and a
   forwarded client-IP header from Vercel cannot be told apart from one a client sends straight to the API.
   Direct access gives Caddy the real client IP; the CORS allow-list (`VC_ALLOWED_ORIGINS`) admits the site.
   The site is built with `VITE_VC_GATEWAY=https://api.voicecoin.org` (vercel.json `buildCommand`).
6. DNS: `api.voicecoin.org` A/AAAA -> host.
7. Check: `curl https://api.voicecoin.org/healthz` -> `{"ok":true,"height":N,"synced":true}`; then www.voicecoin.org stops showing Offline.

Guards (server/guards.mjs, tests in tests/unit/gateway-guards.test.ts):

| Guard          | Setting                     | Default                     |
|----------------|-----------------------------|-----------------------------|
| CORS           | VC_ALLOWED_ORIGINS          | empty = no cross-origin     |
| Rate limit     | VC_RATE_LIMIT (req/min/IP)  | 120 (IPv6 per /64, 100k keys max) |
| Body limit     | /api/broadcast / other POST | 400 kB / 16 kB              |
| Regtest routes | VC_ENABLE_REGTEST=1         | off                         |
| Health         | GET /healthz                | 200 ready / 503 not ready   |

Note: the address index is in memory and rebuilt from genesis at start; fine for a young chain, move to ElectrumX when it grows.
