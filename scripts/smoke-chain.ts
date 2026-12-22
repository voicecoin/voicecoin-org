// Headless check: wallet core -> gateway -> regtest node. Registers a .voice name end to end.
// Run: npx tsx scripts/smoke-chain.ts   (gateway on :8788 (GW_PORT) against a regtest node)
import { GatewayBackend, api } from '../src/lib/gateway';
import { Account, newMnemonic } from '../src/core/keys';
import { Wallet } from '../src/core/wallet';
import { bytesToHex, utf8ToBytes } from '../src/core/bytes';

(globalThis as any).fetch = ((f) => (u: string, i?: RequestInit) => f(u.startsWith('/') ? `http://127.0.0.1:${process.env.GW_PORT || 8788}${u}` : u, i))(fetch);
const step = (s: string) => console.log('->', s);

const backend = await GatewayBackend.connect();
step(`network ${backend.network.id}`);
const account = Account.fromMnemonic(newMnemonic(12), backend.network);
const w = new Wallet(account, backend);
const recv = w.receiveKey();
step(`receive ${recv.address}`);
await api('/regtest/faucet', { method: 'POST', body: { script: bytesToHex(recv.scripts.p2wpkh) } });
await api('/regtest/mine', { method: 'POST', body: { blocks: 1 } });
await w.sync();
step(`balance ${w.balance.confirmed}`);

const label = 'hal' + Date.now().toString(36);
const fee = await w.feeRates();
const { draft, pending } = await w.draftRegister(`${label}.voice`, w.initialDomainValue(), fee.normal);
step(`name_new ${await w.commitRegister(draft, pending)}`);
await api('/regtest/mine', { method: 'POST', body: { blocks: 12 } });
await w.sync();
step(`reveal wait ${w.revealWait(w.pending[0])}`);
const reveal = w.draftReveal(w.pending[0], fee.normal);
step(`name_firstupdate ${await w.commitReveal(w.pending[0], reveal)}`);
await api('/regtest/mine', { method: 'POST', body: { blocks: 1 } });
await w.sync();
const rec = await backend.nameShow(`dns:${label}.voice`);
step(`name_show ${rec?.name} height=${rec?.height} value=${new TextDecoder().decode(rec!.value)}`);
step(`owned: ${w.names.map((n) => n.name).join(', ')}`);

const upd = w.draftSetValue(`dns:${label}.voice`, utf8ToBytes(JSON.stringify({ addr: { vc: recv.address } })), fee.normal);
step(`name_update ${await w.broadcast(upd)}`);
await api('/regtest/mine', { method: 'POST', body: { blocks: 1 } });
const after = await backend.nameShow(`dns:${label}.voice`);
step(`value now ${new TextDecoder().decode(after!.value)}`);
console.log('OK');
