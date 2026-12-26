import { Link } from 'react-router-dom'
import { Github, Monitor, Server } from 'lucide-react'
import { useT } from '../i18n'

export function Download() {
  const t = useT()
  return (
    <div className="page container" style={{ maxWidth: 860 }}>
      <div className="page-head"><div><h1>{t('Run your own node')}</h1><p>{t('Code over promises: trust the node you run yourself. voicecoin.org does not run one for you.')}</p></div></div>
      <div className="panel" data-testid="download-qt">
        <h3><Monitor size={16} /> {t('Voicecoin Qt: the desktop wallet')}</h3>
        <p className="hint">{t('Voicecoin Core with its desktop wallet. It runs a full node, checks every rule itself and handles coins, .voice names and voiceprints locally (name_show, voice_resolve).')}</p>
        <a className="btn primary" href="https://github.com/voicecoin/voicecoin" target="_blank" rel="noreferrer"><Github size={16} /> {t('Source code')}</a>
      </div>
      <div className="panel">
        <h3>{t('Build from source')}</h3>
        <pre className="xp-pre">{`git clone https://github.com/voicecoin/voicecoin
cd voicecoin
cmake -B build -DBUILD_GUI=ON && cmake --build build -j
./build/bin/voicecoin-qt          # desktop wallet
./build/bin/voicecoind -daemon    # or the node without a window`}</pre>
        <p className="faint small">{t('No signed release binaries are published yet; build from source for now. See INSTALL.md in the repository for each platform.')}</p>
      </div>
      <div className="panel" data-testid="download-gateway">
        <h3><Server size={16} /> {t('Use this website with your node')}</h3>
        <p className="hint">{t('Next to your running node, start the small read-only gateway from the voicecoin-org repository, then enter its address on the')} <Link to="/node">{t('Node')}</Link> {t('page. It stays on your machine; keys never reach it.')}</p>
        <pre className="xp-pre">{`git clone https://github.com/voicecoin/voicecoin-org && cd voicecoin-org
VC_RPC_URL=http://127.0.0.1:9877 VC_RPC_COOKIE=<datadir>/.cookie \\
  VC_ALLOWED_ORIGINS=https://www.voicecoin.org npm run gateway
# then open /node and enter http://127.0.0.1:8787`}</pre>
        <a className="pill" href="https://github.com/voicecoin/voicecoin-org/blob/master/deploy/README.md" target="_blank" rel="noreferrer">{t('Gateway guide')}</a>
      </div>
      <div className="panel">
        <h3>{t('The web wallet')}</h3>
        <p className="hint">{t('Keys stay in this browser. To see balances and register .voice names it talks to a Voicecoin node: run the gateway next to your own node and enter its address on the')} <Link to="/node">{t('Node')}</Link> {t('page.')}</p>
        <Link className="pill" to="/wallet">{t('Open the web wallet')}</Link>
      </div>
    </div>
  )
}
