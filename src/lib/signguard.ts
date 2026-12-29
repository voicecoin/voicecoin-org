// The sign-message panel and voiceprint attestations (v2 SIGNATURE_TAG 'Voicecoin voiceprint v2',
// v3 SIGNATURE_TAG3 'Voicecoin inscription v3') use the same MESSAGE_MAGIC, so a page that talks
// a user into signing such text gets a signature that verifies as an attestation by that key.
// Any message that starts with a tag, version token dropped ("Voicecoin voiceprint",
// "Voicecoin inscription"), is refused. The tags come from src/core, so a new one is added there. The check runs on a
// normalised copy so look-alike text cannot slip past it:
//   NFKC (fullwidth letters -> ASCII, NBSP and other spaces -> U+0020), drop format and
//   zero-width characters (BOM U+FEFF, ZWSP U+200B, ZWJ/ZWNJ, word joiner, soft hyphen...),
//   drop combining marks, drop all whitespace (leading space/tab/LF/CRLF, any run between
//   words), lower case. Lives in the site: src/core stays a verbatim copy of the wallet.
import { base64 } from '@scure/base'
import { signMessage } from '../core/message'
import { SIGNATURE_TAG } from '../core/voiceprint'
import { SIGNATURE_TAG3 } from '../core/inscription3'

/** Attestation tags signed with MESSAGE_MAGIC. Add new ones here. */
export const ATTESTATION_TAGS = [SIGNATURE_TAG, SIGNATURE_TAG3] as const

export class ReservedMessageError extends Error {}

/** The message as the prefix check sees it. */
export function normalizeForCheck(message: string): string {
  return message
    .normalize('NFKC')
    .replace(/[\p{Cf}\u180E\u034F]/gu, '') // format chars: U+FEFF, U+200B-U+200F, U+2060, U+00AD...
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // combining marks (accents, the dot of a Turkish capital I)
    .replace(/[\s\p{Z}]/gu, '')
    .toLowerCase()
}

/** Normalised reserved prefixes: each tag without its trailing version token ('v2', 'v3'). */
export const RESERVED_PREFIXES: readonly string[] = ATTESTATION_TAGS.map((t) => normalizeForCheck(t.replace(/\s+v\d+\s*$/i, '')))

/** True if this text must not be signed from the panel: it reads as a voiceprint attestation. */
export function isReservedMessage(message: string): boolean {
  const n = normalizeForCheck(message)
  return RESERVED_PREFIXES.some((p) => n.startsWith(p))
}

export const RESERVED_REASON = 'Refused: messages that start with "Voicecoin voiceprint" or "Voicecoin inscription" are voiceprint attestations. A site that asks you to sign one is trying to publish a voice in your name. Voiceprints are signed only from the voiceprint panel of your own name.'

/**
 * Sign a user's message (Bitcoin Core signmessage format, base64), refusing reserved
 * (attestation-like) text. The only message signer the site exports: offline.signMessageB64
 * is this function. Attestations are signed inside src/core (voiceprint/inscription3), not here.
 */
export function signUserMessage(message: string, priv: Uint8Array): string {
  if (isReservedMessage(message)) throw new ReservedMessageError(RESERVED_REASON)
  return base64.encode(signMessage(message, priv))
}
