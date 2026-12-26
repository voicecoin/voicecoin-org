// English and Chinese. The English text is the key: t('Search') shows '搜索' in Chinese and
// falls back to the English when a line has no translation yet. tests/unit/i18n.test.ts
// fails if any t('…') in src has no Chinese entry. Protocol text (what gets signed) is
// never passed through t(): it stays the wallet's exact English.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ZH } from './zh'

export type Lang = 'en' | 'zh'
export const LANG_KEY = 'voicecoin-lang/v1'

type Vars = Record<string, string | number>
export type T = (en: string, vars?: Vars) => string

function fill(s: string, vars?: Vars): string {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s
}

export function translate(lang: Lang, en: string, vars?: Vars): string {
  return fill(lang === 'zh' ? (ZH[en] ?? en) : en, vars)
}

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY)
    if (saved === 'en' || saved === 'zh') return saved
  } catch { /* no storage */ }
  return typeof navigator !== 'undefined' && /^zh\b/i.test(navigator.language) ? 'zh' : 'en'
}

interface Ctx { lang: Lang; setLang(l: Lang): void; t: T }
const LangCtx = createContext<Ctx>({ lang: 'en', setLang: () => {}, t: (en, vars) => fill(en, vars) })

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang)
  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    try { localStorage.setItem(LANG_KEY, l) } catch { /* no storage */ }
  }, [])
  useEffect(() => { document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en' }, [lang])
  const t = useCallback<T>((en, vars) => translate(lang, en, vars), [lang])
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t])
  return <LangCtx.Provider value={value}>{children}</LangCtx.Provider>
}

export const useLang = (): Ctx => useContext(LangCtx)
export const useT = (): T => useContext(LangCtx).t

/** Header switch: shows the other language. */
export function LangSwitch() {
  const { lang, setLang } = useLang()
  const other: Lang = lang === 'zh' ? 'en' : 'zh'
  return (
    <button type="button" className="lang-switch" data-testid="lang-switch" lang={other === 'zh' ? 'zh-CN' : 'en'}
      onClick={() => setLang(other)} title={other === 'zh' ? '切换到中文' : 'Switch to English'}>
      {other === 'zh' ? '中文' : 'EN'}
    </button>
  )
}
