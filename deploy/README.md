# Run the gateway next to your own node

There is no public Voicecoin API. voicecoin.org is a static site: key handling, signing and
encryption run in the browser, and the chain pages (name search, balances, registration,
explorer, VoiceID lookup) read the chain through a gateway **you** run beside **your** node.

```
 browser (www.voicecoin.org or npm run dev) --fetch, CORS--> http://127.0.0.1:8787 gateway (this repo) --> voicecoind RPC (127.0.0.1 only)
```

The gateway is a small read-only JSON API over voicecoind: the only write is
`sendrawtransaction` of a transaction your browser already signed. Keys never reach it.

## Quick start (same machine as the node)

1. Node: `voicecoind` synced, RPC bound to `127.0.0.1`, cookie auth. Never open the RPC port.
2. Gateway (Node >= 20, built-ins only):
   ```
   git clone https://github.com/voicecoin/voicecoin-org && cd voicecoin-org
   VC_RPC_URL=http://127.0.0.1:8643 VC_RPC_COOKIE=~/.voicecoin/.cookie \
   VC_ALLOWED_ORIGINS=https://www.voicecoin.org,https://voicecoin.org \
   npm run gateway            # listens on http://127.0.0.1:8787
   ```
3. Open https://www.voicecoin.org/node and enter `http://127.0.0.1:8787`. The address is kept in
   that browser's localStorage only; "Forget" removes it.
4. Check: `curl http://127.0.0.1:8787/healthz` -> `{"ok":true,"height":N,"synced":true}`.

Browsers treat `127.0.0.1` as a secure context, so an https page may call it; the gateway answers
Chromium's private-network preflight for allow-listed origins. If a browser still blocks it, run
the site locally instead (`npm run dev`, which proxies `/api` to the gateway).

## Keep it local

- `HOST` defaults to `127.0.0.1`. Do not bind it to a public interface; it is meant for you.
- `VC_ALLOWED_ORIGINS` lists the pages allowed to use it (empty = no cross-origin access).
- To use it from another device on your LAN, put it behind your own TLS proxy (e.g. Caddy) and
  set `VC_TRUST_PROXY=1` (= one trusted hop). The gateway then reads `X-Forwarded-For` only when
  the TCP peer is loopback, and takes the entry `VC_TRUST_PROXY` places from the right, never the
  client-supplied left end. Set `VC_TRUST_PROXY` only if that proxy is the ONLY loopback client of
  port 8787 on this host: no `ssh -L` tunnels, socat, docker-proxy or other local forwarders,
  because any of them would arrive from 127.0.0.1 and could then supply its own `X-Forwarded-For`.
- `VC_ENABLE_REGTEST=1` opens faucet/mine on the node wallet: regtest development only.

## Always on (optional)

`deploy/gateway.env.example` and `deploy/voicecoin-gateway.service` run it as a systemd service
next to a voicecoind service: copy the env file to `/etc/voicecoin/gateway.env`, the unit to
`/etc/systemd/system/`, then `systemctl enable --now voicecoin-gateway`.

## Guards

(server/guards.mjs, server/chainindex.mjs; tests in tests/unit/gateway-*.test.ts)

| Guard          | Setting                     | Default                           |
|----------------|-----------------------------|-----------------------------------|
| CORS           | VC_ALLOWED_ORIGINS          | empty = no cross-origin           |
| Rate limit     | VC_RATE_LIMIT (req/min/IP)  | 120 (IPv6 per /64, 100k keys max) |
| Body limit     | /api/broadcast / other POST | 400 kB / 16 kB                    |
| Regtest routes | VC_ENABLE_REGTEST=1         | off                               |
| Reorgs         | undo data, 288 blocks       | deeper -> full resync             |
| Health         | GET /healthz                | 200 ready / 503 not ready         |

Note: the address index is in memory and rebuilt from genesis at start; fine for a young chain.
