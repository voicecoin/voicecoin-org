import { Pickaxe } from 'lucide-react'
import { useT } from '../i18n'

// Voicecoin uses Namecoin's AuxPoW code with chain ID 86. Blocks can be mined directly (SHA-256d) or
// carry an AuxPoW from a SHA-256d parent such as Bitcoin (createauxblock / submitauxblock on the node).
export function Mining() {
  const t = useT()
  return (
    <div className="page container" style={{ maxWidth: 860 }}>
      <div className="page-head"><div><h1><Pickaxe size={26} /> {t('Mining')}</h1><p>{t('Anyone can mine Voicecoin: on its own with SHA-256d, or merge-mined with Bitcoin.')}</p></div></div>
      <div className="panel">
        <h3>{t('Merged mining')}</h3>
        <p className="hint">{t("The parent chain is Bitcoin (or any SHA-256d chain); Voicecoin's chain ID is 86. A miner on Bitcoin, for example one that already merge-mines Namecoin, can mine Voicecoin with the same work and no extra hashing. AuxPoW is optional: a block either carries a proof that it was committed to in a parent block, or is mined directly.")}</p>
      </div>
      <div className="panel">
        <h3>{t('For pool operators')}</h3>
        <p className="hint">{t('Run a Voicecoin node next to your Bitcoin node and add Voicecoin (chain ID 86) to your merged-mining setup.')}</p>
        <pre className="xp-pre">{`voicecoind -datadir=<dir> -daemon
voicecoin-cli -datadir=<dir> createauxblock <your Voicecoin address>    # hash and chainid to commit to
voicecoin-cli -datadir=<dir> submitauxblock <hash> <auxpow>             # when a parent share meets the Voicecoin target`}</pre>
      </div>
      <div className="panel">
        <h3>{t('Solo mining')}</h3>
        <p className="hint">{t('Run your own node and mine directly. Point SHA-256d mining software at the node with getblocktemplate; it needs at least one peer and a synced node. On regtest or testnet, generatetoaddress lets the node mine a block itself.')}</p>
        <pre className="xp-pre">{`voicecoind -datadir=<dir> -daemon
voicecoin-cli -datadir=<dir> getblocktemplate '{"rules":["segwit"]}'    # work for your miner
voicecoin-cli -datadir=<dir> generatetoaddress 1 <your Voicecoin address>    # CPU-mine a block (testing)`}</pre>
        <p className="faint small">{t('No public pool lists Voicecoin yet. Rewards go to the Voicecoin address you mine to.')}</p>
      </div>
    </div>
  )
}
