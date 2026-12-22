// Backend over the Voicecoin gateway (server/gateway.mjs). Same contract as the wallet's
// ElectrumX backend: scripts and signed raw transactions go out, nothing secret.
import { BackendError, type Backend, type ChainTip, type HistoryEntry, type NameRecord, type Utxo } from '../core/backend';
import { NETWORKS, type Network, type NetworkId } from '../core/networks';
import { bytesToHex, hexToBytes } from '../core/bytes';

export const GATEWAY = (import.meta.env?.VITE_VC_GATEWAY as string | undefined)?.replace(/\/$/, '') ?? '';

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${GATEWAY}/api${path}`, {
      method: init?.method ?? 'GET',
      headers: init?.body ? { 'content-type': 'application/json' } : undefined,
      body: init?.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new BackendError('Cannot reach the Voicecoin gateway.', 'offline');
  }
  const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new BackendError(body.error ?? `HTTP ${res.status}`, String(res.status));
  return body as T;
}

const NODE_CHAIN: Record<string, NetworkId> = { main: 'main', test: 'test', regtest: 'regtest' };

export interface NameWire {
  name: string; value: string; txid: string; vout: number; height: number; script: string;
  expired: boolean; expiresIn: number | null; address: string | null;
}

export class GatewayBackend implements Backend {
  readonly kind = 'gateway' as const;
  constructor(readonly network: Network) {}

  static async connect(): Promise<GatewayBackend> {
    const tip = await api<{ chain: string }>('/tip');
    const id = NODE_CHAIN[tip.chain];
    if (!id) throw new BackendError(`Unknown chain "${tip.chain}".`);
    return new GatewayBackend(NETWORKS[id]);
  }

  getTip(): Promise<ChainTip> {
    return api<ChainTip>('/tip');
  }

  async listUnspent(script: Uint8Array): Promise<Utxo[]> {
    const list = await api<{ txid: string; vout: number; value: string; script: string; height: number | null }[]>(`/script/${bytesToHex(script)}/utxos`);
    return list.map((u) => ({ txid: u.txid, vout: u.vout, value: BigInt(u.value), script: hexToBytes(u.script), height: u.height }));
  }

  getHistory(script: Uint8Array): Promise<HistoryEntry[]> {
    return api<HistoryEntry[]>(`/script/${bytesToHex(script)}/history`);
  }

  async getTransaction(txid: string): Promise<Uint8Array> {
    return hexToBytes((await api<{ hex: string }>(`/tx/${txid}/raw`)).hex);
  }

  async estimateFeeRate(targetBlocks: number): Promise<bigint> {
    return BigInt((await api<{ rate: string }>(`/fee/${targetBlocks}`)).rate);
  }

  async broadcast(raw: Uint8Array): Promise<string> {
    return (await api<{ txid: string }>('/broadcast', { method: 'POST', body: { hex: bytesToHex(raw) } })).txid;
  }

  async nameShow(name: string): Promise<NameRecord | null> {
    const r = await nameWire(name);
    if (!r) return null;
    return { name: r.name, value: hexToBytes(r.value), txid: r.txid, vout: r.vout, height: r.height, script: hexToBytes(r.script), expired: r.expired };
  }
}

export async function nameWire(name: string): Promise<NameWire | null> {
  try {
    return await api<NameWire>(`/name/${encodeURIComponent(name)}`);
  } catch (e) {
    if (e instanceof BackendError && e.code === '404') return null;
    throw e;
  }
}
