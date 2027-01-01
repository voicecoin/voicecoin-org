#!/usr/bin/env node
// Lists t('…') strings with no Chinese entry in src/zh.ts. Exit 1 when any is missing.
// Usage: node scripts/check-zh.mjs [file ...]   (default: Home, Mining, Download, Layout)
import { readFileSync } from 'node:fs'

const files = process.argv.slice(2).length ? process.argv.slice(2) : [
  'src/pages/Home.tsx', 'src/pages/Mining.tsx', 'src/pages/Download.tsx', 'src/components/Layout.tsx',
]
const zhSrc = readFileSync('src/zh.ts', 'utf8')
const keys = new Set()
for (const m of zhSrc.matchAll(/^\s*("(?:\\.|[^"\\])*")\s*:/gm)) keys.add(JSON.parse(m[1]))

let missing = 0
for (const f of files) {
  const used = new Set()
  for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) used.add(m[2].replace(/\\(.)/g, '$1'))
  const miss = [...used].filter((s) => !keys.has(s))
  missing += miss.length
  console.log(`${f}: ${used.size} t() strings, ${miss.length} missing`)
  for (const s of miss) console.log(`  - ${s}`)
}
console.log(`check:zh: ${missing} missing`)
process.exit(missing ? 1 : 0)
