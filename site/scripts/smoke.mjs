// Smoke test: run after `vite build`. Checks the built pages and the resolver
// (against the mock and a fake gateway). Exit code 1 on any failure.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHttpResolver, createMockResolver, isVoiceIdRecord, normalizeVoiceName } from '../src/resolver.ts';
import { FIXTURES } from '../src/fixtures.ts';
import { parseIdeal } from '../build/ideal.ts';
import { escapeHtml } from '../src/html.ts';
import { COIN, schedule } from '../src/supply.ts';
import { findBanned } from './check-copy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
let failed = 0;
let passed = 0;
function check(name, cond, detail = '') {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}
const html = (p) => readFileSync(join(dist, p), 'utf8');
const text = (h) => h.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// 1. Pages exist, are complete, carry header, footer and both languages.
const PAGES = ['index.html', 'voiceid.html', 'download.html', 'docs.html'];
for (const p of PAGES) {
  check(`${p} built`, existsSync(join(dist, p)));
  if (!existsSync(join(dist, p))) continue;
  const h = html(p);
  check(`${p} includes resolved`, !h.includes('<!--#'));
  check(`${p} has header`, h.includes('class="site-header"') && h.includes('data-lang-toggle'));
  check(`${p} footer: open source`, h.includes('Open source.') && h.includes('开源。'));
  check(`${p} footer: run your own node`, h.includes('run your own node') && h.includes('运行你自己的节点'));
  check(`${p} bilingual`, h.includes('class="zh"') && h.includes('class="en"'));
  check(`${p} has a title`, /<title>[^<]+<\/title>/.test(h));
  // Every local asset the page references exists in dist.
  for (const [, url] of h.matchAll(/(?:src|href)="(\/[^"#?]*)"/g)) {
    const target = url.endsWith('/') ? null : join(dist, url);
    if (target && !url.startsWith('/wallet')) check(`${p} asset ${url}`, existsSync(target));
  }
  // Copy rules: no price or investment talk, never claim a signature proves a voice.
  const tx = text(h);
  for (const bad of [/\bprice/i, /\binvest/i, /\bprofit/i, /\breturn on\b/i, /\bmoon\b/i, /投资/, /收益/, /价格/, /回报/, /升值/]) {
    check(`${p} copy has no ${bad}`, !bad.test(tx));
  }
  // "工作量证明" is proof of work, the only allowed use.
  check(`${p} never says "prove"`, !/\bprov(e|es|en|ing)\b|证明/i.test(tx.replaceAll("工作量证明", "")));
}

// 1b. Domain: www.voiceweb.org everywhere, the old domain nowhere.
const SITE = 'https://www.voiceweb.org';
const home0 = html('index.html');
const URLS = { 'index.html': '/', 'voiceid.html': '/voiceid.html', 'download.html': '/download.html', 'docs.html': '/docs.html' };
for (const [p, path] of Object.entries(URLS)) {
  const h = html(p);
  check(`${p} canonical ${SITE}${path}`, h.includes(`<link rel="canonical" href="${SITE}${path}" />`));
  check(`${p} og:url`, h.includes(`<meta property="og:url" content="${SITE}${path}" />`));
}
const sitemap = html('sitemap.xml');
for (const path of Object.values(URLS)) check(`sitemap has ${path}`, sitemap.includes(`<loc>${SITE}${path}</loc>`));
check('robots points to sitemap', html('robots.txt').includes(`Sitemap: ${SITE}/sitemap.xml`));
check('package.json names the domain', readFileSync(join(root, 'package.json'), 'utf8').includes('www.voiceweb.org'));
for (const f of [...PAGES, 'sitemap.xml', 'robots.txt']) check(`${f} has no voicecoin.com`, !html(f).includes('voicecoin.com'));
check('README has no voicecoin.com', !readFileSync(join(root, 'README.md'), 'utf8').includes('voicecoin.com'));

// 1c. Look of the original www.voiceweb.org, rebuilt without third-party code.
const css = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(dist, 'assets', f), 'utf8')).join('\n');
for (const c of ['#5b32b4', '#7873ed', '#a865e1', '#fb397d', '#cec1f4', '#726a84', '#4a7aec']) check(`css palette ${c}`, css.toLowerCase().includes(c));
check('css Cabin + YaHei fallback', css.includes('Cabin') && css.includes('Microsoft YaHei'));
check('fonts are local woff2', readdirSync(join(dist, 'assets')).some((f) => /^cabin-latin-400-normal.*\.woff2$/.test(f)) && !/fonts\.googleapis|fonts\.gstatic/.test(css));
for (const p of PAGES) {
  const h = html(p);
  check(`${p} no third-party scripts`, ![...h.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].some(([, u]) => !u.startsWith('/')));
  check(`${p} no external stylesheets`, ![...h.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].some(([, u]) => !u.startsWith('/')));
  for (const bad of ['googletagmanager', 'UA-121941285', 'jquery', 'bootstrap', 'cdn.jsdelivr', 'vue.js', 'fontawesome']) check(`${p} has no ${bad}`, !h.toLowerCase().includes(bad.toLowerCase()));
  check(`${p} header logo`, h.includes('src="/img/voicecoin-logo.png"'));
  check(`${p} footer icons + menu`, h.includes('class="footer-social"') && h.includes('class="footer-menu"'));
}
check('home hero illustration', home0.includes('class="hero"') && home0.includes('src="/img/welcome-img-2.svg"'));
// Self-hosted so CSP media-src 'self' covers it (9.06 MB, sha256 1ff7071c...).
check('home video is self-hosted, lazy', home0.includes('src="/video/video-1.mp4"') && home0.includes('preload="none"') && !home0.includes('voiceweb.org/video'));
check('video shipped in dist', existsSync(join(dist, 'video/video-1.mp4')));
check('legacy brand assets', ['img/voicecoin-logo.png', 'img/welcome-img-2.svg'].every((f) => existsSync(join(dist, f))));
check('welcome svg has no script', !/<script|\son\w+=|<foreignObject/i.test(html('img/welcome-img-2.svg')));

