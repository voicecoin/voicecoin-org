// Backend over the Voicecoin gateway (server/gateway.mjs). Same contract as the wallet's
// ElectrumX backend: scripts and signed raw transactions go out, nothing secret.
import { BackendError, type Backend, type ChainTip, type HistoryEntry, type NameRecord, type Utxo } from '../core/backend';
import { NETWORKS, type Network, type NetworkId } from '../core/networks';
import { bytesToHex, hexToBytes } from '../core/bytes';
import { checkFeeRate } from './feeguard';
import type { SubdomainCheck } from '../core/subdomains';

// There is no public Voicecoin API. Chain features talk to a gateway the user runs next to
// their own node (server/gateway.mjs), chosen on the /node page and kept in localStorage.
// Dev/preview servers proxy /api to a local gateway, so there the base is '' (same origin).
// A production build ships with no endpoint at all unless VITE_VC_GATEWAY is set by whoever builds it.
export const GATEWAY_KEY = 'voicecoin-gateway/v1';
export const EXAMPLE_GATEWAY = 'http://127.0.0.1:8787';

/** A gateway base URL the user typed -> normalised origin (+ path), or null when not http(s). */
export function normalizeGateway(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

/** The saved gateway, re-validated on every read (http/https, well-formed, no credentials); junk is ignored. */
function stored(): string | null {
  let v: string | null = null;
  try { v = globalThis.localStorage?.getItem(GATEWAY_KEY) ?? null; } catch { return null; }
  return v ? normalizeGateway(v) : null;
}

/** True for loopback hosts (127.0.0.0/8, ::1, localhost): a gateway on your own machine. */
export function isLoopbackGateway(url: string | null): boolean {
  if (url === null) return false;
  if (url === '') return true; // same origin in dev (vite proxy to a local gateway)
  let h: string;
  try { h = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h);
}

/** Base URL of the gateway in use: saved setting, else '' in dev, else the build-time value, else null (none). */
export function gatewayUrl(): string | null {
  const saved = stored();
  if (saved) return saved;
  const env = import.meta.env as Record<string, unknown> | undefined;
  if (env?.DEV) return '';
  const built = (env?.VITE_VC_GATEWAY as string | undefined)?.replace(/\/$/, '');
  return built || null;
}

/** Save (or with null, clear) the user's gateway. Throws on an invalid URL. */
export function saveGateway(raw: string | null): string | null {
  if (raw === null || !raw.trim()) { globalThis.localStorage?.removeItem(GATEWAY_KEY); return null; }
  const v = normalizeGateway(raw);
  if (!v) throw new Error('Enter an http:// or https:// address, e.g. ' + EXAMPLE_GATEWAY);
  globalThis.localStorage?.setItem(GATEWAY_KEY, v);
  return v;
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const base = gatewayUrl();
  if (base === null) throw new BackendError('No Voicecoin node is set up for this page.', 'no-node');
  let res: Response;
  try {
    res = await fetch(`${base}/api${path}`, {
      method: init?.method ?? 'GET',
      headers: init?.body ? { 'content-type': 'application/json' } : undefined,
      body: init?.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new BackendError('Cannot reach your Voicecoin node gateway.', 'unreachable');
  }
  const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new BackendError(body.error ?? `HTTP ${res.status}`, String(res.status));
  return body as T;
}

const NODE_CHAIN: Record<string, NetworkId> = { main: 'main', test: 'test', regtest: 'regtest' };

export interface NameWire {
  name: string; value: string; txid: string; vout: number; height: number; script: string;
  expired: boolean; expiresIn: number | null; address: string | null;
  /** Gateway's D3-B verdict for a subdomain (server/subdomains.mjs). The wallet re-checks it itself. */
  subdomain?: SubdomainCheck | { name: string; parent: string; status: 'unknown'; error: string };
}

const toRecord = (r: NameWire): NameRecord => ({ name: r.name, value: hexToBytes(r.value), txid: r.txid, vout: r.vout, height: r.height, script: hexToBytes(r.script), expired: r.expired })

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
    const raw = (await api<{ rate: string }>(`/fee/${targetBlocks}`)).rate;
    if (typeof raw !== 'string' || !/^\d{1,20}$/.test(raw)) throw new BackendError('The node sent a malformed fee rate.');
    try { return checkFeeRate(BigInt(raw)); } catch (e) { throw new BackendError((e as Error).message, 'fee-cap'); }
  }

  async broadcast(raw: Uint8Array): Promise<string> {
    return (await api<{ txid: string }>('/broadcast', { method: 'POST', body: { hex: bytesToHex(raw) } })).txid;
  }

  async nameShow(name: string): Promise<NameRecord | null> {
    const r = await nameWire(name);
    return r ? toRecord(r) : null;
  }

  async subdomainsOf(parent: string): Promise<NameRecord[]> {
    return (await subdomainsWire(parent)).map(toRecord);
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

/** Unexpired subdomains of `parent` ("dns:<label>.voice") with the gateway's verdict. */
export function subdomainsWire(parent: string): Promise<NameWire[]> {
  return api<NameWire[]>(`/names/subs/${encodeURIComponent(parent)}`);
}
