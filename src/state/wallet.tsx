// Wallet session for the whole site. The recovery phrase and pending name salts live only
// in an AES-GCM vault in localStorage, encrypted with the user's passphrase; while unlocked
// the key stays in memory. Nothing secret is ever sent to the gateway.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { GatewayBackend, gatewayUrl, saveGateway } from '../lib/gateway'
import { Account } from '../core/keys'
import { Wallet, type PendingName } from '../core/wallet'
import { createVault, openVault, parseVaultFile, seal, type OpenVault, type VaultFile } from '../core/vault'
import { NETWORKS, type Network, type NetworkId } from '../core/networks'
import type { Backend } from '../core/backend'
import { NoNodeBackend, chosenNetwork, effectiveNetwork, isOffline, saveNetwork } from '../lib/offline'

interface VaultData { mnemonic: string; pending: PendingName[] }

type Status = 'loading' | 'none' | 'locked' | 'unlocked'
/** none: no gateway set up (the normal case on the public site); unreachable: set up but not answering. */
export type NodeState = 'none' | 'connecting' | 'online' | 'unreachable'

interface Ctx {
  /** Network in effect: the node's when connected, else the user's choice (mainnet by default). Never null. */
  net: Network
  /** The user's choice on this device. */
  chosen: NetworkId
  /** A node is connected and it is on another network than the user's choice. */
  mismatch: boolean
  setNetwork(id: NetworkId): void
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
  const [chosen, setChosen] = useState<NetworkId>(() => chosenNetwork())
  const [tip, setTip] = useState(0)
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  const vault = useRef<OpenVault<VaultData> | null>(null)
  // The site ships the network parameters: without a node the user's choice (mainnet by
  // default) is used; with a node, the node's network wins and a mismatch is shown.
  const { net, mismatch } = effectiveNetwork(chosen, backend?.network ?? null)
  const hasVault = () => !!localStorage.getItem(storeKey(net))
  const [status, setStatus] = useState<Status>(() => (localStorage.getItem(storeKey(NETWORKS[chosenNetwork()])) ? 'locked' : 'none'))

  // Connect, then follow the tip. Re-sync the wallet when a block arrives.
  useEffect(() => {
    if (gateway === null) { setNode('none'); setOnline(false); return }
    let stop = false
    let last = -1
    const tick = async () => {
      try {
        const b = backend ?? (await GatewayBackend.connect())
        if (!backend) setBackend(b)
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

  const makeWallet = useCallback((v: OpenVault<VaultData>, n: Network, b: Backend) => {
    const account = Account.fromMnemonic(v.data.mnemonic, n)
    return new Wallet(account, b, v.data.pending, {
      savePending: async (pending) => {
        const cur = vault.current
        if (!cur) throw new Error('Wallet is locked.')
        const data = { ...cur.data, pending }
        const file = await seal(data, cur.key, cur.file)
        localStorage.setItem(storeKey(n), JSON.stringify(file))
        vault.current = { data, key: cur.key, file }
      },
    })
  }, [])

  // Network changed (user choice or a node on another chain): an unlocked wallet of another
  // network is locked; otherwise show whether this network has a wallet on this device.
  useEffect(() => {
    if (wallet && wallet.net.id !== net.id) { vault.current = null; setWallet(null) }
    if (!wallet || wallet.net.id !== net.id) setStatus(hasVault() ? 'locked' : 'none')
  }, [net.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // A node came up while the wallet is unlocked without one: switch it to the real backend.
  useEffect(() => {
    const v = vault.current
    if (wallet && v && backend && online && isOffline(wallet.backend) && backend.network.id === wallet.net.id) {
      setWallet(makeWallet(v, wallet.net, backend))
    }
  }, [backend, online, wallet, makeWallet])

  const setGateway = useCallback((url: string | null) => {
    saveGateway(url) // throws on a bad URL; the caller shows the message
    const g = gatewayUrl()
    setBackend(null)
    setOnline(false)
    setNode(g === null ? 'none' : 'connecting')
    setGatewayState(g)
  }, [])

  const setNetwork = useCallback((id: NetworkId) => {
    saveNetwork(id)
    setChosen(id)
  }, [])

  const refresh = useCallback(async () => {
    if (!wallet) return
    if (isOffline(wallet.backend)) { setError(''); setVersion((v) => v + 1); return }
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

  const open = useCallback(async (v: OpenVault<VaultData>) => {
    vault.current = v
    const b: Backend = backend && online && backend.network.id === net.id ? backend : new NoNodeBackend(net)
    const w = makeWallet(v, net, b)
    setWallet(w)
    setStatus('unlocked')
    if (!isOffline(b)) await w.sync().catch((e) => setError((e as Error).message))
    setVersion((x) => x + 1)
  }, [backend, online, net, makeWallet])

  const create = useCallback(async (mnemonic: string, passphrase: string) => {
    Account.fromMnemonic(mnemonic, net) // validates the phrase
    const v = await createVault<VaultData>({ mnemonic, pending: [] }, passphrase)
    localStorage.setItem(storeKey(net), JSON.stringify(v.file))
    await open(v)
  }, [net, open])

  const unlock = useCallback(async (passphrase: string) => {
    const raw = localStorage.getItem(storeKey(net))
    if (!raw) throw new Error('No wallet on this device.')
    const v = await openVault<VaultData>(parseVaultFile(raw) as VaultFile, passphrase)
    await open(v)
  }, [net, open])

  const lock = useCallback(() => {
    vault.current = null
    setWallet(null)
    setStatus(localStorage.getItem(storeKey(net)) ? 'locked' : 'none')
  }, [net])

  const forget = useCallback(() => {
    localStorage.removeItem(storeKey(net))
    vault.current = null
    setWallet(null)
    setStatus('none')
  }, [net])

  const exportVault = useCallback(() => localStorage.getItem(storeKey(net)), [net])

  const value = useMemo<Ctx>(() => ({ net, chosen, mismatch, setNetwork, backend, online, node, gateway, setGateway, tip, status, wallet, version, error, create, unlock, lock, forget, refresh, exportVault }),
    [net, chosen, mismatch, setNetwork, backend, online, node, gateway, setGateway, tip, status, wallet, version, error, create, unlock, lock, forget, refresh, exportVault])
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>
}

export function useWallet(): Ctx {
  const c = useContext(WalletCtx)
  if (!c) throw new Error('useWallet outside WalletProvider')
  return c
}