// 2. Home: the ideal verbatim in both languages, diagram, animation.
const md = readFileSync(join(root, 'content/VOICECOIN.md'), 'utf8');
// content/VOICECOIN.md is now the only copy of the ideal (it was removed from the node repo).
const home = html('index.html');
const parts = parseIdeal(md);
check('ideal has zh and en', parts.map((p) => p.lang).join() === 'zh,en');
for (const part of parts) {
  check(`ideal ${part.lang} has 7 points`, part.items.length === 7, String(part.items.length));
  for (const s of [part.title, part.lead, ...part.items.flatMap((i) => [i.head, i.text])]) {
    check(`home has ideal text "${s.slice(0, 24)}…"`, home.includes(escapeHtml(s)));
  }
}
check('home diagram', ['alice.voice', 'vi:&lt;sha256&gt;', 'voiceprint'].every((s) => home.includes(s)));
check('home says public and permanent', home.includes('public and permanent') && home.includes('公开且永久'));
check('home logo animation element', home.includes('data-spinner'));
for (let i = 0; i < 35; i++) {
  const f = `img/spinner/spinner-${String(i).padStart(3, '0')}.png`;
  check(`frame ${f}`, existsSync(join(dist, f)));
}
check('brand assets', ['img/voicecoin.png', 'img/splash.png', 'img/about.png', 'img/logo.png'].every((f) => existsSync(join(dist, f))));

// 3. Download and docs content.
const dl = html('download.html');
check('download: qt, web wallet, verify', dl.includes('voicecoin-qt') && dl.includes('href="https://www.voicecoin.org/wallet"') && dl.includes('id="verify"') && dl.includes('SHA256SUMS.asc'));
const docs = html('docs.html');
check('docs: supply table', docs.includes('class="supply"') && docs.includes('50,000') && docs.includes('210,000'));
check('docs: renewal', docs.includes('52,560'));
check('docs: guarantees', docs.includes('id="guarantees"') && docs.includes('authenticates no one'));
const eras = schedule();
const cap = eras[eras.length - 1].cumulative;
check('supply cap <= 21e9', cap <= 21_000_000_000n * COIN);
check('supply cap > 20,999,999,999', cap > 20_999_999_999n * COIN);

