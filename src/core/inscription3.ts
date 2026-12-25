/**
 * Inscriptions v3: text and short sounds. Final format by Adam (spec 3b,
 * src/voice/inscription.h on agi/agi-voicecoin-adam/v3-2026-12-22). Everything
 * format-specific lives in this one module, checked against Adam's vectors
 * (tests/vectors/voice-inscription-v3-vectors.json).
 *
 * value = "VOI3" | ver u8=3 | kind u8 | flags u8 | domain_len u8 | domain
 *         | sig_len u8 (0/65) | sig | part u8 | parts u8 | prev (32 B, iff part > 0) | body (>= 1 B)
 * key   = SHA-256("VOI3" || kind || part || parts || prev || body); name = "vi:" + hex(key)
 *
 * kind 1 text:  strict UTF-8, no controls except TAB and LF; each part valid on its own
 * kind 2 sound: codec u8 | data
 *   codec 1 Codec2 700C: data = n >= 1 frames of 4 bytes (28 bits + 4 zero pad bits, 40 ms)
 *   codec 2 Opus:        data = n >= 1 x (len u8 1..255 | packet)
 * No stored duration: it is derived (Codec2 40 ms a frame, Opus from each packet's TOC).
 *
 * Only the head (part = parts-1) carries flags, domain and signature; its key
 * commits to every earlier part through the prev chain, so one signature on
 * the head attributes the whole work. A work is read by walking back from the head.
 * The chain checks format only; nothing here proves who spoke or wrote.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, equalBytes, utf8ToBytes } from './bytes';
import { MAX_VALUE_LENGTH } from './networks';
import { recoverSigner, signMessage } from './message';
import { classify } from './script';
import { VI_PREFIX, isVoiceprintName, parseDomain } from './names';
import { FLAG_PERMISSION, FLAG_SELF_PUBLISHED, MAX_DOMAIN_FIELD, SIGNATURE_LENGTH, type Attribution, type Mark, flagsForMark } from './voiceprint';

export const MAGIC3 = utf8ToBytes('VOI3');
export const VERSION3 = 3;
export const SIGNATURE_TAG3 = 'Voicecoin inscription v3';
export const PREV_LENGTH = 32;
/** Consensus cap (inscription.h MAX_PARTS). */
export const MAX_PARTS = 64;
/**
 * This wallet publishes at most 16 parts. Every part is its own name: a
 * name_new and a name_firstupdate transaction, 0.01 VC locked, and a reveal the
 * user does by hand after 12 blocks. 16 parts (about 7 KB of text, 10 s of Opus)
 * keep that to one sitting; 64 would be 128 transactions and 0.64 VC locked.
 */
export const MAX_WALLET_PARTS = 16;

export enum Kind {
  TEXT = 1,
  SOUND = 2,
}

export enum Codec {
  CODEC2_700C = 1,
  OPUS = 2,
}

export const CODEC2_FRAME_BYTES = 4;
export const CODEC2_FRAME_MS = 40;
/** magic, version, kind, flags, domain_len, sig_len, part, parts. */
const FIXED_HEADER = 4 + 1 + 1 + 1 + 1 + 1 + 2;

export class InscriptionError extends Error {}

export interface Inscription3 {
  kind: Kind;
  flags: number;
  domain: string;
  signature: Uint8Array;
  /** 0-based. */
  part: number;
  parts: number;
  /** Key hash of part - 1; empty for part 0. */
  prev: Uint8Array;
  body: Uint8Array;
}

export interface Sound {
  codec: Codec;
  /** Codec2: 4-byte frames. Opus: one packet each. */
  frames: Uint8Array[];
}

/* ---------------- text ---------------- */

const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const forbiddenControl = (cp: number): boolean => cp !== 0x09 && cp !== 0x0a && (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f));
const codePoint = (ch: string) => 'U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');

/**
 * Same rule as voice::IsStrictUtf8Text. The WHATWG fatal decoder already
 * rejects overlongs, surrogates and code points above U+10FFFF (Unicode table 3-7).
 */
export function checkText(body: Uint8Array): string {
  if (body.length < 1) throw new InscriptionError('Text is empty.');
  let s: string;
  try {
    s = strictUtf8.decode(body);
  } catch {
    throw new InscriptionError('Text is not valid UTF-8.');
  }
  for (const ch of s) if (forbiddenControl(ch.codePointAt(0)!)) throw new InscriptionError(`Text contains a control character (${codePoint(ch)}).`);
  return s;
}

