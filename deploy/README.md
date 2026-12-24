# Running the public gateway (api.voicecoin.org)

```
 browser --> www.voicecoin.org (Vercel) --/api/* rewrite--> api.voicecoin.org (Caddy, TLS) --> 127.0.0.1:8787 gateway --> voicecoind RPC (localhost only)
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
   Caddy sets `X-Forwarded-For`; that is why `VC_TRUST_PROXY=1`. Without a proxy, leave it unset.
6. DNS: `api.voicecoin.org` A/AAAA -> host.
7. Check: `curl https://api.voicecoin.org/healthz` -> `{"ok":true,"height":N,"synced":true}`; then www.voicecoin.org stops showing Offline.

Guards (server/guards.mjs, tests in tests/unit/gateway-guards.test.ts):

| Guard          | Setting                     | Default                     |
|----------------|-----------------------------|-----------------------------|
| CORS           | VC_ALLOWED_ORIGINS          | empty = no cross-origin     |
| Rate limit     | VC_RATE_LIMIT (req/min/IP)  | 120                         |
| Body limit     | /api/broadcast / other POST | 400 kB / 16 kB              |
| Regtest routes | VC_ENABLE_REGTEST=1         | off                         |
| Health         | GET /healthz                | 200 ready / 503 not ready   |

Note: the address index is in memory and rebuilt from genesis at start; fine for a young chain, move to ElectrumX when it grows.
