// Coalescing sync loop: a caller that asks for a sync while one is running gets a promise that
// resolves only after one more full pass, started after its call, has finished. So
// `await sync()` after generatetoaddress means the index has seen those blocks.
export function createSyncLoop(pass, { onError = () => {} } = {}) {
  let running = null;   // promise of the pass in flight
  let queued = null;    // promise of the follow-up pass, shared by all callers during `running`
  async function runOnce() {
    try { await pass(); return true; } catch (e) { onError(e); return false; }
  }
  function sync() {
    if (!running) {
      running = runOnce().finally(() => { running = null; });
      return running;
    }
    if (!queued) {
      queued = running.then(() => { queued = null; return sync(); });
    }
    return queued;
  }
  return sync;
}
