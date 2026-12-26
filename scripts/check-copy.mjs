// Copy check: run after `vite build`. Fails (exit 1) if the built HTML/JS
// contains price, return or investment promises. Phrase-level and
// case-insensitive, so plain words such as "the chain guarantees" pass.
// Usage: node scripts/check-copy.mjs [dir]   (default: dist)
// Extra phrases: scripts/copy-blacklist-zh.txt (one per line, '#' comments,
// blank lines ignored); override the file with COPY_BLACKLIST=<path>.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(root, process.argv[2] ?? 'dist');
const listFile = resolve(root, process.env.COPY_BLACKLIST ?? 'scripts/copy-blacklist-zh.txt');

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

// External wordlist: missing file is fine (built-ins still apply).
const EXTRA = existsSync(listFile)
  ? readFileSync(listFile, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+#.*$/, '').trim())
      .filter((l) => l && !l.startsWith('#'))
  : [];
const PHRASES = [...new Set([...BANNED, ...EXTRA])];

// Match each phrase with any run of whitespace (or an HTML tag) between words.
// CJK has no spaces, so tags may also sit between two CJK characters
// (e.g. "可<b>兑换</b>" still matches "可兑换").
const esc = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CJK = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;
const word = (w) =>
  [...w].map((c, i, a) => (i && CJK.test(c) && CJK.test(a[i - 1]) ? '(?:<[^>]*>)*' : '') + esc(c)).join('');
// Guards for short phrases that sit inside ordinary words. "上所" (slang for
// an exchange listing) also appears in 以上所有 / 马上所有 / 上所述 / 上所示, so it
// does not match after 以, or before 有/述/示/列/说.
export const GUARDS = {
  '上所': { notBefore: '以', notAfter: '有述示列说' },
};
const guarded = (p, body) => {
  const g = GUARDS[p];
  if (!g) return body;
  return (g.notBefore ? `(?<![${esc(g.notBefore)}])` : '') + body + (g.notAfter ? `(?![${esc(g.notAfter)}])` : '');
};
export const patterns = PHRASES.map((p) => ({
  phrase: p,
  re: new RegExp(guarded(p, p.split(/\s+/).map(word).join('(?:\\s|<[^>]*>)+')), 'giu'),
}));
// Phrases found in a string (used by the smoke test).
export const findBanned = (src) => patterns.filter(({ re }) => src.match(re)).map(({ phrase }) => phrase);

function* walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(html?|m?js)$/i.test(name)) yield p;
  }
}

function main() {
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
  console.log(`check-copy: OK, ${files} file(s), ${PHRASES.length} phrases (${BANNED.length} built-in + ${PHRASES.length - BANNED.length} from ${relative(root, listFile)}), no price/return promises`);
}

// Run as a CLI only; importing (smoke test) just loads the patterns.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
