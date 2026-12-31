// Writes tests/unit/fixtures/wallet-signatures.json with signatures made by the
// voicecoin-wallet code itself (not by this site's copy), so the unit test proves the
// site accepts what the wallet produces.
//
//   git -C ../voicecoin-wallet switch --detach <commit>   # the wallet commit to pin
//   npx tsx scripts/make-wallet-fixture.ts [../voicecoin-wallet]
//
// Test key only (32 x 0x03, as in the wallet's own tests). Never use it for funds.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const wallet = resolve(process.argv[2] ?? resolve(import.meta.dirname, '..', '..', 'voicecoin-wallet'))
const src = (f: string) => pathToFileURL(resolve(wallet, 'src', f)).href
const commit = execFileSync('git', ['-C', wallet, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const dirty = execFileSync('git', ['-C', wallet, 'status', '--porcelain', 'src'], { encoding: 'utf8' }).trim()
if (dirty) throw new Error(`voicecoin-wallet src has uncommitted changes:\n${dirty}`)

const { secp256k1 } = await import(pathToFileURL(resolve(wallet, 'node_modules/@noble/curves/secp256k1.js')).href)
const { bytesToHex, hash160 } = await import(src('bytes.ts'))
const { p2wpkhScript } = await import(src('script.ts'))
const { signMessage } = await import(src('message.ts'))
const { MESSAGE_MAGIC } = await import(src('networks.ts'))
const { buildInscription, SIGNATURE_TAG } = await import(src('voiceprint.ts'))

const PRIV = new Uint8Array(32).fill(3)
const owner = p2wpkhScript(hash160(secp256k1.getPublicKey(PRIV, true)))
const embedding = new Uint8Array(192)
for (let i = 0; i < 192; i++) embedding[i] = ((i * 37 + 11) % 254) - 126
embedding[0] = 127

const message = 'I hold alice.voice'
const signed = signMessage(message, PRIV)
const vp = buildInscription({ chain: 'main', embedding, domain: 'alice.voice', domainKey: PRIV, selfPublished: true })

const out = {
  note: 'Made by scripts/make-wallet-fixture.ts from voicecoin-wallet; test key 32 x 0x03, never for funds.',
  wallet_commit: commit,
  message_magic: MESSAGE_MAGIC,
  signature_tag: SIGNATURE_TAG,
  owner_script: bytesToHex(owner),
  signer_hash160: bytesToHex(hash160(secp256k1.getPublicKey(PRIV, true))),
  signed_message: { message, signature: bytesToHex(signed) },
  voiceprint: { chain: 'main', domain: 'alice.voice', name: vp.name, value: bytesToHex(vp.value), expect: 'SELF_PUBLISHED' },
}
const path = resolve(import.meta.dirname, '..', 'tests', 'unit', 'fixtures', 'wallet-signatures.json')
writeFileSync(path, JSON.stringify(out, null, 2) + '\n')
console.log(`wrote ${path} from voicecoin-wallet ${commit.slice(0, 7)}`)
