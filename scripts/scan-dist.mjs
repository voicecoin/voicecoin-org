#!/usr/bin/env node
// Secret scan for the built site (dist/). The wallet makes keys in the browser; nothing secret
// may ever be in the files we ship. Fails (exit 1) on:
//   - WIF private keys and extended private keys (any version bytes: base58check + length/marker check)
//   - 64-hex strings next to a key-ish word (priv, secret, seed, wif, mnemonic, sk)
//   - BIP39 phrases: 12+ wordlist words in a row that are not the (sorted) wordlist itself
//   - RPC credentials (rpcuser=, rpcpassword=, rpcauth=), HTTP Basic auth values, user:pass@ URLs
//   - PEM private keys, .env files and SECRET/TOKEN/PASSWORD=... assignments
// Usage: node scripts/scan-dist.mjs [dir]   (default: dist)
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { wordlist } from '@scure/bip39/wordlists/english.js'

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.wav', '.ogg', '.mp4', '.wasm', '.pdf', '.zip', '.gz', '.br'])
const WORDS = new Set(wordlist)

const sha256 = (b) => createHash('sha256').update(b).digest()

/** Base58check decode; null when not base58 or the checksum is wrong. */
export function b58check(s) {
  let n = 0n
  for (const c of s) {
    const i = B58.indexOf(c)
    if (i < 0) return null
    n = n * 58n + BigInt(i)
  }
  const bytes = []
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n }
  for (const c of s) { if (c === '1') bytes.unshift(0); else break }
  const b = Buffer.from(bytes)
  if (b.length < 5) return null
  const payload = b.subarray(0, -4)
  return sha256(sha256(payload)).subarray(0, 4).equals(b.subarray(-4)) ? payload : null
}

const redact = (s) => (s.length <= 12 ? s.slice(0, 4) + '...' : `${s.slice(0, 6)}...${s.slice(-4)} (${s.length} chars)`)

/** All findings in one text. `name` is only used for the report. */
export function scanText(text, name = '<text>') {
  const hits = []
  const add = (kind, at, match) => {
    const line = text.slice(0, at).split('\n').length
    hits.push({ file: name, line, kind, sample: redact(match) })
  }

  // WIF (1 version byte + 32 key bytes [+ 0x01]) and extended keys (78 bytes, private when byte 45 is 0).
  for (const m of text.matchAll(/(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{50,112}(?![1-9A-HJ-NP-Za-km-z])/g)) {
    const p = b58check(m[0])
    if (!p) continue
    if (p.length === 33 || (p.length === 34 && p[33] === 1)) add('wif-private-key', m.index, m[0])
    else if (p.length === 78 && p[45] === 0) add('extended-private-key', m.index, m[0])
  }

  // 64 hex chars with a key-ish word just before it (pubkeys, hashes and txids have no such word).
  for (const m of text.matchAll(/(priv(?:ate)?[_-]?key|privkey|secret(?:[_-]?key)?|seed|wif|mnemonic|\bsk)\b["'`]?\s*[:=,(]\s*["'`]?(?:0x)?([0-9a-fA-F]{64})(?![0-9a-fA-F])/gi)) {
    add('hex-private-key', m.index, m[2])
  }

  // BIP39: 12+ wordlist words separated by spaces/commas/quotes. The bundled wordlist itself is
  // strictly sorted; a real phrase is not (and the classic test phrase repeats "abandon").
  for (const m of text.matchAll(/[a-z]{3,8}(?:(?:\s+|\\n|["'`]?\s*,\s*["'`]?)[a-z]{3,8}){11,}/g)) {
    const words = m[0].split(/\\n|[^a-z]+/).filter(Boolean)
    let run = []
    const flush = () => {
      if (run.length >= 12) {
        const sorted = run.every((w, i) => i === 0 || run[i - 1] < w)
        if (!sorted) add('bip39-mnemonic', m.index, run.slice(0, 2).join(' ') + ' ... ' + run.length + ' words')
      }
      run = []

    }
    for (const w of words) { if (WORDS.has(w)) run.push(w); else flush() }
    flush()
  }

  // RPC credentials and HTTP Basic auth.
  for (const m of text.matchAll(/-?\b(rpcuser|rpcpassword|rpcauth)\s*=\s*[^\s"'`&]{1,}/gi)) add('rpc-credential', m.index, m[0])
  for (const m of text.matchAll(/\bBasic\s+([A-Za-z0-9+/]{8,}={0,2})(?![A-Za-z0-9+/=])/g)) {
    const dec = Buffer.from(m[1], 'base64').toString('latin1')
    if (/^[\x20-\x7e]+:[\x20-\x7e]*$/.test(dec)) add('basic-auth', m.index, m[0])
  }
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s/:@"'`<>]+:[^\s/@"'`<>]+@[^\s/"'`<>]+/gi)) add('url-credentials', m.index, m[0])

  // PEM keys and .env style secret assignments.
  for (const m of text.matchAll(/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g)) add('pem-private-key', m.index, m[0])
  for (const m of text.matchAll(/^\s*(?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|MNEMONIC|RPC_?PASS)[A-Z0-9_]*\s*=\s*\S+/gm)) {
    add('env-secret', m.index, m[0])
  }
  return hits
}

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* files(p)
    else if (e.isFile()) yield p
  }
}

/** Scan every file under `dir`; returns all findings (empty = clean). */
export function scanDir(dir) {
  const root = resolve(dir)
  if (!statSync(root).isDirectory()) throw new Error(`${dir} is not a directory`)
  const hits = []
  let count = 0
  for (const f of files(root)) {
    count++
    const rel = relative(root, f)
    const base = basename(f)
    if (/^\.env(\.|$)/.test(base) || base.endsWith('.env')) hits.push({ file: rel, line: 0, kind: 'env-file', sample: base })
    if (/^(\.npmrc|\.netrc|id_rsa|id_ed25519|.*\.pem|.*\.key|wallet\.dat)$/.test(base)) hits.push({ file: rel, line: 0, kind: 'secret-file', sample: base })
    if (BINARY.has(extname(f).toLowerCase())) continue
    hits.push(...scanText(readFileSync(f, 'utf8'), rel))
  }
  return { files: count, hits }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? 'dist'
  let r
  try { r = scanDir(dir) } catch (e) { console.error(`scan-dist: ${e.message}`); process.exit(2) }
  if (r.hits.length) {
    console.error(`scan-dist: ${r.hits.length} finding(s) in ${dir} (${r.files} files):`)
    for (const h of r.hits) console.error(`  ${h.kind}  ${h.file}${h.line ? ':' + h.line : ''}  ${h.sample}`)
    process.exit(1)
  }
  console.log(`scan-dist: ${dir} clean (${r.files} files scanned)`)
}
