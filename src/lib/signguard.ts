// The sign-message panel and voiceprint attestations use the same MESSAGE_MAGIC, so a page
// that talks a user into signing "Voicecoin voiceprint v2 ..." gets a signature that verifies
// as an attestation by that key. The panel refuses any such message. The check runs on a
// normalised copy so look-alike text cannot slip past it:
//   NFKC (fullwidth letters -> ASCII, NBSP and other spaces -> U+0020), drop format and
//   zero-width characters (BOM U+FEFF, ZWSP U+200B, ZWJ/ZWNJ, word joiner, soft hyphen...),
//   drop combining marks, drop all whitespace (leading space/tab/LF/CRLF, any run between
//   words), lower case. Lives in the site: src/core stays a verbatim copy of the wallet.
import { signMessageB64 } from './offline'

/** Normalised form of the reserved prefix (SIGNATURE_TAG 'Voicecoin voiceprint v2' starts with it). */
const RESERVED = 'voicecoinvoiceprint'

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

/** True if this text must not be signed from the panel: it reads as a voiceprint attestation. */
export function isReservedMessage(message: string): boolean {
  return normalizeForCheck(message).startsWith(RESERVED)
}

export const RESERVED_REASON = 'Refused: messages that start with "Voicecoin voiceprint" are voiceprint attestations. A site that asks you to sign one is trying to publish a voice in your name. Voiceprints are signed only from the voiceprint panel of your own name.'

/** Sign a user's message, refusing reserved (attestation-like) text. */
export function signUserMessage(message: string, priv: Uint8Array): string {
  if (isReservedMessage(message)) throw new ReservedMessageError(RESERVED_REASON)
  return signMessageB64(message, priv)
}
