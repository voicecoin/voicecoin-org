// Wallet session for the whole site. The recovery phrase and pending name salts live only
// in an AES-GCM vault in localStorage, encrypted with the user's passphrase; while unlocked
// the key stays in memory. Nothing secret is ever sent to the gateway.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { GatewayBackend, gatewayUrl, saveGateway } from '../lib/gateway'
import { Account } from '../core/keys'
import { Wallet, type PendingName } from '../core/wallet'
import { createVault, openVault, parseVaultFile, seal, type OpenVault, type VaultFile } from '../core/vault'
import type { Network } from '../core/networks'

interface VaultData { mnemonic: string; pending: PendingName[] }

type Status = 'loading' | 'none' | 'locked' | 'unlocked'
/** none: no gateway set up (the normal case on the public site); unreachable: set up but not answering. */
export type NodeState = 'none' | 'connecting' | 'online' | 'unreachable'

interface Ctx {
  net: Network | null
  backend: GatewayBackend | null
  online: boolean
  node: NodeState
  /** Gateway base URL in use ('' = same origin in dev), or null when none is set up. */
  gateway: string | null
  /** Save the user's own gateway URL (null clears it) and reconnect. */
  setGateway(url: string | null): void
  tip: number
  status: Status
  wallet: Wallet | null
  /** Bumped after every wallet change so views re-read balances and names. */
  version: number
  error: string
  create(mnemonic: string, passphrase: string): Promise<void>
  unlock(passphrase: string): Promise<void>
  lock(): void
  forget(): void
  refresh(): Promise<void>
  exportVault(): string | null
}

const WalletCtx = createContext<Ctx | null>(null)
const storeKey = (net: Network) => `voicecoin-vault/v1/${net.id}`

export function WalletProvider({ children }: { children: ReactNode }) {
  const [backend, setBackend] = useState<GatewayBackend | null>(null)
  const [online, setOnline] = useState(false)
  const [gateway, setGatewayState] = useState<string | null>(() => gatewayUrl())
  const [node, setNode] = useState<NodeState>(() => (gatewayUrl() === null ? 'none' : 'connecting'))
  const [tip, setTip] = useState(0)
  const [status, setStatus] = useState<Status>('loading')
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  const vault = useRef<OpenVault<VaultData> | null>(null)
  const net = backend?.network ?? null

  // Connect, then follow the tip. Re-sync the wallet when a block arrives.
  useEffect(() => {
    if (gateway === null) { setNode('none'); setOnline(false); return }
    let stop = false
    let last = -1
    const tick = async () => {
      try {
        const b = backend ?? (await GatewayBackend.connect())
        if (!backend) {
          setBackend(b)
          setStatus(localStorage.getItem(storeKey(b.network)) ? 'locked' : 'none')
        }
        const t = await b.getTip()
        if (stop) return
        setOnline(true)
        setNode('online')
        setTip(t.height)
        if (t.height !== last) last = t.height
      } catch {
        if (!stop) { setOnline(false); setNode('unreachable') }
      }
    }
    tick()
    const id = setInterval(tick, 4000)
    return () => { stop = true; clearInterval(id) }
  }, [backend, gateway])

  const setGateway = useCallback((url: string | null) => {
    saveGateway(url) // throws on a bad URL; the caller shows the message
    const g = gatewayUrl()
    vault.current = null
    setWallet(null)
    setBackend(null)
    setOnline(false)
    setStatus('loading')
    setNode(g === null ? 'none' : 'connecting')
    setGatewayState(g)
  }, [])

  const refresh = useCallback(async () => {
    if (!wallet) return
    try {
      await wallet.sync()
      await wallet.prunePending()
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
    setVersion((v) => v + 1)
  }, [wallet])

  useEffect(() => { if (wallet) refresh() }, [tip, wallet, refresh])

  const open = useCallback(async (v: OpenVault<VaultData>, b: GatewayBackend) => {
    vault.current = v
    const account = Account.fromMnemonic(v.data.mnemonic, b.network)
    const w = new Wallet(account, b, v.data.pending, {
      savePending: async (pending) => {
        const cur = vault.current
        if (!cur) throw new Error('Wallet is locked.')
        const data = { ...cur.data, pending }
        const file = await seal(data, cur.key, cur.file)
        localStorage.setItem(storeKey(b.network), JSON.stringify(file))
        vault.current = { data, key: cur.key, file }
      },
    })
    setWallet(w)
    setStatus('unlocked')
    await w.sync().catch((e) => setError((e as Error).message))
    setVersion((x) => x + 1)
  }, [])

  const create = useCallback(async (mnemonic: string, passphrase: string) => {
    if (!backend) throw new Error('Not connected to the Voicecoin network yet.')
    Account.fromMnemonic(mnemonic, backend.network) // validates the phrase
    const v = await createVault<VaultData>({ mnemonic, pending: [] }, passphrase)
    localStorage.setItem(storeKey(backend.network), JSON.stringify(v.file))
    await open(v, backend)
  }, [backend, open])

  const unlock = useCallback(async (passphrase: string) => {
    if (!backend) throw new Error('Not connected to the Voicecoin network yet.')
    const raw = localStorage.getItem(storeKey(backend.network))
    if (!raw) throw new Error('No wallet on this device.')
    const v = await openVault<VaultData>(parseVaultFile(raw) as VaultFile, passphrase)
    await open(v, backend)
  }, [backend, open])

  const lock = useCallback(() => {
    vault.current = null
    setWallet(null)
    setStatus(backend && localStorage.getItem(storeKey(backend.network)) ? 'locked' : 'none')
  }, [backend])

  const forget = useCallback(() => {
    if (backend) localStorage.removeItem(storeKey(backend.network))
    vault.current = null
    setWallet(null)
    setStatus('none')
  }, [backend])

  const exportVault = useCallback(() => (backend ? localStorage.getItem(storeKey(backend.network)) : null), [backend])

  const value = useMemo<Ctx>(() => ({ net, backend, online, node, gateway, setGateway, tip, status, wallet, version, error, create, unlock, lock, forget, refresh, exportVault }),
    [net, backend, online, node, gateway, setGateway, tip, status, wallet, version, error, create, unlock, lock, forget, refresh, exportVault])
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>
}

export function useWallet(): Ctx {
  const c = useContext(WalletCtx)
  if (!c) throw new Error('useWallet outside WalletProvider')
  return c
}
