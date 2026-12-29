import { Link } from 'react-router-dom'
import { Github, Monitor } from 'lucide-react'

export function Download() {
  return (
    <div className="page container" style={{ maxWidth: 860 }}>
      <div className="page-head"><div><h1>Run your own node</h1><p>Code over promises: trust the node you run yourself.</p></div></div>
      <div className="panel">
        <h3><Monitor size={16} /> Voicecoin Core</h3>
        <p className="hint">The full node, with an optional desktop wallet. It checks every rule itself and resolves names and voiceprints locally (name_show, voice_resolve).</p>
        <a className="btn primary" href="https://github.com/voicecoin/voicecoin" target="_blank" rel="noreferrer"><Github size={16} /> Source code</a>
      </div>
      <div className="panel">
        <h3>Build from source</h3>
        <pre className="xp-pre">{`git clone https://github.com/voicecoin/voicecoin
cd voicecoin
cmake -B build && cmake --build build -j        # add -DBUILD_GUI=ON (needs Qt) for the desktop wallet
./build/bin/voicecoind -datadir=<dir> -daemon`}</pre>
        <p className="faint small">Signed release binaries will be listed here once they are published.</p>
      </div>
      <div className="panel">
        <h3>No install: the web wallet</h3>
        <p className="hint">Create a wallet in this browser, receive VC and register .voice names. Keys never leave your device.</p>
        <Link className="pill" to="/wallet">Open the web wallet</Link>
      </div>
    </div>
  )
}
