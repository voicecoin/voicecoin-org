// POST /api/broadcast: send the tx, then wait for the index (mempool included) before replying,
// so the wallet's refresh right after a send no longer lists the coins it just spent.
// The wait is capped: the tx is already accepted, so a slow sync must not hold the reply forever.
export const BROADCAST_HEX_MAX = 400_000;
const HEX = /^[0-9a-f]*$/;

export function createBroadcast({ rpc, sync, maxWaitMs = 5_000, badRequest = (m) => Object.assign(new Error(m), { status: 400 }) }) {
  return async function broadcast(body) {
    if (typeof body?.hex !== 'string' || !HEX.test(body.hex) || body.hex.length > BROADCAST_HEX_MAX) throw badRequest('hex required');
    const txid = await rpc('sendrawtransaction', [body.hex]);
    let timer;
    const capped = new Promise((r) => { timer = setTimeout(r, maxWaitMs); });
    try { await Promise.race([sync(), capped]); } finally { clearTimeout(timer); }
    return { txid };
  };
}
