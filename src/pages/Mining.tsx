import { Pickaxe } from 'lucide-react'

// VoiceCoin uses Namecoin's AuxPoW: a pool mining the parent chain also mines VoiceCoin
// by committing to a VoiceCoin block (createauxblock / submitauxblock on the node).
export function Mining() {
  return (
    <div className="page container" style={{ maxWidth: 860 }}>
      <div className="page-head"><div><h1><Pickaxe size={26} /> Mining</h1><p>VoiceCoin is merge-mined with Namecoin.</p></div></div>
      <div className="panel">
        <h3>Merged mining</h3>
        <p className="hint">A pool that mines Namecoin can mine VoiceCoin with the same work and no extra hashing. Each VoiceCoin block carries a proof (AuxPoW) that it was committed to in a parent block.</p>
      </div>
      <div className="panel">
        <h3>For pool operators</h3>
        <p className="hint">Run a VoiceCoin node next to your Namecoin node and add VoiceCoin to your merged-mining setup.</p>
        <pre className="xp-pre">{`voicecoind -daemon
voicecoin-cli createauxblock <your VoiceCoin address>    # hash and chainid to commit to
voicecoin-cli submitauxblock <hash> <auxpow>             # after the parent block is found`}</pre>
      </div>
      <div className="panel">
        <h3>For miners</h3>
        <p className="hint">Join a pool that lists VoiceCoin among its merged-mined coins. Rewards are paid to the VoiceCoin address you give the pool.</p>
      </div>
    </div>
  )
}
