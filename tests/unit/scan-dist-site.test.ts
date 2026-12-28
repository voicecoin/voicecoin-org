// The scan covers the whole shipped tree, including the static site copied to dist/site/.
// A fake secret planted only under site/ must fail the scan (exit 1); the clean tree passes (exit 0).
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { base58check } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'

const ROOT = resolve(__dirname, '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'scan-dist.mjs')
const b58 = base58check(sha256)
const run = (dir: string) => {
  const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') }
}

function tree() {
  const d = mkdtempSync(join(tmpdir(), 'vc-scan-site-'))
  mkdirSync(join(d, 'assets'))
  mkdirSync(join(d, 'site', 'assets'), { recursive: true })
  writeFileSync(join(d, 'index.html'), '<!doctype html><script type="module" src="/assets/index.js"></script>')
  writeFileSync(join(d, 'assets', 'index.js'), 'export const x=1')
  writeFileSync(join(d, 'site', 'index.html'), '<!doctype html><title>Voicecoin</title><p>SHA-256d proof of work.</p>')
  writeFileSync(join(d, 'site', 'assets', 'main.js'), 'console.log("site")')
  return d
}

describe('scan-dist over dist/site/', () => {
  it('clean tree with site/ -> exit 0', () => {
    const r = run(tree())
    expect(r.code).toBe(0)
    expect(r.out).toContain('clean (4 files scanned)')
  })

  it('fake WIF planted in dist/site/assets -> exit 1, reported under site/', () => {
    const d = tree()
    const key = b58.encode(Uint8Array.from([0x80, ...randomBytes(32), 1]))
    writeFileSync(join(d, 'site', 'assets', 'leak.js'), `const k="${key}"`)
    const r = run(d)
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/wif-private-key\s+site\/assets\/leak\.js:1/)
    expect(r.out).not.toContain(key)
  })

  it('rpcpassword in a dist/site html page and a site/.env -> exit 1', () => {
    const d = tree()
    writeFileSync(join(d, 'site', 'docs.html'), '<pre>rpcuser=alice\nrpcpassword=hunter2</pre>')
    writeFileSync(join(d, 'site', '.env'), 'X=1\n')
    const r = run(d)
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/rpc-credential\s+site\/docs\.html:1/)
    expect(r.out).toMatch(/env-file\s+site\/\.env/)
  })

  it.skipIf(!existsSync(join(ROOT, 'dist', 'site', 'index.html')))('the real dist/ (with dist/site/) is clean', () => {
    const r = run(join(ROOT, 'dist'))
    expect(r.code).toBe(0)
  })
})
