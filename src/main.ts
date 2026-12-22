import './styles.css';
import { currentLang, setLang } from './i18n.ts';
import { startSpinner } from './spinner.ts';

const page = document.body.dataset.page;
for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-nav]')) {
  if (a.dataset.nav === page) a.setAttribute('aria-current', 'page');
}

document.querySelector('[data-lang-toggle]')?.addEventListener('click', () => {
  setLang(currentLang() === 'zh' ? 'en' : 'zh');
});

for (const img of document.querySelectorAll<HTMLImageElement>('img[data-spinner]')) startSpinner(img);