/** What the wallet inscribes for `text`: LF line ends, NFC, then the consensus check. */
export function encodeText(text: string): Uint8Array {
  const s = text.replace(/\r\n?/g, '\n').normalize('NFC');
  if (!s) throw new InscriptionError('Text is empty.');
  const b = utf8ToBytes(s);
  checkText(b);
  return b;
}

/**
 * Bidi controls (Trojan Source), zero-width and other invisible format
 * characters (\p{Cf}, plus the Hangul fillers and CGJ). Consensus allows them;
 * the wallet shows them as visible code points (Adam F9).
 */
const INVISIBLE_CLASS = '[\\p{Cf}\\u034F\\u115F\\u1160\\u3164\\uFFA0]';
const INVISIBLE = new RegExp(INVISIBLE_CLASS, 'gu');
const isInvisible = (c: string) => new RegExp(INVISIBLE_CLASS, 'u').test(c);

export function displayText(s: string): { text: string; escaped: number } {
  let escaped = 0;
  const text = s.replace(INVISIBLE, (ch) => {
    escaped++;
    return `⟨${codePoint(ch)}⟩`;
  });
  return { text, escaped };
}

/** Every non-ASCII code point, so a reader can check look-alike characters. */
export const codePoints = (s: string): string =>
  [...new Set([...s].filter((c) => c.codePointAt(0)! > 0x7e))].map((c) => `${isInvisible(c) ? '' : c + ' '}${codePoint(c)}`).join('  ');

/* ---------------- sound ---------------- */

/** Builds a sound body. Codec2 pad bits (low 4 bits of each frame) are zeroed. */
export function encodeSound(s: Sound): Uint8Array {
  if (!s.frames.length) throw new InscriptionError('Sound has no frames.');
  let data: Uint8Array;
  if (s.codec === Codec.CODEC2_700C) {
    if (s.frames.some((f) => f.length !== CODEC2_FRAME_BYTES)) throw new InscriptionError('Codec2 700C frames are 4 bytes.');
    data = concatBytes(...s.frames.map((f) => Uint8Array.of(f[0], f[1], f[2], f[3] & 0xf0)));
  } else if (s.codec === Codec.OPUS) {
    if (s.frames.some((f) => f.length < 1 || f.length > 255)) throw new InscriptionError('Opus packets must be 1..255 bytes.');
    data = concatBytes(...s.frames.flatMap((f) => [Uint8Array.of(f.length), f]));
  } else throw new InscriptionError('Unknown sound codec.');
  return concatBytes(Uint8Array.of(s.codec), data);
}

/** Same rule as voice::CheckSoundBody. */
export function decodeSound(body: Uint8Array): Sound {
  if (body.length < 1) throw new InscriptionError('Sound has no codec.');
  const codec = body[0];
  const data = body.slice(1);
  if (codec !== Codec.CODEC2_700C && codec !== Codec.OPUS) throw new InscriptionError('Unknown sound codec.');
  if (!data.length) throw new InscriptionError('Sound has no frames.');
  const frames: Uint8Array[] = [];
  if (codec === Codec.CODEC2_700C) {
    if (data.length % CODEC2_FRAME_BYTES) throw new InscriptionError('Codec2 700C data is not a whole number of frames.');
    for (let i = 0; i < data.length; i += CODEC2_FRAME_BYTES) frames.push(data.slice(i, i + CODEC2_FRAME_BYTES));
  } else {
    for (let i = 0; i < data.length; ) {
      const n = data[i++];
      if (n < 1) throw new InscriptionError('Empty Opus packet.');
      if (i + n > data.length) throw new InscriptionError('Truncated Opus packet.');
      frames.push(data.slice(i, i + n));
      i += n;
    }
  }
  return { codec, frames };
}

/**
 * Duration of one Opus packet from its TOC byte (RFC 6716 section 3.1), in ms.
 * 0 if the packet is malformed (consensus does not decode Opus).
 */
export function opusPacketMs(p: Uint8Array): number {
  if (!p.length) return 0;
  const config = p[0] >> 3;
  const frameMs = config < 12 ? [10, 20, 40, 60][config & 3] : config < 16 ? [10, 20][config & 1] : [2.5, 5, 10, 20][config & 3];
  const code = p[0] & 3;
  const count = code === 0 ? 1 : code < 3 ? 2 : p.length >= 2 ? p[1] & 0x3f : 0;
  const ms = frameMs * count;
  return ms > 120 ? 0 : ms; // a packet holds at most 120 ms
}

