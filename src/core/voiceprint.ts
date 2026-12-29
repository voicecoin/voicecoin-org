/**
 * Voiceprint inscriptions (format v2) and VoiceID values, following Adam's
 * src/voice/inscription.h. The chain stores and resolves; it certifies nothing.
 *
 * vi:<hex SHA-256(model || embedding)> =
 *   "VOI2" | ver u8=2 | model u8 | flags u8 | domain_len u8 | domain | sig_len u8 (0/65) | sig | embedding
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, equalBytes, utf8Decode, utf8ToBytes } from './bytes';
import { MAX_VALUE_LENGTH } from './networks';
import { parseStrictJson } from './json';
import { recoverSigner, signMessage } from './message';
import { classify } from './script';
import { VI_PREFIX, parseDomain } from './names';

export const MAGIC = utf8ToBytes('VOI2');
export const FORMAT_VERSION = 2;
export const FLAG_SELF_PUBLISHED = 0x01;
/** Spec 3b: not the publisher's own; they declare the speaker's or family's permission. Needs a signature. */
export const FLAG_PERMISSION = 0x02;
const KNOWN_FLAGS = FLAG_SELF_PUBLISHED | FLAG_PERMISSION;

/** What the publisher declared on the consent screen. */
export type Mark = 'self' | 'permission' | 'none';
export const flagsForMark = (m: Mark): number => (m === 'self' ? FLAG_SELF_PUBLISHED : m === 'permission' ? FLAG_PERMISSION : 0);
export const SIGNATURE_LENGTH = 65;
export const MAX_DOMAIN_FIELD = 133;
/** Protocol constant (inscription.h SIGNATURE_TAG, brand spelling since 2026-12-22). Changing it breaks signatures. */
export const SIGNATURE_TAG = 'Voicecoin voiceprint v2';

export enum Model {
  ECAPA_192_INT8 = 1,
  ECAPA_192_FP16 = 2,
}

export const embeddingLength = (m: number): number => (m === Model.ECAPA_192_INT8 ? 192 : m === Model.ECAPA_192_FP16 ? 384 : 0);

export class VoiceprintError extends Error {}

function fp16Finite(lo: number, hi: number): { finite: boolean; zero: boolean } {
  const exp = (hi >> 2) & 0x1f;
  return { finite: exp !== 0x1f, zero: (hi & 0x7f) === 0 && lo === 0 };
}

/** Same rules as voice::CheckEmbedding. Throws with a plain message. */
export function checkEmbedding(model: number, e: Uint8Array): void {
  const len = embeddingLength(model);
  if (!len) throw new VoiceprintError('Unknown voiceprint model.');
  if (e.length !== len) throw new VoiceprintError(`The template must be exactly ${len} bytes (got ${e.length}).`);
  if (model === Model.ECAPA_192_INT8) {
    let hasMax = false;
    for (const b of e) {
      if (b === 0x80) throw new VoiceprintError('Invalid int8 template: contains -128.');
      if (b === 0x7f || b === 0x81) hasMax = true;
    }
    if (!hasMax) throw new VoiceprintError('Invalid int8 template: no component reaches |127| (not symmetric-quantised).');
  } else {
    let allZero = true;
    for (let i = 0; i < e.length; i += 2) {
      const f = fp16Finite(e[i], e[i + 1]);
      if (!f.finite) throw new VoiceprintError('Invalid fp16 template: contains Inf or NaN.');
      if (!f.zero) allZero = false;
    }
    if (allZero) throw new VoiceprintError('Invalid fp16 template: all zero.');
  }
}

/** Template file -> model, by size (192 B = int8, 384 B = fp16). */
export function modelForTemplate(bytes: Uint8Array): Model {
  if (bytes.length === 192) return Model.ECAPA_192_INT8;
  if (bytes.length === 384) return Model.ECAPA_192_FP16;
  throw new VoiceprintError(`A template file is 192 bytes (int8) or 384 bytes (fp16); this one is ${bytes.length}.`);
}

export const hashTemplate = (model: number, e: Uint8Array): Uint8Array => sha256(concatBytes(Uint8Array.of(model), e));
export const voiceprintName = (hash: Uint8Array): string => VI_PREFIX + bytesToHex(hash);

export interface Inscription {
  model: number;
  flags: number;
  /** Domain without "dns:" ("alice.voice"), or "". */
  domain: string;
  signature: Uint8Array; // empty or 65 bytes
  embedding: Uint8Array;
}

function checkFlags(flags: number, sigLen: number) {
  if (flags & ~KNOWN_FLAGS) throw new VoiceprintError('Reserved flags set.');
  if (flags & FLAG_SELF_PUBLISHED && flags & FLAG_PERMISSION) throw new VoiceprintError('Self-published and permission flags are exclusive.');
  if (flags && sigLen === 0) throw new VoiceprintError(flags & FLAG_SELF_PUBLISHED ? 'Self-published needs a signature.' : 'Permission needs a signature.');
}

