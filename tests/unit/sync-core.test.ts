import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'sync-core.mjs')
const WALLET = process.env.VC_WALLET_DIR || resolve(ROOT, '..', 'voicecoin-wallet')
const haveWallet = existsSync(join(WALLET, '.git'))

const run = (...args: string[]) => {
  const r = spawnSync('node', [SCRIPT, '--wallet', WALLET, ...args], { encoding: 'utf8' })
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') }
}
const tmpCore = () => {
  const d = mkdtempSync(join(tmpdir(), 'vc-core-'))
  cpSync(join(ROOT, 'src', 'core'), d, { recursive: true })
  return d
}

describe('npm run sync-core', () => {
  it('exists (package.json points at a real file)', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    expect(pkg.scripts['sync-core']).toBe('node scripts/sync-core.mjs')
    expect(existsSync(SCRIPT)).toBe(true)
  })

  it.skipIf(!haveWallet)('src/core matches the wallet commit recorded in VENDORED_FROM', () => {
    const r = run('--check')
    expect(r.out).toMatch(/matches voicecoin-wallet/)
    expect(r.code).toBe(0)
  })

  it.skipIf(!haveWallet)('--check fails on a local edit and names the file', () => {
    const core = tmpCore()
    writeFileSync(join(core, 'networks.ts'), readFileSync(join(core, 'networks.ts'), 'utf8') + '\n// local edit\n')
    const r = run('--check', '--core', core)
    expect(r.code).toBe(1)
    expect(r.out).toContain('~ networks.ts')
  })

  it.skipIf(!haveWallet)('--check fails on a file that is not upstream', () => {
    const core = tmpCore()
    writeFileSync(join(core, 'extra.ts'), 'export {}\n')
    const r = run('--check', '--core', core)
    expect(r.code).toBe(1)
    expect(r.out).toContain('- extra.ts (not upstream)')
  })

  it.skipIf(!haveWallet)('sync restores an edited file and stamps the commit', () => {
    const core = tmpCore()
    const stamp = readFileSync(join(core, 'VENDORED_FROM'), 'utf8').split('\n')[0]
    writeFileSync(join(core, 'names.ts'), 'broken\n')
    const r = run('--ref', stamp, '--core', core)
    expect(r.code).toBe(0)
    expect(r.out).toContain('~ names.ts')
    expect(readFileSync(join(core, 'names.ts'), 'utf8')).toBe(readFileSync(join(ROOT, 'src', 'core', 'names.ts'), 'utf8'))
    expect(run('--check', '--core', core).code).toBe(0)
  })
})
