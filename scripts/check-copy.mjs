// Copy check: run after `vite build`. Fails (exit 1) if the built HTML/JS
// contains price, return or investment promises. Phrase-level and
// case-insensitive, so plain words such as "the chain guarantees" pass.
// Usage: node scripts/check-copy.mjs [dir]   (default: dist)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(root, process.argv[2] ?? 'dist');

export const BANNED = [
  'guaranteed return',
  'guaranteed profit',
  'to the moon',
  'price will rise',
  'price will go up',
  'investment opportunity',
  'risk-free',
  'passive income',
  '升值',
  '回报',
  '稳赚',
  '保本',
  '暴富',
];

// Match each phrase with any run of whitespace (or an HTML tag) between words.
const patterns = BANNED.map((p) => ({
  phrase: p,
  re: new RegExp(
    p
      .split(/\s+/)
      .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('(?:\\s|<[^>]*>)+'),
    'giu',
  ),
}));

function* walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(html?|m?js)$/i.test(name)) yield p;
  }
}

if (!existsSync(dir)) {
  console.error(`check-copy: ${dir} not found; run the build first`);
  process.exit(2);
}

let files = 0;
const hits = [];
for (const file of walk(dir)) {
  files++;
  const src = readFileSync(file, 'utf8');
  for (const { phrase, re } of patterns) {
    for (const m of src.matchAll(re)) {
      const line = src.slice(0, m.index).split('\n').length;
      const around = src.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40).replace(/\s+/g, ' ');
      hits.push(`${relative(root, file)}:${line}: "${phrase}" ... ${around} ...`);
    }
  }
}

if (hits.length) {
  console.error(`check-copy: FAIL, ${hits.length} banned phrase(s) in ${files} file(s):`);
  for (const h of hits) console.error(`  ${h}`);
  process.exit(1);
}
console.log(`check-copy: OK, ${files} file(s), ${BANNED.length} phrases, no price/return promises`);
