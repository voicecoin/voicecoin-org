import { describe, it, expect } from 'vitest';
// @ts-ignore plain ESM module
import { createSyncLoop } from '../../server/syncloop.mjs';

// Fake node: tip moves when blocks are mined; a pass reads the tip slowly, like getblockcount + getblock calls.
function fakeRpc() {
  const node = { tip: 0 };
  let release: (() => void) | null = null;
  const rpc = async (m: string) => {
    if (m === 'getblockcount') {
      const h = node.tip;
      if (release === null) await new Promise<void>(r => { release = r; }); // first poll is slow
      return h;
    }
    if (m === 'generatetoaddress') { node.tip += 1; return []; }
    throw new Error(m);
  };
  return { node, rpc, unblock: () => release && release() };
}

describe('gateway sync loop', () => {
  it('mine during a slow poll returns only after the index reaches the node tip', async () => {
    const { node, rpc, unblock } = fakeRpc();
    const idx = { height: 0 };
    const sync = createSyncLoop(async () => { idx.height = await rpc('getblockcount'); });
    const poll = sync();                       // 1.5 s poll, stuck reading tip=0
    await rpc('generatetoaddress');            // mine handler
    const mined = sync();                      // `await sync()` in the mine handler
    setTimeout(unblock, 10);
    await mined;
    expect(idx.height).toBe(node.tip);         // was 0 with `if (syncing) return;`
    await poll;
  });

  it('coalesces callers during one pass into a single follow-up pass', async () => {
    let passes = 0; let open: () => void = () => {};
    const sync = createSyncLoop(async () => { passes++; if (passes === 1) await new Promise<void>(r => { open = r; }); });
    const a = sync(); const b = sync(); const c = sync();
    expect(b).toBe(c);
    open(); await Promise.all([a, b, c]);
    expect(passes).toBe(2);
  });

  it('reports errors and keeps working', async () => {
    const errs: string[] = []; let n = 0;
    const sync = createSyncLoop(async () => { if (n++ === 0) throw new Error('down'); }, { onError: (e: Error) => errs.push(e.message) });
    expect(await sync()).toBe(false);
    expect(await sync()).toBe(true);
    expect(errs).toEqual(['down']);
  });
});
