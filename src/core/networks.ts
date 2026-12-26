/**
 * Every chain constant the wallet depends on lives in this file.
 *
 * Source: Gavin's Voicecoin Core tree (Namecoin Core 32 base),
 * src/kernel/chainparams.cpp, src/names/main.h, src/common/signmessage.cpp,
 * as read on 2026-12-21. Values marked TODO(gavin) are not final; change them
 * here only, and update tests/networks.test.ts in the same commit.
 */

export type NetworkId = 'main' | 'test' | 'regtest';

export interface Network {
  id: NetworkId;
  /** Chain type string used in the voiceprint signature message ("chain=<id>"). */
  chain: NetworkId;
  label: string;
  /** Bech32 human-readable part for P2WPKH addresses. */
  bech32Hrp: string;
  /** Base58Check version byte for P2PKH (mainnet 132 gives addresses starting with 'v'). */
  p2pkhVersion: number;
  /** Base58Check version byte for P2SH. */
  p2shVersion: number;
  /** BIP32 extended key version bytes. */
  bip32: { public: number; private: number };
  /** BIP44 coin type used in the derivation path m/84'/coinType'/account'. */
  coinType: number;
  /** Blocks a name stays valid after its last name_firstupdate / name_update. */
  nameExpirationDepth: number;
  /** Blocks a name_new must be buried before its name_firstupdate is accepted. */
  minFirstUpdateDepth: number;
  /** Show the renewal warning when fewer than this many blocks remain. */
  renewWarningBlocks: number;
  /** Target block spacing in seconds (used only for countdown display). */
  blockSeconds: number;
}

/** 8 decimals. 1 VC = 100_000_000 base units. */
export const DECIMALS = 8;
export const COIN = 100_000_000n;
/** 21 billion coins. 2.1e18 base units: larger than Number.MAX_SAFE_INTEGER, so bigint only. */
export const MAX_MONEY = 21_000_000_000n * COIN;
/** Display unit. TODO(satoshi): confirm the ticker. */
export const TICKER = 'VC';
/** Coins locked in every name output (Namecoin NAME_LOCKED_AMOUNT = COIN / 100). TODO(gavin): confirm. */
export const NAME_LOCKED_AMOUNT = COIN / 100n;
/** Transaction version that marks a name operation (Namecoin CTransaction::NAMECOIN_VERSION). */
export const NAME_TX_VERSION = 0x7100;
/** Plain transactions. */
export const TX_VERSION = 2;
/** Max name length (Namecoin MAX_NAME_LENGTH). */
export const MAX_NAME_LENGTH = 255;
/** Max name value: one script push (MAX_SCRIPT_ELEMENT_SIZE); bigger values make the name unspendable (Adam F1). */
export const MAX_VALUE_LENGTH = 520;
/** Dust threshold for P2WPKH change, in base units. TODO(gavin): confirm relay dust policy. */
export const DUST_LIMIT = 294n;
/**
 * Minimum relay fee rate in base units per vbyte: the node's DEFAULT_MIN_RELAY_TX_FEE
 * (src/policy/policy.h, COIN / 1000 per kvB = 100 per vB). Below it the node does not relay
 * the transaction, so the wallet never builds one (Gavin, node parity 2026-12-25).
 */
export const MIN_FEE_RATE = 100n;
/**
 * A coinbase output can be spent only once it has this many confirmations
 * (src/consensus/consensus.h COINBASE_MATURITY; the node checks spendHeight - height >= 100).
 */
export const COINBASE_MATURITY = 100;

/**
 * Highest fee rate the wallet signs, base units per vbyte. Same as Bitcoin Core's default
 * -maxfeerate (0.10 coin/kvB = 10 000 units/vB), the limit sendrawtransaction applies, and
 * 100x the 100 units/vB relay floor. Fee rates come from the backend, which may be hostile:
 * above this the builder refuses, so change can never be burnt as fee by a bad quote.
 */
export const MAX_FEE_RATE = 10_000n;
/** A fee above this (0.1 VC) needs an explicit second confirmation (Draft.highFee). */
export const HIGH_FEE_ABS = COIN / 10n;
/** A fee above this percentage of the amount sent needs a second confirmation... */
export const HIGH_FEE_PCT = 5n;
/** ...once it is also above 0.001 VC, so normal name operations (0.01 VC locked, ~0.0003 VC fee) pass. */
export const HIGH_FEE_PCT_FLOOR = COIN / 1000n;
/**
 * signmessage magic, as src/common/signmessage.cpp on the node branch
 * agi/agi-voicecoin-satoshi/simplify-2026-12-21 (Satoshi, 2026-12-22: nothing is
 * on mainnet, so protocol strings use the brand spelling).
 */
export const MESSAGE_MAGIC = 'Voicecoin Signed Message:\n';

const BLOCKS_PER_DAY = 144; // 10-minute blocks

export const NETWORKS: Record<NetworkId, Network> = {
  main: {
    id: 'main',
    chain: 'main',
    label: 'Mainnet',
    bech32Hrp: 'vc',
    p2pkhVersion: 132, // TODO(gavin): final; 132 yields a leading 'v'
    p2shVersion: 115, // TODO(gavin): final
    bip32: { public: 0x8488b21e, private: 0x8488ade4 }, // TODO(gavin): final
    coinType: 7777, // TODO(gavin): SLIP-44 number not registered yet; placeholder. Changing it changes every address.
    nameExpirationDepth: 52560, // 1 year of 10-minute blocks (owner decision 2026-12-21)
    minFirstUpdateDepth: 12, // TODO(gavin): Namecoin value, confirm
    renewWarningBlocks: 30 * BLOCKS_PER_DAY,
    blockSeconds: 600,
  },
  test: {
    id: 'test',
    chain: 'test',
    label: 'Testnet',
    bech32Hrp: 'tv',
    p2pkhVersion: 135, // TODO(gavin): final
    p2shVersion: 137, // TODO(gavin): final
    bip32: { public: 0x233587cf, private: 0x23358394 }, // TODO(gavin): final
    coinType: 1, // SLIP-44: every testnet uses 1
    nameExpirationDepth: 52560, // TODO(gavin): confirm testnet uses the mainnet depth
    minFirstUpdateDepth: 12, // TODO(gavin): confirm
    renewWarningBlocks: 30 * BLOCKS_PER_DAY,
    blockSeconds: 600,
  },
  regtest: {
    id: 'regtest',
    chain: 'regtest',
    label: 'Regtest',
    bech32Hrp: 'vcrt', // TODO(gavin): his tree still says "tb"-style placeholders for regtest
    p2pkhVersion: 111, // TODO(gavin): Namecoin regtest value
    p2shVersion: 196, // TODO(gavin): Namecoin regtest value
    bip32: { public: 0x043587cf, private: 0x04358394 },
    coinType: 1,
    nameExpirationDepth: 30, // TODO(gavin): Namecoin regtest value, confirm
    minFirstUpdateDepth: 12, // TODO(gavin): confirm
    renewWarningBlocks: 10,
    blockSeconds: 600,
  },
};

/** BIP84 (native segwit) derivation path of the account. Documented in README.md. */
export function accountPath(net: Network, account = 0): string {
  return `m/84'/${net.coinType}'/${account}'`;
}
