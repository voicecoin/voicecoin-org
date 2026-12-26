// VoiceID resolver client.
//
// The page talks only to the `Resolver` interface. Today it is backed by a
// mock with fixtures; later by a read-only HTTP gateway in front of a node
// (name_show on dns:<name>.voice and vi:<hash>, see README "Resolver contract").
// This module is plain TypeScript with no DOM or Vite APIs, so Node can run
// it directly in the smoke test.

/** How the resolver attributes the voiceprint (doc/voice-security.md §3). */
export type Attribution =
  | 'SELF_PUBLISHED' // signed by the domain's current owner key, self-published flag set
  | 'OWNER_SIGNED' // signed by the domain's current owner key, flag not set
  | 'UNSIGNED' // no signature: only the domain owner's pointer links them
  | 'OTHER_DOMAIN' // signed for a different domain
  | 'OWNER_CANNOT_SIGN' // domain held by a script that cannot sign messages
  | 'NOT_OWNER'; // signature not by the current owner key (e.g. previous owner)

export const ATTRIBUTIONS: readonly Attribution[] = [
  'SELF_PUBLISHED',
  'OWNER_SIGNED',
  'UNSIGNED',
  'OTHER_DOMAIN',
  'OWNER_CANNOT_SIGN',
  'NOT_OWNER',
];

/** Voiceprint models known to format v2 (src/voice/inscription.h). */
export const MODELS: Record<number, { name: string; embeddingBytes: number }> = {
  1: { name: 'ECAPA-TDNN 192-dim int8', embeddingBytes: 192 },
  2: { name: 'ECAPA-TDNN 192-dim fp16', embeddingBytes: 384 },
};

export interface Voiceprint {
  /** 64 lowercase hex, the key of the inscription name vi:<hash>. */
  hash: string;
  /** Model byte of the inscription (1 = int8, 2 = fp16). */
  model: number;
  /** Size of the embedding in bytes (fixed by the model). */
  embedding_bytes: number;
  /** Size of the whole vi: value in bytes (at most 520). */
  value_bytes: number;
  /** Raw flag bit0 of the inscription. Meaningful only together with attribution. */
  self_published: boolean;
  attribution: Attribution;
  /** Domain named inside the inscription, or null if none. */
  signed_domain: string | null;
  /** Transaction that first inscribed the template; kept in block history forever. */
  txid: string;
  /** Height of that transaction. */
  height: number;
  /** True if the vi: name entry expired (the template is then read from block history). */
  name_expired: boolean;
}

export interface VoiceIdRecord {
  /** Normalised name without the "dns:" prefix, e.g. "alice.voice". */
  name: string;
  chain: 'main' | 'test' | 'regtest';
  /** Chain tip height when the gateway answered. */
  tip_height: number;
  /** Address that holds the name. */
  owner: string;
  /** Height of the last name operation on this name. */
  height: number;
  /** Height at which the name expires unless renewed. */
  expire_height: number;
  expired: boolean;
  /** Payment addresses from the VoiceID value ("addr" member). */
  addr: Record<string, string>;
  /** Null if the VoiceID value has no "vi" member. */
  voiceprint: Voiceprint | null;
}

export type ResolveResult =
  | { status: 'ok'; record: VoiceIdRecord }
  | { status: 'not_found'; name: string }
  | { status: 'invalid'; reason: string }
  | { status: 'error'; message: string };

export interface Resolver {
  readonly kind: 'mock' | 'http';
  resolve(input: string): Promise<ResolveResult>;
}

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Normalise user input to "<label>.voice" or "<sub>.<label>.voice".
 * Accepts "alice", "alice.voice", "dns:alice.voice", any case, a trailing dot.
 */
export function normalizeVoiceName(input: string): { ok: true; name: string } | { ok: false; reason: string } {
  let s = input.trim().toLowerCase();
  if (s.startsWith('dns:')) s = s.slice(4);
  if (s.endsWith('.')) s = s.slice(0, -1);
  if (!s) return { ok: false, reason: 'empty' };
  if (!s.endsWith('.voice')) s = `${s}.voice`;
  const labels = s.slice(0, -'.voice'.length).split('.');
  if (labels.length > 2) return { ok: false, reason: 'only one subdomain level is allowed' };
  for (const l of labels) {
    if (!LABEL.test(l)) return { ok: false, reason: `invalid label "${l}": use 1-63 of a-z, 0-9, "-", not at the start or end` };
  }
  return { ok: true, name: s };
}

const HEX64 = /^[0-9a-f]{64}$/;
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isInt = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;

/** Structural check of a gateway answer; never trust the wire. */
export function isVoiceIdRecord(x: unknown): x is VoiceIdRecord {
  if (!isObj(x)) return false;
  if (typeof x.name !== 'string' || !normalizeVoiceName(x.name).ok) return false;
  if (x.chain !== 'main' && x.chain !== 'test' && x.chain !== 'regtest') return false;
  if (!isInt(x.tip_height) || !isInt(x.height) || !isInt(x.expire_height)) return false;
  if (typeof x.owner !== 'string' || typeof x.expired !== 'boolean') return false;
  if (!isObj(x.addr) || !Object.values(x.addr).every((v) => typeof v === 'string')) return false;
  if (x.voiceprint === null) return true;
  const v = x.voiceprint;
  if (!isObj(v)) return false;
  return (
    typeof v.hash === 'string' && HEX64.test(v.hash) &&
    isInt(v.model) && isInt(v.embedding_bytes) && isInt(v.value_bytes) && v.value_bytes <= 520 &&
    typeof v.self_published === 'boolean' &&
    ATTRIBUTIONS.includes(v.attribution as Attribution) &&
    (v.signed_domain === null || typeof v.signed_domain === 'string') &&
    typeof v.txid === 'string' && HEX64.test(v.txid) &&
    isInt(v.height) && typeof v.name_expired === 'boolean'
  );
}

/** Mock backed by fixtures keyed by normalised name. */
export function createMockResolver(fixtures: readonly VoiceIdRecord[], delayMs = 0): Resolver {
  const byName = new Map(fixtures.map((r) => [r.name, r]));
  return {
    kind: 'mock',
    async resolve(input) {
      const n = normalizeVoiceName(input);
      if (!n.ok) return { status: 'invalid', reason: n.reason };
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      const record = byName.get(n.name);
      return record ? { status: 'ok', record: structuredClone(record) } : { status: 'not_found', name: n.name };
    },
  };
}

/** Read-only gateway client: GET <base>/v1/voiceid/<name>. */
export function createHttpResolver(baseUrl: string, fetchImpl: typeof fetch = fetch): Resolver {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    kind: 'http',
    async resolve(input) {
      const n = normalizeVoiceName(input);
      if (!n.ok) return { status: 'invalid', reason: n.reason };
      try {
        const res = await fetchImpl(`${base}/v1/voiceid/${encodeURIComponent(n.name)}`, {
          headers: { accept: 'application/json' },
        });
        if (res.status === 404) return { status: 'not_found', name: n.name };
        if (!res.ok) return { status: 'error', message: `gateway HTTP ${res.status}` };
        const body: unknown = await res.json();
        if (!isVoiceIdRecord(body) || body.name !== n.name) return { status: 'error', message: 'gateway answer does not match the contract' };
        return { status: 'ok', record: body };
      } catch (e) {
        return { status: 'error', message: e instanceof Error ? e.message : String(e) };
      }
    },
  };
}
