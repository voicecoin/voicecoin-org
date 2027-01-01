#!/usr/bin/env node
// Fails (exit 1) when site copy repeats claims the node does not back or the owner ruled out.
// Scans src/ (except src/core) and index.html. Usage: node scripts/check-facts.mjs [--root <dir>]
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const RULES = [
  [/merge-mined with Namecoin/i, 'parent chain is Bitcoin (merge-mined alongside Namecoin)'],
  [/parent chain is Namecoin/i, 'parent chain is Bitcoin / any SHA-256d chain'],
  [/Nobody sells/i, 'say "Anyone can mine." instead'],
  [/Join a pool/i, 'no public pool lists Voicecoin yet; describe solo mining'],
  [/预售/, 'no presale wording in zh'],
  [/dev[ -]?fund|foundation|基金/i, 'no dev-fund/foundation statements on the site'],
  [/presale|(?<!\.)\bICO\b|ERC-?20/i, '2018 claims (presale/ICO/ERC20) are not ours; ".ico" file names excluded'],
]
const EXT = /\.(tsx?|jsx?|mjs|css|html|json|md)$/

const i = process.argv.indexOf('--root')
const root = i > 0 ? process.argv[i + 1] : process.cwd()

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (relative(root, p) === join('src', 'core')) continue
      walk(p, out)
    } else if (EXT.test(name)) out.push(p)
  }
  return out
}

const files = existsSync(join(root, 'src')) ? walk(join(root, 'src'), []) : []
if (existsSync(join(root, 'index.html'))) files.push(join(root, 'index.html'))

let hits = 0
for (const f of files) {
  readFileSync(f, 'utf8').split('\n').forEach((line, n) => {
    for (const [re, why] of RULES) {
      if (re.test(line)) {
        hits++
        console.log(`${relative(root, f)}:${n + 1}: ${re} -> ${why}\n    ${line.trim().slice(0, 160)}`)
      }
    }
  })
}
console.log(`check:facts: ${files.length} files, ${hits} hit(s)`)
process.exit(hits ? 1 : 0)
