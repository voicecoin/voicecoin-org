// scripts/scan-dist.mjs must fire on planted secrets and stay quiet on a clean build.
// Secrets are made fresh in the test (random keys), so no key material is committed.
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { base58check } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { HDKey } from '@scure/bip32'
import { generateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
// @ts-expect-error plain .mjs script, no types
import { scanDir, scanText } from '../../scripts/scan-dist.mjs'

const ROOT = resolve(__dirname, '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'scan-dist.mjs')
const b58 = base58check(sha256)
const run = (dir: string) => {
  const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') }
}
const kinds = (text: string) => (scanText(text) as { kind: string }[]).map((h) => h.kind)

const wif = (version: number, compressed: boolean) => {
  const k = randomBytes(32)
  return b58.encode(Uint8Array.from([version, ...k, ...(compressed ? [1] : [])]))
}

// A clean bundle: what the real build contains (wordlist, genesis-like hashes, addresses, prose).
const CLEAN = [
  'const tu=Object.freeze(`' + wordlist.join('\n') + '`.split("\\n"));',
  `const genesis="${createHash('sha256').update('genesis').digest('hex')}",txid="${'ab'.repeat(32)}";`,
  `const pubkey="${'02' + 'cd'.repeat(32)}";`,
  `const addr="${b58.encode(Uint8Array.from([132, ...randomBytes(20)]))}";`,
  'const msg="Write the 24 words down on paper and keep them somewhere safe. Without the recovery phrase it cannot be restored.";',
  'const auth="Authorization",b="Basic realm";',
].join('\n')

describe('scan-dist', () => {
  it('stays quiet on a clean bundle (with the BIP39 wordlist inside)', () => {
    expect(scanText(CLEAN)).toEqual([])
  })

  it('finds WIF keys (any version byte, compressed or not) and extended private keys', () => {
    expect(kinds(`x="${wif(0x80, true)}"`)).toEqual(['wif-private-key'])
    expect(kinds(`x="${wif(0x80, false)}"`)).toEqual(['wif-private-key'])
    expect(kinds(`x="${wif(0xef, true)}"`)).toEqual(['wif-private-key'])
    const hd = HDKey.fromMasterSeed(randomBytes(32))
    expect(kinds(`x="${hd.privateExtendedKey}"`)).toEqual(['extended-private-key'])
    expect(kinds(`x="${hd.publicExtendedKey}"`)).toEqual([]) // xpub is public
    const vc = HDKey.fromMasterSeed(randomBytes(32), { public: 0x0488b21e, private: 0x04358394 })
    expect(kinds(`x="${vc.privateExtendedKey}"`)).toEqual(['extended-private-key']) // tprv
  })

  it('finds hex private keys next to a key word, not bare hashes', () => {
    const hex = randomBytes(32).toString('hex')
    expect(kinds(`{privateKey:"${hex}"}`)).toEqual(['hex-private-key'])
    expect(kinds(`const secret = '${hex}'`)).toEqual(['hex-private-key'])
    expect(kinds(`seed=0x${hex}`)).toEqual(['hex-private-key'])
    expect(kinds(`{hash:"${hex}"}`)).toEqual([])
  })

  it('finds BIP39 phrases (12 and 24 words, space or array form)', () => {
    expect(kinds(`m="${generateMnemonic(wordlist, 128)}"`)).toEqual(['bip39-mnemonic'])
    expect(kinds(`m="${generateMnemonic(wordlist, 256)}"`)).toEqual(['bip39-mnemonic'])
    expect(kinds(`m=${JSON.stringify(generateMnemonic(wordlist, 128).split(' '))}`)).toEqual(['bip39-mnemonic'])
    expect(kinds(`m="${'abandon '.repeat(11)}about"`)).toEqual(['bip39-mnemonic'])
    expect(kinds(`m="${generateMnemonic(wordlist, 128).split(' ').slice(0, 11).join(' ')}"`)).toEqual([]) // 11 words
  })

  it('finds RPC credentials, Basic auth, user:pass URLs, PEM keys and .env secrets', () => {
    expect(kinds('rpcuser=alice\nrpcpassword=hunter2')).toEqual(['rpc-credential', 'rpc-credential'])
    expect(kinds(`h={Authorization:"Basic ${Buffer.from('alice:hunter2').toString('base64')}"}`)).toEqual(['basic-auth'])
    expect(kinds('u="http://alice:hunter2@127.0.0.1:8332/"')).toEqual(['url-credentials'])
    expect(kinds('-----BEGIN EC PRIVATE KEY-----')).toEqual(['pem-private-key'])
    expect(kinds('VC_RPC_PASSWORD=hunter2\nGITHUB_TOKEN=ghp_x')).toEqual(['env-secret', 'env-secret'])
  })

  it('CLI: exit 0 on a clean dist, exit 1 on a planted fixture, exit 2 on a missing dir', () => {
    const clean = mkdtempSync(join(tmpdir(), 'vc-scan-clean-'))
    mkdirSync(join(clean, 'assets'))
    writeFileSync(join(clean, 'index.html'), '<!doctype html><script type="module" src="/assets/index.js"></script>')
    writeFileSync(join(clean, 'assets', 'index.js'), CLEAN)
    writeFileSync(join(clean, 'favicon.ico'), randomBytes(512))
    const ok = run(clean)
    expect(ok.out).toContain('clean')
    expect(ok.code).toBe(0)

    const dirty = mkdtempSync(join(tmpdir(), 'vc-scan-dirty-'))
    cpSync(clean, dirty, { recursive: true })
    const key = wif(0x80, true)
    writeFileSync(join(dirty, 'assets', 'leak.js'), `const k="${key}";\nconst m="${generateMnemonic(wordlist, 256)}";`)
    writeFileSync(join(dirty, '.env'), 'VITE_VC_GATEWAY=http://127.0.0.1:8787\n')
    const bad = run(dirty)
    expect(bad.code).toBe(1)
    expect(bad.out).toMatch(/wif-private-key\s+assets\/leak\.js:1/)
    expect(bad.out).toMatch(/bip39-mnemonic\s+assets\/leak\.js:2/)
    expect(bad.out).toMatch(/env-file\s+\.env/)
    expect(bad.out).not.toContain(key) // findings are redacted
    expect(scanDir(dirty).hits.length).toBe(3)

    expect(run(join(clean, 'nope')).code).toBe(2)
  })

  it.skipIf(!existsSync(join(ROOT, 'dist', 'index.html')))('the real dist/ is clean', () => {
    const r = run(join(ROOT, 'dist'))
    expect(r.out).toContain('clean')
    expect(r.code).toBe(0)
  })
})
