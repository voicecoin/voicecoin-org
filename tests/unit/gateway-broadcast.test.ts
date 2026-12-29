import { describe, it, expect } from 'vitest';
// @ts-ignore plain ESM module
import { createBroadcast } from '../../server/broadcast.mjs';
// @ts-ignore plain ESM module
import { createSyncLoop } from '../../server/syncloop.mjs';

// Fake node + gateway index: the tx enters the node's mempool on sendrawtransaction; the index
// only learns about it on a sync pass (getrawmempool), like gateway.mjs syncMempool().
function setup(passDelayMs = 30) {
  const node = { mempool: [] as { txid: string; spends: string }[] };
  const idx = { spent: new Set<string>(), history: [] as string[] };
  const rpc = async (m: string, p: unknown[]) => {
    if (m === 'sendrawtransaction') { const txid = 't' + node.mempool.length; node.mempool.push({ txid, spends: String(p[0]) }); return txid; }
    throw new Error(m);
  };
  const sync = createSyncLoop(async () => {
    const snap = [...node.mempool];
    await new Promise(r => setTimeout(r, passDelayMs));
    idx.spent = new Set(snap.map(t => t.spends));
    idx.history = snap.map(t => t.txid);
  });
  return { node, idx, rpc, sync };
}

describe('POST /api/broadcast', () => {
  it('replies only after the index lists the spent coin and the new tx', async () => {
    const { idx, rpc, sync } = setup();
    const poll = sync();                                 // a 1.5 s poll already running
    const { txid } = await createBroadcast({ rpc, sync })({ hex: 'aa' });
    expect(idx.spent.has('aa')).toBe(true);              // was false: utxos still listed the input
    expect(idx.history).toContain(txid);                 // was missing from /history
    await poll;
  });

  it('still returns the txid when the sync is slow (capped wait)', async () => {
    const { idx, rpc, sync } = setup(500);
    const { txid } = await createBroadcast({ rpc, sync, maxWaitMs: 20 })({ hex: 'bb' });
    expect(txid).toBe('t0');
    expect(idx.history).not.toContain(txid);
  });

  it('rejects bad hex before touching the node', async () => {
    let called = false;
    const b = createBroadcast({ rpc: async () => { called = true; }, sync: async () => {} });
    for (const body of [{}, { hex: 'zz' }, { hex: 'a'.repeat(400_001) }]) await expect(b(body)).rejects.toThrow('hex required');
    expect(called).toBe(false);
  });
});
