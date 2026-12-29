# voicecoin.org

The Voicecoin website: search and register `.voice` names, link a voiceprint (VoiceID),
hold VC in a self-custodial wallet, and browse the chain. Modelled on the AGIN Names
registrar; the chain is Voicecoin (Namecoin-based, see github.com/voicecoin/voicecoin).

```
browser (keys stay here, signs locally)  ->  gateway (server/gateway.mjs, read-only)  ->  voicecoind
```

- `src/core/`: wallet core vendored from `voicecoin-wallet` (keys, tx builder, name scripts,
  voiceprint v2, encrypted vault). Commit in `src/core/VENDORED_FROM`. Never edit it here:
  change `voicecoin-wallet`, then `npm run sync-core` (`-- --check` fails on local edits;
  `-- --check --ref origin/master` fails when the site is behind the wallet). Unit tests: `npm test`.
- `src/lib/gateway.ts`: the wallet `Backend` over the gateway.
- `server/gateway.mjs`: JSON API over the node's RPC (whitelisted calls only; the only write
  is `sendrawtransaction` of a transaction the browser signed). Keeps its own script index
  because voicecoind has none. Regtest adds `/api/regtest/faucet` and `/api/regtest/mine`.
- `legacy/`: the 2018 static site, kept for history, not served.

## Run it on regtest

The node's regtest RPC port is 9677 (`chainparamsbase.cpp`), which is also the gateway's
`VC_RPC_URL` default.

```sh
voicecoind -regtest -txindex -rpcuser=u -rpcpassword=p -fallbackfee=0.001
voicecoin-cli -regtest -rpcuser=u -rpcpassword=p createwallet faucet
voicecoin-cli -regtest -rpcuser=u -rpcpassword=p -generate 110

npm install
PORT=8788 VC_RPC_USER=u VC_RPC_PASSWORD=p VC_FAUCET_WALLET=faucet VC_ENABLE_REGTEST=1 \
  VC_RATE_LIMIT=100000 VC_ALLOWED_ORIGINS=http://localhost:5191 npm run gateway
                                 # VC_RATE_LIMIT: the default 120 req/min is too low for the e2e
                                 # runs (wallet scans); they fail with "rate limited"
npm run dev                      # http://localhost:5180 (PORT=... to change), /api proxied to :8788
OWN_GATEWAY=http://127.0.0.1:8788 npm run e2e
                                 # Playwright starts the dev server (:5180) and a production build
                                 # (:5191) itself: register.spec on dev; wallet without a node, QR,
                                 # phone layout, own-node register and voiceprint on the build
npx tsx scripts/smoke-chain.ts   # the same chain path without a browser
```

Production: the site ships with no API endpoint (there is no public Voicecoin API). Chain pages explain how to get a node; a user who runs one starts the gateway next to it and enters its address on the `/node` page (saved in that browser). See deploy/README.md.
