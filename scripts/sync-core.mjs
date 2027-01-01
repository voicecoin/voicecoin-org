#!/usr/bin/env node
// Copies the wallet core (keys, tx builder, names, voiceprint, vault, ...) from the
// voicecoin-wallet repo into src/core, so the site and the wallet sign the same bytes.
//
//   npm run sync-core                       copy from voicecoin-wallet origin/master
//   npm run sync-core -- --ref <commit>     copy from a given commit
//   npm run sync-core -- --check            exit 1 if src/core differs from the commit in VENDORED_FROM
//   npm run sync-core -- --check --ref origin/master
//                                           exit 1 if src/core is behind (or ahead of) that ref
//
// Options: --wallet <dir> (default ../voicecoin-wallet or $VC_WALLET_DIR), --core <dir> (default src/core).
// Files are read with `git show <commit>:src/<file>`, never from the wallet's working tree,
// so the result only depends on the commit. Run `git -C ../voicecoin-wallet fetch` first.
// The script never deletes: a file in src/core that upstream no longer has is reported, and
// the run fails until it is removed by hand.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// UI entry points of the wallet app, not core.
const EXCLUDE = new Set(['main.ts'])
const STAMP = 'VENDORED_FROM'

function parseArgs(argv) {
  const o = { check: false, ref: null, wallet: process.env.VC_WALLET_DIR || resolve(ROOT, '..', 'voicecoin-wallet'), core: join(ROOT, 'src', 'core') }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const val = () => { const v = argv[++i]; if (!v) fail(`${a} needs a value`); return v }
    if (a === '--check') o.check = true
    else if (a === '--ref') o.ref = val()
    else if (a === '--wallet') o.wallet = resolve(val())
    else if (a === '--core') o.core = resolve(val())
    else if (a === '-h' || a === '--help') { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\nimport')[0]); process.exit(0) }
    else fail(`unknown option ${a}`)
  }
  return o
}

function fail(msg, code = 2) { console.error(`sync-core: ${msg}`); process.exit(code) }

const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 })

function readStamp(core) {
  const p = join(core, STAMP)
  return existsSync(p) ? readFileSync(p, 'utf8').split('\n')[0].trim() : null
}

function upstreamFiles(wallet, commit) {
  return git(wallet, 'ls-tree', '--name-only', commit, 'src/')
    .split('\n').map((p) => p.replace(/^src\//, ''))
    .filter((f) => f.endsWith('.ts') && !EXCLUDE.has(f))
    .sort()
}

function main() {
  const o = parseArgs(process.argv.slice(2))
  if (!existsSync(join(o.wallet, '.git'))) fail(`no git repo at ${o.wallet} (set --wallet or VC_WALLET_DIR)`)
  const ref = o.ref ?? (o.check ? readStamp(o.core) : 'origin/master')
  if (!ref) fail(`${join(o.core, STAMP)} is missing; pass --ref`)
  let commit
  try { commit = git(o.wallet, 'rev-parse', '--verify', `${ref}^{commit}`).trim() } catch { fail(`unknown ref ${ref} in ${o.wallet} (git fetch?)`) }
  const short = commit.slice(0, 7)
  const files = upstreamFiles(o.wallet, commit)
  if (files.length === 0) fail(`no src/*.ts at ${short}`)

  const local = existsSync(o.core) ? readdirSync(o.core).filter((f) => f.endsWith('.ts')).sort() : []
  const extra = local.filter((f) => !files.includes(f))
  const changed = []
  for (const f of files) {
    const want = git(o.wallet, 'show', `${commit}:src/${f}`)
    const p = join(o.core, f)
    const have = existsSync(p) ? readFileSync(p, 'utf8') : null
    if (have === want) continue
    changed.push(have === null ? `+ ${f}` : `~ ${f}`)
    if (!o.check) { mkdirSync(o.core, { recursive: true }); writeFileSync(p, want) }
  }

  if (o.check) {
    const stamp = readStamp(o.core)
    const problems = [...changed, ...extra.map((f) => `- ${f} (not upstream)`)]
    if (o.ref && stamp && !commit.startsWith(stamp) && !stamp.startsWith(short)) problems.push(`  ${STAMP} says ${stamp}, checked against ${short}`)
    if (problems.length) { console.error(`sync-core: src/core differs from voicecoin-wallet ${short}:\n${problems.join('\n')}\nRun: npm run sync-core${o.ref ? ` -- --ref ${o.ref}` : ''}`); process.exit(1) }
    console.log(`sync-core: src/core matches voicecoin-wallet ${short} (${files.length} files)`)
    return
  }

  const subject = git(o.wallet, 'log', '-1', '--format=%cs %s', commit).trim()
  writeFileSync(join(o.core, STAMP), `${short}\nSynced by \`npm run sync-core\` from voicecoin-wallet ${commit} (${subject}).\nDo not edit src/core here: change voicecoin-wallet, then sync. \`npm run sync-core -- --check\` fails on local edits.\n`)
  console.log(changed.length ? `sync-core: ${changed.length} file(s) from voicecoin-wallet ${short}:\n${changed.join('\n')}` : `sync-core: already at voicecoin-wallet ${short}`)
  if (extra.length) fail(`${extra.length} file(s) in src/core are not upstream; remove them by hand: ${extra.join(', ')}`, 1)
}

main()
