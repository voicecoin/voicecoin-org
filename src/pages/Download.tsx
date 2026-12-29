import { Link } from 'react-router-dom'
import { Github, Monitor, Server } from 'lucide-react'

export function Download() {
  return (
    <div className="page container" style={{ maxWidth: 860 }}>
      <div className="page-head"><div><h1>Run your own node</h1><p>Code over promises: trust the node you run yourself. voicecoin.org does not run one for you.</p></div></div>
      <div className="panel" data-testid="download-qt">
        <h3><Monitor size={16} /> Voicecoin Qt: the desktop wallet</h3>
        <p className="hint">Voicecoin Core with its desktop wallet. It runs a full node, checks every rule itself and handles coins, .voice names and voiceprints locally (name_show, voice_resolve).</p>
        <a className="btn primary" href="https://github.com/voicecoin/voicecoin" target="_blank" rel="noreferrer"><Github size={16} /> Source code</a>
      </div>
      <div className="panel">
        <h3>Build from source</h3>
        <pre className="xp-pre">{`git clone https://github.com/voicecoin/voicecoin
cd voicecoin
cmake -B build -DBUILD_GUI=ON && cmake --build build -j
./build/bin/voicecoin-qt          # desktop wallet
./build/bin/voicecoind -daemon    # or the node without a window`}</pre>
        <p className="faint small">No signed release binaries are published yet; build from source for now. See INSTALL.md in the repository for each platform.</p>
      </div>
      <div className="panel" data-testid="download-gateway">
        <h3><Server size={16} /> Use this website with your node</h3>
        <p className="hint">Next to your running node, start the small read-only gateway from the voicecoin-org repository, then enter its address on the <Link to="/node">Node</Link> page. It stays on your machine; keys never reach it.</p>
        <pre className="xp-pre">{`git clone https://github.com/voicecoin/voicecoin-org && cd voicecoin-org
VC_RPC_URL=http://127.0.0.1:9877 VC_RPC_COOKIE=<datadir>/.cookie \\
  VC_ALLOWED_ORIGINS=https://www.voicecoin.org npm run gateway
# then open /node and enter http://127.0.0.1:8787`}</pre>
        <a className="pill" href="https://github.com/voicecoin/voicecoin-org/blob/master/deploy/README.md" target="_blank" rel="noreferrer">Gateway guide</a>
      </div>
      <div className="panel">
        <h3>The web wallet</h3>
        <p className="hint">Keys stay in this browser. To see balances and register .voice names it talks to a Voicecoin node: run the gateway next to your own node and enter its address on the <Link to="/node">Node</Link> page. <span data-testid="download-risk">Test coins have no value. Official sites: www.voicecoin.org and www.voiceweb.org only.</span> Do not keep large amounts in a browser wallet. No one from Voicecoin will ever ask for your recovery phrase or private key.</p>
        <Link className="pill" to="/wallet">Open the web wallet</Link>
      </div>
    </div>
  )
}
