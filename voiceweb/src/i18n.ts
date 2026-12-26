export type Lang = 'zh' | 'en';

export function currentLang(): Lang {
  return document.documentElement.classList.contains('l-en') ? 'en' : 'zh';
}

export function setLang(lang: Lang): void {
  const h = document.documentElement;
  h.classList.remove('l-zh', 'l-en');
  h.classList.add(`l-${lang}`);
  h.lang = lang === 'zh' ? 'zh-CN' : 'en';
  try {
    localStorage.setItem('vc-lang', lang);
  } catch {
    /* private mode: the choice just is not remembered */
  }
  document.dispatchEvent(new CustomEvent('langchange', { detail: lang }));
}

/** Pick the string for the current language. */
export function t(zh: string, en: string): string {
  return currentLang() === 'zh' ? zh : en;
}
