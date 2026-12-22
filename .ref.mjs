import { chromium } from 'playwright';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
for (const [u,f] of [['https://qtmcoin.org','qtm'],['https://dogecoin.com','doge']]) {
  await p.goto(u, { waitUntil: 'networkidle', timeout: 45000 }).catch(e=>console.log(u, e.message)); await p.waitForTimeout(1500);
  await p.screenshot({ path: `/private/tmp/claude-501/s/584564770127/scratchpad/shots/${f}.png` });
  console.log(f, await p.evaluate(() => { const c=[...document.querySelectorAll('canvas,svg')].slice(0,4).map(e=>e.tagName+' '+e.className?.baseVal+e.className+' '+e.getBoundingClientRect().width); const w=[...document.querySelectorAll('main *, section, .container, div')].map(e=>e.getBoundingClientRect().width).filter(x=>x>800&&x<1440); return {c, widths:[...new Set(w.map(Math.round))].slice(0,8), bg:getComputedStyle(document.body).background.slice(0,200)} }));
}
await b.close();