export function serializeInscription(i: Inscription): Uint8Array {
  checkEmbedding(i.model, i.embedding);
  const d = utf8ToBytes(i.domain);
  if (d.length > MAX_DOMAIN_FIELD) throw new VoiceprintError('Domain too long.');
  if (i.signature.length !== 0 && i.signature.length !== SIGNATURE_LENGTH) throw new VoiceprintError('Bad signature length.');
  checkFlags(i.flags, i.signature.length);
  if (i.signature.length && !i.domain) throw new VoiceprintError('A signature needs a domain.');
  // Node consensus (src/voice/inscription.cpp ParseDomainAndSignature): domain and signature
  // are both present or both absent; a bare domain is tx-voice-inscription-invalid.
  if (i.domain && !i.signature.length) throw new VoiceprintError('A domain needs the signature of the key that holds it.');
  const out = concatBytes(
    MAGIC,
    Uint8Array.of(FORMAT_VERSION, i.model, i.flags, d.length),
    d,
    Uint8Array.of(i.signature.length),
    i.signature,
    i.embedding,
  );
  if (out.length > MAX_VALUE_LENGTH) throw new VoiceprintError(`Value is ${out.length} bytes; the limit is ${MAX_VALUE_LENGTH}.`);
  return out;
}

export function parseInscription(v: Uint8Array): Inscription {
  if (v.length > MAX_VALUE_LENGTH) throw new VoiceprintError('Value too large.');
  if (v.length < 9 || !equalBytes(v.slice(0, 4), MAGIC)) throw new VoiceprintError('Not a v2 voiceprint.');
  if (v[4] !== FORMAT_VERSION) throw new VoiceprintError('Unknown version.');
  const model = v[5];
  const flags = v[6];
  const dlen = v[7];
  if (dlen > MAX_DOMAIN_FIELD) throw new VoiceprintError('Domain too long.');
  let p = 8;
  if (p + dlen + 1 > v.length) throw new VoiceprintError('Truncated.');
  const domain = utf8Decode(v.slice(p, p + dlen));
  p += dlen;
  const slen = v[p++];
  if (slen !== 0 && slen !== SIGNATURE_LENGTH) throw new VoiceprintError('Bad signature length.');
  const signature = v.slice(p, p + slen);
  p += slen;
  const embedding = v.slice(p);
  if (signature.length !== slen) throw new VoiceprintError('Truncated.');
  checkEmbedding(model, embedding);
  checkFlags(flags, slen);
  if (domain) parseDomain(domain); // throws for an invalid domain field
  if (!domain !== !slen) throw new VoiceprintError('Domain and signature must be both present or both absent.');
  return { model, flags, domain, signature, embedding };
}

/** Consensus-equivalent check: valid value whose key is SHA-256(model || embedding). */
export function checkInscription(name: string, value: Uint8Array): Inscription {
  const i = parseInscription(value);
  if (name !== voiceprintName(hashTemplate(i.model, i.embedding))) throw new VoiceprintError('Template does not match its name.');
  return i;
}

export function signatureMessage(chain: string, hashHex: string, domain: string, flags: number): string {
  return `${SIGNATURE_TAG}\nchain=${chain}\nvi=${hashHex}\ndomain=${domain}\nflags=${flags.toString(16).padStart(2, '0')}`;
}

export interface BuildInscription {
  chain: string;
  embedding: Uint8Array;
  /** "alice.voice" or "" for an unattributed inscription. */
  domain: string;
  /**
   * Private key of the address holding the domain. Only with this key can the
   * inscription be signed, and only a signed inscription may carry the
   * self-published flag.
   */
  domainKey?: Uint8Array;
  /** User confirmed it is their own voice (consent screen). Ignored without domainKey. */
  selfPublished: boolean;
  /** User declared it is someone else's voice and they have permission. Exclusive with selfPublished. */
  permission?: boolean;
}

export function buildInscription(b: BuildInscription): { name: string; value: Uint8Array; inscription: Inscription } {
  const model = modelForTemplate(b.embedding);
  checkEmbedding(model, b.embedding);
  const hash = hashTemplate(model, b.embedding);
  const domain = b.domain ? parseDomain(b.domain).domain : '';
  // The node refuses a domain without a signature: no key, no domain (v3 build3 does the same by dropping it).
  if (domain && !b.domainKey) throw new VoiceprintError('A domain needs the key that holds it; leave the domain empty for an unsigned voiceprint.');
  let flags = 0;
  let signature: Uint8Array = new Uint8Array();
  if (domain && b.domainKey) {
    if (b.selfPublished && b.permission) throw new VoiceprintError('Choose either own voice or permission, not both.');
    flags = flagsForMark(b.selfPublished ? 'self' : b.permission ? 'permission' : 'none');
    signature = signMessage(signatureMessage(b.chain, bytesToHex(hash), domain, flags), b.domainKey);
  }
  const inscription: Inscription = { model, flags, domain, signature, embedding: b.embedding };
  return { name: voiceprintName(hash), value: serializeInscription(inscription), inscription };
}

