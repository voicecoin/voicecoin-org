# voicecoin-website

Static, bilingual (zh/en) site for www.voiceweb.org. Vite + TypeScript, no framework.
Part of VoiceCoin. The ideal on the home page is rendered verbatim from `content/VOICECOIN.md`
(a copy of `../voicecoin/VOICECOIN.md`; the smoke test fails if the two drift).

## Run

```sh
npm install
npm run dev       # http://localhost:5173
npm run build     # tsc --noEmit + vite build -> dist/
npm run preview   # http://localhost:4173 (serves dist/)
npm test          # build + scripts/smoke.mjs
```

Node >= 22.18 (tested with 23.5 and 24). On this Mac the `node` from ChatGPT.app is first on PATH and
cannot load Vite's native rolldown binding (code signature Team ID mismatch); use Homebrew's:
`PATH=/opt/homebrew/bin:$PATH npm test`.

## Pages

| file            | content                                                                    |
|-----------------|----------------------------------------------------------------------------|
| `index.html`    | the ideal (zh + en), how it works (name -> vi:hash -> voiceprint), logo animation |
| `voiceid.html`  | VoiceID lookup (`?name=alice` works as a shareable link)                    |
| `download.html` | voicecoin-qt / voicecoind placeholders, web wallet link `/wallet/`, signature check |
| `docs.html`     | supply table, renewal, guaranteed vs not guaranteed, run your own node      |

Shared head/header/footer live in `partials/` and are inlined at build time (`vite.config.ts`),
so every page is complete HTML without JavaScript. Language: `<span class="zh">` / `<span class="en">`
pairs; `html.l-zh` / `html.l-en` hides the other one; the choice is kept in `localStorage['vc-lang']`.

## Resolver contract

The lookup page only knows `Resolver` (`src/resolver.ts`). Without configuration it uses
`createMockResolver(FIXTURES)` (`src/fixtures.ts`, labelled as sample data in the UI). Set
`VITE_RESOLVER_URL=https://gateway.example` at build time to use `createHttpResolver`, which calls:

```
GET <VITE_RESOLVER_URL>/v1/voiceid/<name>      name normalised, e.g. alice.voice or www.alice.voice
200 -> VoiceIdRecord (JSON below)    404 -> not registered or expired    other -> error
```

```json
{
  "name": "alice.voice",
  "chain": "main",
  "tip_height": 120000,
  "owner": "vc1q...",
  "height": 101200,
  "expire_height": 153760,
  "expired": false,
  "addr": { "vc": "vc1q..." },
  "voiceprint": {
    "hash": "<64 lowercase hex>",
    "model": 1,
    "embedding_bytes": 192,
    "value_bytes": 277,
    "self_published": true,
    "attribution": "SELF_PUBLISHED",
    "signed_domain": "alice.voice",
    "txid": "<64 hex>",
    "height": 101180,
    "name_expired": false
  }
}
```

How the gateway fills it (read-only, from its own node):

| field                         | source                                                                      |
|-------------------------------|-----------------------------------------------------------------------------|
| `owner`, `height`, `expired`  | `name_show "dns:<name>"`: `address`, `height`, `expired`                     |
| `expire_height`               | `tip_height + expires_in` from the same call                               |
| `addr`, `voiceprint.hash`     | the domain value parsed as VoiceID JSON `{"vi":"<hex>","addr":{...}}`       |
| `voiceprint.*`                | `name_show "vi:<hash>"` (or the inscribing tx from block history if expired), parsed and re-checked with the format v2 rules; `attribution` = `ResolveVoiceprint` result (`SELF_PUBLISHED`, `OWNER_SIGNED`, `UNSIGNED`, `OTHER_DOMAIN`, `OWNER_CANNOT_SIGN`, `NOT_OWNER`) |
| `voiceprint`                  | `null` when the domain value has no `vi` member                             |

The client rejects answers that do not match this shape (`isVoiceIdRecord`) or whose `name` differs
from the one asked. `self_published` is the raw flag; the UI shows "self-published: yes" only when
`attribution` is `SELF_PUBLISHED`.

## Copy rules

Plain and brief. No price, investment or returns talk. Never say a signature proves a real human
voice: it only shows the domain key published the record. Say that inscriptions are public and
permanent. `scripts/smoke.mjs` checks the built pages for these.

## Brand assets

`public/img/` is copied unchanged from branch `legacy-v0.10.4` of `../voicecoin`: `voicecoin.png`
(also `public/favicon.png`), `splash.png`, `about.png`, explorer `logo.png`, and
`spinner/spinner-000..034.png` (the 35-frame logo animation, played by `src/spinner.ts`).

## Look

The style follows the original www.voiceweb.org VOICECOIN page, rebuilt in `src/styles.css` with no
Bootstrap, jQuery, Vue, icon fonts or analytics: purple gradient hero (`#5b32b4`, `#9b69e4`, `#7873ed`,
`#a865e1`) with the welcome illustration, white sections with a pink (`#fb397d`) line under headings,
grey text `#726a84`, pill buttons with one square corner, centered white footer (icons, menu, hover
`#4a7aec`). Fonts are Cabin (400/500/700) and Montserrat 500, latin subsets bundled from
`@fontsource/*` (OFL), with PingFang SC / Microsoft YaHei for Chinese. No request leaves the site
except the home video, which streams from `https://www.voiceweb.org/video/video-1.mp4`
(`preload="none"`, 9 MB, not in the repo): keep that file on the host when this site is deployed.

From the original site: `public/img/voicecoin-logo.png` (header logo, white) and
`public/img/welcome-img-2.svg` (hero illustration; checked to contain no script).
