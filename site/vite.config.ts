import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { renderIdeal } from './build/ideal.ts';
import { renderSupplyTable } from './src/supply.ts';

const root = import.meta.dirname;
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

// Static includes: shared head/header/footer and build-time content, so every
// page ships as complete HTML (readable without JavaScript, indexable).
function includes(): Plugin {
  return {
    name: 'voicecoin-includes',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html
          .replace('<!--#head-->', read('partials/head.html'))
          .replace('<!--#header-->', read('partials/header.html'))
          .replace('<!--#footer-->', read('partials/footer.html'))
          .replace('<!--#ideal-->', renderIdeal(read('content/VOICECOIN.md')))
          .replace('<!--#supply-table-->', renderSupplyTable());
      },
    },
  };
}

export default defineConfig({
  plugins: [includes()],
  build: {
    rollupOptions: {
      input: {
        index: resolve(root, 'index.html'),
        voiceid: resolve(root, 'voiceid.html'),
        download: resolve(root, 'download.html'),
        docs: resolve(root, 'docs.html'),
      },
    },
  },
});