/** Derived duration: Codec2 40 ms a frame, Opus from each packet's TOC. */
export const soundDurationMs = (s: Sound): number =>
  s.codec === Codec.CODEC2_700C ? s.frames.length * CODEC2_FRAME_MS : s.frames.reduce((a, f) => a + opusPacketMs(f), 0);

export function checkBody(kind: number, body: Uint8Array): void {
  if (kind === Kind.TEXT) checkText(body);
  else if (kind === Kind.SOUND) decodeSound(body);
  else throw new InscriptionError('Unknown inscription kind.');
}

/* ---------------- key, value ---------------- */

type Keyed = Pick<Inscription3, 'kind' | 'part' | 'parts' | 'prev' | 'body'>;
export const keyHash3 = (i: Keyed): Uint8Array =>
  sha256(concatBytes(MAGIC3, Uint8Array.of(i.kind, i.part, i.parts), i.part > 0 ? i.prev : new Uint8Array(), i.body));
export const name3 = (hash: Uint8Array): string => VI_PREFIX + bytesToHex(hash);

/** Same as voice::MaxBodyLength: room for the body of part `part` of `parts`; only the head carries domain and signature. */
export function maxBodyLength(part: number, parts: number, domainBytes: number): number {
  let fixed = FIXED_HEADER;
  if (part > 0) fixed += PREV_LENGTH;
  if (part + 1 === parts && domainBytes > 0) fixed += domainBytes + SIGNATURE_LENGTH;
  return Math.max(0, MAX_VALUE_LENGTH - fixed);
}

function checkFields(i: Pick<Inscription3, 'flags' | 'domain' | 'signature' | 'part' | 'parts' | 'prev'>) {
  const signed = i.signature.length > 0;
  if (i.flags & ~(FLAG_SELF_PUBLISHED | FLAG_PERMISSION)) throw new InscriptionError('Reserved flags set.');
  if (!!i.domain !== signed) throw new InscriptionError('Domain and signature go together.');
  if (signed && (i.signature[0] < 27 || i.signature[0] > 34)) throw new InscriptionError('Bad signature header.');
  if (i.flags & FLAG_SELF_PUBLISHED && i.flags & FLAG_PERMISSION) throw new InscriptionError('Self-published and permission flags are exclusive.');
  if (i.flags && !signed) throw new InscriptionError('A flag needs a signature.');
  if (i.parts < 1 || i.parts > MAX_PARTS) throw new InscriptionError(`A work has 1 to ${MAX_PARTS} parts.`);
  if (i.part >= i.parts) throw new InscriptionError('Bad part number.');
  if (i.part + 1 !== i.parts && (i.flags || i.domain || signed)) throw new InscriptionError('Only the last part may carry flags, a name or a signature.');
  if ((i.part > 0 ? PREV_LENGTH : 0) !== i.prev.length)
    throw new InscriptionError(i.part > 0 ? 'Part needs the hash of the previous part.' : 'First part has no previous part.');
}

export function serialize3(i: Inscription3): Uint8Array {
  checkBody(i.kind, i.body);
  const d = utf8ToBytes(i.domain);
  if (d.length > MAX_DOMAIN_FIELD) throw new InscriptionError('Domain too long.');
  if (i.signature.length !== 0 && i.signature.length !== SIGNATURE_LENGTH) throw new InscriptionError('Bad signature length.');
  checkFields(i);
  const out = concatBytes(MAGIC3, Uint8Array.of(VERSION3, i.kind, i.flags, d.length), d, Uint8Array.of(i.signature.length), i.signature, Uint8Array.of(i.part, i.parts), i.prev, i.body);
  if (out.length > MAX_VALUE_LENGTH) throw new InscriptionError(`Value is ${out.length} bytes; the limit is ${MAX_VALUE_LENGTH}.`);
  return out;
}

export const isV3 = (v: Uint8Array): boolean => v.length >= 4 && equalBytes(v.slice(0, 4), MAGIC3);

