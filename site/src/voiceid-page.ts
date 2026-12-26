import { escapeHtml } from './html.ts';
import { FIXTURES } from './fixtures.ts';
import { t } from './i18n.ts';
import { createHttpResolver, createMockResolver, MODELS, type Attribution, type ResolveResult, type Resolver, type VoiceIdRecord } from './resolver.ts';

// The gateway URL is a build-time setting; without it the page uses sample data.
const gateway = import.meta.env.VITE_RESOLVER_URL as string | undefined;
const resolver: Resolver = gateway ? createHttpResolver(gateway) : createMockResolver(FIXTURES, 150);

const form = document.querySelector<HTMLFormElement>('form.lookup')!;
const input = form.querySelector<HTMLInputElement>('input[name="name"]')!;
const out = document.querySelector<HTMLElement>('#result')!;
const banner = document.querySelector<HTMLElement>('#source')!;
let last: ResolveResult | null = null;

const ATTR_TEXT: Record<Attribution, [string, string]> = {
  SELF_PUBLISHED: ['由该域名当前的密钥签名，并标记为“自行发布”。', "Signed by this domain's current key and marked self-published."],
  OWNER_SIGNED: ['由该域名当前的密钥签名，未标记为自行发布。', "Signed by this domain's current key, not marked self-published."],
  UNSIGNED: ['未签名。只有域名主人设置的指向把两者连在一起。', "Not signed. Only the domain holder's pointer links the two."],
  OTHER_DOMAIN: ['签名是为另一个域名做的。', 'Signed for a different domain.'],
  OWNER_CANNOT_SIGN: ['域名由无法签名消息的脚本持有。', 'The domain is held by a script that cannot sign messages.'],
  NOT_OWNER: ['签名不是来自该域名当前的密钥（例如前任主人）。', "The signature is not from this domain's current key (for example a previous holder)."],
};

function row(dt: string, dd: string): string {
  return `<dt>${dt}</dt><dd>${dd}</dd>`;
}

function renderRecord(r: VoiceIdRecord): string {
  const left = r.expire_height - r.tip_height;
  const expiry = r.expired
    ? `<span class="badge warn">${t('已过期', 'expired')}</span> ${r.expire_height.toLocaleString('en-US')}`
    : `${r.expire_height.toLocaleString('en-US')} <span class="note">(${t(`还剩 ${left.toLocaleString('en-US')} 个区块`, `${left.toLocaleString('en-US')} blocks left`)})</span>`;
  let html = `<h2><code>${escapeHtml(r.name)}</code></h2><dl>`;
  html += row(t('持有地址', 'Owner'), `<code>${escapeHtml(r.owner)}</code>`);
  html += row(t('到期高度', 'Expiry height'), expiry);
  for (const [k, v] of Object.entries(r.addr)) html += row(`${t('收款地址', 'Address')} (${escapeHtml(k)})`, `<code>${escapeHtml(v)}</code>`);
  const v = r.voiceprint;
  if (!v) {
    html += row(t('声纹', 'Voiceprint'), t('这个名字没有指向声纹。', 'This name points to no voiceprint.'));
    return html + '</dl>';
  }
  const model = MODELS[v.model];
  const [zh, en] = ATTR_TEXT[v.attribution];
  const self = v.attribution === 'SELF_PUBLISHED'
    ? `<span class="badge ok">${t('是', 'yes')}</span>`
    : `<span class="badge">${t('否', 'no')}</span>${v.self_published ? ` <span class="note">${t('（铭文带有标记，但签名不是当前主人的）', '(the inscription carries the flag, but not from the current holder)')}</span>` : ''}`;
  html += row(t('声纹铭文', 'Inscription'), `<code>vi:${escapeHtml(v.hash)}</code>`);
  html += row(t('模型', 'Model'), escapeHtml(model ? model.name : `unknown (${v.model})`));
  html += row(t('大小', 'Size'), t(`声纹 ${v.embedding_bytes} 字节，铭文共 ${v.value_bytes} 字节`, `${v.embedding_bytes} B template, ${v.value_bytes} B inscription`));
  html += row(t('自行发布', 'Self-published'), self);
  html += row(t('归属', 'Attribution'), `<code>${v.attribution}</code> ${t(zh, en)}`);
  html += row(t('铭刻交易', 'Inscribed in'), `<code>${escapeHtml(v.txid)}</code> @ ${v.height.toLocaleString('en-US')}${v.name_expired ? ` <span class="note">${t('（vi: 名字已过期，内容从区块历史读取）', '(vi: name expired; read from block history)')}</span>` : ''}`);
  html += '</dl>';
  html += `<p class="note">${t('签名只说明这条记录由该域名的密钥发布，不说明是谁的声音。链不认证任何人。', "A signature only shows that the domain's key published this record. It does not show whose voice it is. The chain authenticates no one.")}</p>`;
  return html;
}

function render(res: ResolveResult | null): void {
  banner.textContent = resolver.kind === 'mock'
    ? t('示例数据：尚未连接节点。可试 alice.voice、bob.voice、www.alice.voice、old.voice。', 'Sample data: no node connected yet. Try alice.voice, bob.voice, www.alice.voice, old.voice.')
    : t('数据来自只读网关。最可靠的方式仍是查询你自己的节点。', 'Data from a read-only gateway. Your own node is still the one to trust.');
  input.placeholder = 'alice.voice';
  if (!res) { out.innerHTML = ''; return; }
  switch (res.status) {
    case 'ok': out.innerHTML = renderRecord(res.record); break;
    case 'not_found': out.innerHTML = `<p>${t(`<code>${escapeHtml(res.name)}</code> 没有注册，或已过期。`, `<code>${escapeHtml(res.name)}</code> is not registered, or has expired.`)}</p>`; break;
    case 'invalid': out.innerHTML = `<p class="error">${t('名字格式不对：', 'Invalid name: ')}${escapeHtml(res.reason)}</p>`; break;
    case 'error': out.innerHTML = `<p class="error">${t('查询失败：', 'Lookup failed: ')}${escapeHtml(res.message)}</p>`; break;
  }
}

async function lookup(name: string): Promise<void> {
  out.setAttribute('aria-busy', 'true');
  last = await resolver.resolve(name);
  out.removeAttribute('aria-busy');
  render(last);
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = input.value;
  const url = new URL(location.href);
  url.searchParams.set('name', name.trim());
  history.replaceState(null, '', url);
  void lookup(name);
});

document.addEventListener('langchange', () => render(last));

const initial = new URL(location.href).searchParams.get('name');
render(null);
if (initial) {
  input.value = initial;
  void lookup(initial);
}
