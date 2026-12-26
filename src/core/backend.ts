/**
 * Everything the wallet asks of the chain goes through this interface. The
 * wallet never sends keys, mnemonics or unsigned intents to a backend: only
 * script queries and fully signed raw transactions.
 *
 * Implementations:
 *  - MockBackend (src/backend/mock.ts): in-browser chain simulator, used by tests and the demo.
 *  - ElectrumBackend (src/backend/electrum.ts): Namecoin-style ElectrumX over WebSocket (planned).
 *  - A read-only node gateway with the same JSON shapes (planned). See docs/BACKEND.md.
 *
 * Amounts are bigint base units. On the wire they are decimal strings, never JSON numbers.
 */
import type { Network } from './networks';

export interface ChainTip {
  height: number;
  /** Block hash, display hex. */
  hash: string;
}

export interface Utxo {
  txid: string;
  vout: number;
  value: bigint;
  /** Full scriptPubKey, including a name prefix if it is a name output. */
  script: Uint8Array;
  /** Block height, or null while in the mempool. */
  height: number | null;
  /**
   * True for an output of a coinbase (block reward) transaction. Such an output is
   * immature, and not spendable, until it has COINBASE_MATURITY confirmations.
   * Wire contract (gateway /utxo): `coinbase` boolean, `height` number (absent while unconfirmed).
   * Absent means false.
   */
  coinbase?: boolean;
}

export interface HistoryEntry {
  txid: string;
  height: number | null;
}

export interface NameRecord {
  /** e.g. "dns:alice.voice" or "vi:<hex>". */
  name: string;
  value: Uint8Array;
  /** Outpoint of the current name output (the one a name_update must spend). */
  txid: string;
  vout: number;
  /** Height of the last name_firstupdate / name_update. */
  height: number;
  /** Full scriptPubKey of the current name output. */
  script: Uint8Array;
  /** True once height + nameExpirationDepth <= tip. Expired names are still returned (read from history). */
  expired: boolean;
}

export interface Backend {
  readonly kind: 'mock' | 'electrum' | 'gateway';
  readonly network: Network;
  getTip(): Promise<ChainTip>;
  /**
   * Unspent outputs paying to `script` (an address script, no name prefix).
   * Name outputs whose address part equals `script` are included with their
   * full script. Outputs spent by mempool transactions are left out.
   */
  listUnspent(script: Uint8Array): Promise<Utxo[]>;
  /** Transactions that pay to or spend from `script` (confirmed and mempool). */
  getHistory(script: Uint8Array): Promise<HistoryEntry[]>;
  /** Raw transaction bytes. */
  getTransaction(txid: string): Promise<Uint8Array>;
  /** Fee rate in base units per virtual byte for confirmation within `targetBlocks`. */
  estimateFeeRate(targetBlocks: number): Promise<bigint>;
  /** Broadcasts a signed transaction, returns its txid. Throws BackendError with the node's reason. */
  broadcast(raw: Uint8Array): Promise<string>;
  /** Latest state of a name, or null if it was never registered. */
  nameShow(name: string): Promise<NameRecord | null>;
  /**
   * Every subdomain dns:<sub>.<label>.voice of `parent` ("dns:<label>.voice") the chain
   * knows, expired ones included (flagged). Optional: ElectrumX cannot list names.
   */
  subdomainsOf?(parent: string): Promise<NameRecord[]>;
}

export class BackendError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}
