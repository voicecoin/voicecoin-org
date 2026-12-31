import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import './styles.css'
import './voicecoin.css'
import { WalletProvider } from './state/wallet'
import { Layout } from './components/Layout'
import { Home } from './pages/Home'
import { SearchPage } from './pages/SearchPage'
import { NamePage } from './pages/NamePage'
import { MyNames } from './pages/MyNames'
import { WalletPage } from './pages/WalletPage'
import { VoiceIDPage } from './pages/VoiceID'
import { Explorer, ExplorerBlock, ExplorerTx } from './pages/Explorer'
import { Download } from './pages/Download'
import { Mining } from './pages/Mining'
import { NeedsNode, NodePage } from './components/NeedsNode'
import { VerifyPage } from './components/SignVerify'
import { LangProvider, useT } from './i18n'

function ScrollTop() {
  const { pathname } = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  return null
}

function NotFound() {
  const t = useT()
  return <div className="page container"><div className="panel"><h3>{t('Page not found')}</h3><Link to="/" className="btn">{t('Home')}</Link></div></div>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LangProvider>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <WalletProvider>
        <ScrollTop />
        <Layout>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/search" element={<NeedsNode><SearchPage /></NeedsNode>} />
            <Route path="/name/:name" element={<NeedsNode><NamePage /></NeedsNode>} />
            <Route path="/names" element={<NeedsNode><MyNames /></NeedsNode>} />
            <Route path="/wallet" element={<WalletPage />} />
            <Route path="/voiceid" element={<NeedsNode><VoiceIDPage /></NeedsNode>} />
            <Route path="/voiceid/:domain" element={<NeedsNode><VoiceIDPage /></NeedsNode>} />
            <Route path="/explorer" element={<NeedsNode><Explorer /></NeedsNode>} />
            <Route path="/explorer/block/:id" element={<NeedsNode><ExplorerBlock /></NeedsNode>} />
            <Route path="/explorer/tx/:txid" element={<NeedsNode><ExplorerTx /></NeedsNode>} />
            <Route path="/download" element={<Download />} />
            <Route path="/mining" element={<Mining />} />
            <Route path="/node" element={<NodePage />} />
            <Route path="/verify" element={<VerifyPage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Layout>
      </WalletProvider>
    </BrowserRouter>
    </LangProvider>
  </StrictMode>,
)
