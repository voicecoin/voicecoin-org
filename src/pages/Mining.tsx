import { Pickaxe } from 'lucide-react'
import { useT } from '../i18n'

// Voicecoin uses Namecoin's AuxPoW: a pool mining the parent chain also mines Voicecoin
// by committing to a Voicecoin block (createauxblock / submitauxblock on the node).
export function Mining() {
  const t = useT()
  return (
    <div className="page container" style={{ maxWidth: 860 }}>
      <div className="page-head"><div><h1><Pickaxe size={26} /> {t('Mining')}</h1><p>{t('Voicecoin is merge-mined with Namecoin.')}</p></div></div>
      <div className="panel">
        <h3>{t('Merged mining')}</h3>
        <p className="hint">{t('A pool that mines Namecoin can mine Voicecoin with the same work and no extra hashing. Each Voicecoin block carries a proof (AuxPoW) that it was committed to in a parent block.')}</p>
      </div>
      <div className="panel">
        <h3>{t('For pool operators')}</h3>
        <p className="hint">{t('Run a Voicecoin node next to your Namecoin node and add Voicecoin to your merged-mining setup.')}</p>
        <pre className="xp-pre">{`voicecoind -daemon
voicecoin-cli createauxblock <your Voicecoin address>    # hash and chainid to commit to
voicecoin-cli submitauxblock <hash> <auxpow>             # after the parent block is found`}</pre>
      </div>
      <div className="panel">
        <h3>{t('For miners')}</h3>
        <p className="hint">{t('Join a pool that lists Voicecoin among its merged-mined coins. Rewards are paid to the Voicecoin address you give the pool.')}</p>
      </div>
    </div>
  )
}