/** Strict parser, same rules as voice::ParseV3. */
export function parse3(v: Uint8Array): Inscription3 {
  if (v.length > MAX_VALUE_LENGTH) throw new InscriptionError('Value too large.');
  if (!isV3(v)) throw new InscriptionError('Not a v3 inscription.');
  let p = 4;
  const need = (n: number) => {
    if (p + n > v.length) throw new InscriptionError('Truncated.');
  };
  need(4);
  if (v[p++] !== VERSION3) throw new InscriptionError('Unknown version.');
  const kind = v[p++];
  if (kind !== Kind.TEXT && kind !== Kind.SOUND) throw new InscriptionError('Unknown inscription kind.');
  const flags = v[p++];
  const dlen = v[p++];
  if (dlen > MAX_DOMAIN_FIELD) throw new InscriptionError('Domain too long.');
  need(dlen + 1);
  const dBytes = v.slice(p, p + dlen);
  p += dlen;
  let domain = '';
  if (dlen) {
    try {
      domain = strictUtf8.decode(dBytes);
      if (parseDomain(domain).domain !== domain) throw new Error();
    } catch {
      throw new InscriptionError('Invalid domain field.');
    }
  }
  const slen = v[p++];
  if (slen !== 0 && slen !== SIGNATURE_LENGTH) throw new InscriptionError('Bad signature length.');
  need(slen + 2);
  const signature = v.slice(p, p + slen);
  p += slen;
  const part = v[p++];
  const parts = v[p++];
  const plen = part > 0 ? PREV_LENGTH : 0;
  need(plen);
  const prev = v.slice(p, p + plen);
  p += plen;
  const body = v.slice(p);
  checkFields({ flags, domain, signature, part, parts, prev });
  checkBody(kind, body);
  return { kind, flags, domain, signature, part, parts, prev, body };
}

/** Consensus-equivalent check: strict parse and the key hash. */
export function check3(name: string, value: Uint8Array): Inscription3 {
  if (!isVoiceprintName(name)) throw new InscriptionError('Bad vi: name.');
  const i = parse3(value);
  if (name !== name3(keyHash3(i))) throw new InscriptionError('Content does not match its name.');
  return i;
}

export function signatureMessage3(chain: string, hashHex: string, domain: string, flags: number): string {
  return `${SIGNATURE_TAG3}\nchain=${chain}\nvi=${hashHex}\ndomain=${domain}\nflags=${flags.toString(16).padStart(2, '0')}`;
}

/* ---------------- splitting (port of voice::BuildParts) ---------------- */

/** Offsets in the data (content without the codec byte) where a part may end. */
function splitPoints(kind: Kind, content: Uint8Array): number[] {
  const pts: number[] = [];
  let i = 0;
  if (kind === Kind.TEXT) {
    for (const ch of checkText(content)) pts.push((i += utf8ToBytes(ch).length));
    return pts;
  }
  const s = decodeSound(content);
  for (const f of s.frames) pts.push((i += f.length + (s.codec === Codec.OPUS ? 1 : 0)));
  return pts;
}

/**
 * Splits whole content (text bytes, or a sound body = codec byte + data) into
 * the fewest parts at code point / frame / packet boundaries, earlier parts
 * filled first, exactly as voice::BuildParts, so the keys match the node's.
 * The head gets `domain` and `flags`, no signature yet.
 */
export function planParts(kind: Kind, content: Uint8Array, domain: string, flags: number): Inscription3[] {
  const dlen = utf8ToBytes(domain).length;
  const prefix = kind === Kind.SOUND ? 1 : 0;
  const pts = splitPoints(kind, content);
  const size = content.length - prefix;
  for (let n = 1; n <= MAX_PARTS; n++) {
    const ends: number[] = [];
    let start = 0;
    let idx = 0;
    for (let k = 0; k + 1 < n; k++) {
      const cap = maxBodyLength(k, n, dlen) - prefix;
      let end = start;
      while (idx < pts.length && pts[idx] - start <= cap) end = pts[idx++];
      start = end;
      ends.push(start);
    }
    if (start === size) {
      // Greedy left nothing for the head: give it the last unit.
      if (n === 1 || idx < 2) continue;
      ends[ends.length - 1] = pts[idx - 2];
      start = ends[ends.length - 1];
    }
    if (size - start > maxBodyLength(n - 1, n, dlen) - prefix) continue;
    ends.push(size);
    const parts: Inscription3[] = [];
    let s0 = 0;
    for (let k = 0; k < n; k++) {
      const data = content.slice(prefix + s0, prefix + ends[k]);
      const head = k + 1 === n;
      parts.push({
        kind,
        flags: head ? flags : 0,
        domain: head ? domain : '',
        signature: new Uint8Array(),
        part: k,
        parts: n,
        prev: k > 0 ? keyHash3(parts[k - 1]) : new Uint8Array(),
        body: prefix ? concatBytes(content.slice(0, 1), data) : data,
      });
      s0 = ends[k];
    }
    return parts;
  }
  throw new InscriptionError(`That needs more than ${MAX_PARTS} parts.`);
}