/* ---------------- VoiceID (the .voice domain value) ---------------- */

export interface VoiceID {
  vi?: string; // 64 hex
  addr: Record<string, string>;
  /** Members we do not interpret, kept on update. */
  other: Record<string, unknown>;
}

export function parseVoiceID(value: Uint8Array): VoiceID {
  if (value.length === 0) return { addr: {}, other: {} };
  if (value.length > MAX_VALUE_LENGTH) throw new VoiceprintError('VoiceID value too large.');
  let obj: unknown;
  try {
    obj = parseStrictJson(utf8Decode(value));
  } catch (e) {
    throw new VoiceprintError(`VoiceID value is not valid JSON: ${(e as Error).message}`);
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new VoiceprintError('VoiceID value must be a JSON object.');
  const { vi, addr, ...other } = obj as Record<string, unknown>;
  if (vi !== undefined && (typeof vi !== 'string' || !/^[0-9a-f]{64}$/.test(vi))) throw new VoiceprintError('Bad "vi" member.');
  const out: Record<string, string> = {};
  if (addr !== undefined) {
    if (!addr || typeof addr !== 'object' || Array.isArray(addr)) throw new VoiceprintError('Bad "addr" member.');
    for (const [k, v] of Object.entries(addr)) {
      if (!/^[a-z0-9]{1,16}$/.test(k) || typeof v !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(v))
        throw new VoiceprintError(`Bad address entry "${k}".`);
      out[k] = v;
    }
  }
  return { vi: vi as string | undefined, addr: out, other };
}

/** Canonical order: "vi", "addr", then other members. */
export function serializeVoiceID(id: VoiceID): Uint8Array {
  const o: Record<string, unknown> = {};
  if (id.vi) o.vi = id.vi;
  if (Object.keys(id.addr).length) o.addr = id.addr;
  Object.assign(o, id.other);
  const bytes = utf8ToBytes(Object.keys(o).length ? JSON.stringify(o) : '');
  if (bytes.length > MAX_VALUE_LENGTH) throw new VoiceprintError(`VoiceID value is ${bytes.length} bytes; the limit is ${MAX_VALUE_LENGTH}.`);
  parseVoiceID(bytes);
  return bytes;
}

export type Attribution = 'SELF_PUBLISHED' | 'OWNER_SIGNED' | 'UNSIGNED' | 'OTHER_DOMAIN' | 'OWNER_CANNOT_SIGN' | 'NOT_OWNER' | 'PERMISSION_DECLARED';

export const ATTRIBUTION_TEXT: Record<Attribution, string> = {
  SELF_PUBLISHED: 'Signed by the current holder of this name, who marked it as their own voice.',
  OWNER_SIGNED: 'Signed by the current holder of this name.',
  PERMISSION_DECLARED: "Signed by the current holder of this name, who declared it is someone else's and that they have permission.",
  UNSIGNED: 'Not signed. Only the pointer in this name links it to the voiceprint.',
  OTHER_DOMAIN: 'Signed for a different name.',
  OWNER_CANNOT_SIGN: 'The name is held by a script that cannot sign messages.',
  NOT_OWNER: 'Signed by someone who does not hold this name now (for example a previous holder).',
};

/** Mirrors voice::ResolveVoiceprint attribution (not consensus). */
export function attribute(chain: string, domain: string, viName: string, viValue: Uint8Array, ownerScript: Uint8Array): { inscription: Inscription; attribution: Attribution } {
  const inscription = checkInscription(viName, viValue);
  const d = parseDomain(domain).domain;
  if (inscription.signature.length === 0) return { inscription, attribution: 'UNSIGNED' };
  if (inscription.domain !== d) return { inscription, attribution: 'OTHER_DOMAIN' };
  const c = classify(ownerScript);
  if (!c.hash) return { inscription, attribution: 'OWNER_CANNOT_SIGN' };
  const signer = recoverSigner(signatureMessage(chain, viName.slice(VI_PREFIX.length), d, inscription.flags), inscription.signature);
  if (!signer || !equalBytes(signer, c.hash)) return { inscription, attribution: 'NOT_OWNER' };
  return { inscription, attribution: inscription.flags & FLAG_SELF_PUBLISHED ? 'SELF_PUBLISHED' : inscription.flags & FLAG_PERMISSION ? 'PERMISSION_DECLARED' : 'OWNER_SIGNED' };
}