// 4. Resolver: names, mock, fake gateway.
const norm = (s) => normalizeVoiceName(s);
check('norm alice', norm('alice').ok && norm('alice').name === 'alice.voice');
check('norm case, prefix, dot', norm(' DNS:Alice.Voice. ').name === 'alice.voice');
check('norm subdomain', norm('www.alice.voice').name === 'www.alice.voice');
check('norm rejects 2 sub levels', !norm('a.b.c.voice').ok);
check('norm rejects leading -', !norm('-x.voice').ok);
check('norm rejects underscore', !norm('a_b').ok);
check('norm rejects 64-char label', !norm('a'.repeat(64)).ok);
check('norm accepts 63-char label', norm('a'.repeat(63)).ok);
check('norm rejects empty', !norm('  ').ok);
for (const f of FIXTURES) check(`fixture ${f.name} matches contract`, isVoiceIdRecord(f));

const mock = createMockResolver(FIXTURES);
const a = await mock.resolve('Alice');
check('mock alice ok', a.status === 'ok' && a.record.voiceprint?.attribution === 'SELF_PUBLISHED' && a.record.voiceprint.model === 1);
const b = await mock.resolve('bob.voice');
check('mock bob unsigned fp16', b.status === 'ok' && b.record.voiceprint?.attribution === 'UNSIGNED' && b.record.voiceprint.embedding_bytes === 384);
const w = await mock.resolve('www.alice.voice');
check('mock subdomain without voiceprint', w.status === 'ok' && w.record.voiceprint === null);
check('mock not found', (await mock.resolve('nobody')).status === 'not_found');
check('mock invalid', (await mock.resolve('a.b.c.voice')).status === 'invalid');
if (a.status === 'ok') a.record.owner = 'tampered';
const a2 = await mock.resolve('alice.voice');
check('mock returns copies', a2.status === 'ok' && a2.record.owner !== 'tampered');

const fakeFetch = (routes) => async (url) => {
  const r = routes[url];
  if (!r) return new Response('not found', { status: 404 });
  return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
};
const http = createHttpResolver('https://gw.example/', fakeFetch({
  'https://gw.example/v1/voiceid/alice.voice': { body: FIXTURES[0] },
  'https://gw.example/v1/voiceid/bad.voice': { body: { name: 'bad.voice' } },
  'https://gw.example/v1/voiceid/mismatch.voice': { body: FIXTURES[0] },
  'https://gw.example/v1/voiceid/down.voice': { status: 502, body: {} },
}));
check('http ok', (await http.resolve('alice')).status === 'ok');
check('http 404 -> not_found', (await http.resolve('nobody')).status === 'not_found');
check('http malformed -> error', (await http.resolve('bad')).status === 'error');
check('http name mismatch -> error', (await http.resolve('mismatch')).status === 'error');
check('http 502 -> error', (await http.resolve('down')).status === 'error');
check('http invalid name never fetches', (await http.resolve('a_b')).status === 'invalid');

// Copy check: "上所" (exchange listing) is banned, but not inside 以上所有 etc.
check('copy: 即将上所 is banned', findBanned('即将上所').includes('上所'));
check('copy: 上<b>所</b> is banned', findBanned('下周上<b>所</b>').includes('上所'));
for (const ok of ['以上所有参数都是草案', '马上所有节点', '如上所述', '如上所示']) {
  check(`copy: ${ok} passes`, !findBanned(ok).includes('上所'), findBanned(ok).join(','));
}
check('copy: 上交易所 is banned', findBanned('上交易所').includes('上交易所'));

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