/* ---------------- building ---------------- */

export interface Built3 {
  name: string;
  value: Uint8Array;
  inscription: Inscription3;
}

export interface BuildInscription3 {
  chain: string;
  kind: Kind;
  /** Whole content: encodeText(...) or encodeSound(...). */
  content: Uint8Array;
  /** "alice.voice" or "". */
  domain: string;
  /** Key of the address holding the domain. Without it nothing is signed, no domain is written and no flag is set. */
  domainKey?: Uint8Array;
  mark: Mark;
}

/** Parts in order 0..N-1; the last one is the head, signed when a domain key is given. */
export function build3(b: BuildInscription3): Built3[] {
  const domain = b.domain && b.domainKey ? parseDomain(b.domain).domain : '';
  const flags = domain ? flagsForMark(b.mark) : 0;
  const parts = planParts(b.kind, b.content, domain, flags);
  const head = parts[parts.length - 1];
  if (domain) head.signature = signMessage(signatureMessage3(b.chain, bytesToHex(keyHash3(head)), domain, flags), b.domainKey!);
  return parts.map((inscription) => ({ name: name3(keyHash3(inscription)), value: serialize3(inscription), inscription }));
}

/* ---------------- resolving ---------------- */

export interface Resolved3 {
  kind: Kind;
  /** Parts found, part 0 first. */
  parts: { name: string; inscription: Inscription3 }[];
  /** The start name was a head and every part down to part 0 was found and fits. */
  complete: boolean;
  problem?: string;
}

/**
 * Walks back from `name` along prev hashes, like voice::ResolveWork. `fetch`
 * returns the value of a vi: name (including expired names from history) or null.
 * Every part is re-checked against its name, so `fetch` need not be trusted.
 */
export async function walk3(name: string, fetch: (name: string) => Promise<Uint8Array | null>): Promise<Resolved3> {
  const first = await fetch(name);
  if (!first) throw new InscriptionError('Inscription not found.');
  const start = check3(name, first);
  const parts = [{ name, inscription: start }];
  const codec = (i: Inscription3) => (i.kind === Kind.SOUND ? i.body[0] : 0);
  let problem = start.part + 1 !== start.parts ? `This is part ${start.part + 1} of ${start.parts}; look up the last part to read it all.` : undefined;
  let cur = start;
  while (cur.part > 0) {
    const prevName = name3(cur.prev);
    const v = await fetch(prevName);
    if (!v) {
      problem ??= `Part ${cur.part} of ${cur.parts} is missing.`;
      break;
    }
    const p = check3(prevName, v);
    if (p.part + 1 !== cur.part || p.parts !== cur.parts || p.kind !== cur.kind || codec(p) !== codec(cur)) {
      problem ??= 'The parts do not belong to one work.';
      break;
    }
    parts.unshift({ name: prevName, inscription: p });
    cur = p;
  }
  return { kind: start.kind, parts, complete: !problem, problem };
}

export const joinText = (r: Resolved3): string => r.parts.map((p) => checkText(p.inscription.body)).join('');

export function joinSound(r: Resolved3): Sound {
  const sounds = r.parts.map((p) => decodeSound(p.inscription.body));
  return { codec: sounds[0].codec, frames: sounds.flatMap((s) => s.frames) };
}

/**
 * Same logic as voice::Attribute, for the head of a work (other parts carry no
 * signature). `ownerScript` is the current holder of dns:<inscription domain>.
 */
export function attribute3(chain: string, name: string, i: Inscription3, ownerScript: Uint8Array | null): Attribution {
  if (!i.signature.length) return 'UNSIGNED';
  if (!ownerScript) return 'NOT_OWNER';
  const c = classify(ownerScript);
  if (!c.hash) return 'OWNER_CANNOT_SIGN';
  const signer = recoverSigner(signatureMessage3(chain, name.slice(VI_PREFIX.length), i.domain, i.flags), i.signature);
  if (!signer || !equalBytes(signer, c.hash)) return 'NOT_OWNER';
  return i.flags & FLAG_SELF_PUBLISHED ? 'SELF_PUBLISHED' : i.flags & FLAG_PERMISSION ? 'PERMISSION_DECLARED' : 'OWNER_SIGNED';
}
