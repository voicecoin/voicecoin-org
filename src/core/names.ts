/**
 * .voice names. On chain a domain is the name "dns:<label>.voice" and a
 * subdomain is "dns:<sub>.<label>.voice" (one level). A voiceprint is
 * "vi:<64 hex>". Rules follow Adam's src/voice/inscription.h (v2).
 */
import { concatBytes, hash160, utf8ToBytes } from './bytes';
import { MAX_NAME_LENGTH, type Network } from './networks';

export const DNS_PREFIX = 'dns:';
export const VI_PREFIX = 'vi:';
export const TLD = '.voice';
export const MAX_LABEL = 63;
export const SALT_BYTES = 20;

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const isValidLabel = (label: string): boolean => label.length <= MAX_LABEL && LABEL_RE.test(label);

export interface ParsedDomain {
  /** On-chain name, e.g. "dns:www.alice.voice". */
  name: string;
  /** Display form, e.g. "www.alice.voice". */
  domain: string;
  labels: string[];
  /** For a subdomain, the on-chain name of its parent ("dns:alice.voice"). */
  parent?: string;
}

export class NameError extends Error {}

/** Accepts "alice", "alice.voice", "www.alice.voice" or "dns:alice.voice". */
export function parseDomain(input: string): ParsedDomain {
  let s = input.trim().toLowerCase();
  if (s.startsWith(DNS_PREFIX)) s = s.slice(DNS_PREFIX.length);
  if (!s.endsWith(TLD)) s += TLD;
  const labels = s.slice(0, -TLD.length).split('.');
  if (labels.length < 1 || labels.length > 2) throw new NameError('Use name.voice or sub.name.voice (one subdomain level).');
  for (const l of labels)
    if (!isValidLabel(l)) throw new NameError(`"${l}" is not allowed: use 1-63 of a-z, 0-9 and "-", not at the start or end.`);
  const name = DNS_PREFIX + s;
  if (utf8ToBytes(name).length > MAX_NAME_LENGTH) throw new NameError('Name is too long.');
  return {
    name,
    domain: s,
    labels,
    parent: labels.length === 2 ? DNS_PREFIX + labels[1] + TLD : undefined,
  };
}

export const displayName = (name: string): string => (name.startsWith(DNS_PREFIX) ? name.slice(DNS_PREFIX.length) : name);

export const isVoiceprintName = (name: string): boolean => /^vi:[0-9a-f]{64}$/.test(name);

/** name_new commitment: Hash160(salt || name) (Namecoin CNameScript::buildNameNew). */
export function commitmentHash(name: string, salt: Uint8Array): Uint8Array {
  if (salt.length !== SALT_BYTES) throw new Error('salt must be 20 bytes');
  return hash160(concatBytes(salt, utf8ToBytes(name)));
}

export interface Expiry {
  expiresAtHeight: number;
  blocksLeft: number;
  expired: boolean;
  warn: boolean;
  /** Approximate time left in seconds (blocksLeft x block spacing). */
  secondsLeft: number;
}

/** A name expires nameExpirationDepth blocks after its last firstupdate/update. */
export function expiry(lastUpdateHeight: number, tip: number, net: Network): Expiry {
  const expiresAtHeight = lastUpdateHeight + net.nameExpirationDepth;
  const blocksLeft = expiresAtHeight - tip;
  return {
    expiresAtHeight,
    blocksLeft,
    expired: blocksLeft <= 0,
    warn: blocksLeft > 0 && blocksLeft <= net.renewWarningBlocks,
    secondsLeft: Math.max(0, blocksLeft) * net.blockSeconds,
  };
}

export function formatCountdown(e: Expiry): string {
  if (e.expired) return 'Expired';
  const days = Math.floor(e.secondsLeft / 86400);
  const hours = Math.floor((e.secondsLeft % 86400) / 3600);
  const blocks = `${e.blocksLeft} block${e.blocksLeft === 1 ? '' : 's'}`;
  if (days > 0) return `about ${days} day${days === 1 ? '' : 's'} ${hours} h (${blocks})`;
  return `about ${hours} h (${blocks})`;
}
