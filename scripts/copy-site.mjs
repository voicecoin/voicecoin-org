// Copy the static website build (site/dist) into dist/site/ and rebase its
// absolute links under /site/. /download stays single-sourced in Download.tsx.
import { cpSync, readdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const src = 'site/dist', out = 'dist/site'
if (!existsSync(src)) { console.error('copy-site: site/dist missing'); process.exit(1) }
rmSync(out, { recursive: true, force: true })
cpSync(src, out, { recursive: true })
rmSync(join(out, 'download.html'), { force: true })

let bad = 0
const walk = (d) => readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const p = join(d, e.name)
  if (e.isDirectory()) return walk(p)
  if (!p.endsWith('.html')) return
  let h = readFileSync(p, 'utf8')
  h = h.replace(/(href|src)="\/download\.html"/g, '$1="/download"')
       .replace(/(href|src)="\/(?!site\/|download"|wallet|register|\/)/g, '$1="/site/')
  // Adam #2: static only — no inline <script>, no on*= handlers
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(h) || /\son[a-z]+\s*=/i.test(h)) { console.error(`copy-site: inline script/handler in ${p}`); bad++ }
  writeFileSync(p, h)
})
walk(out)
if (bad) process.exit(1)
console.log('copy-site: ok ->', out)
