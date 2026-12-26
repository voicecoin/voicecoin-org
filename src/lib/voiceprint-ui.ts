// Small rules for the voiceprint panel, kept out of the component so they have unit tests
// (tests/unit/voiceprint-ui.test.ts).
import type { Attribution } from '../core/voiceprint'
import type { VoiceIDView } from '../core/wallet'

/** The panel takes ECAPA-TDNN int8 templates only: exactly this many bytes. */
export const TEMPLATE_BYTES = 192

/** Checked on File.size before the file is read, so a large file is never loaded. '' = fine. */
export function templateSizeError(size: number): string {
  if (size === TEMPLATE_BYTES) return ''
  return `A template file is exactly ${TEMPLATE_BYTES} bytes (ECAPA-TDNN int8); this one is ${size}.`
}

export interface ShownAttribution { source: 'voiceprint' | 'inscription'; attribution: Attribution }

/**
 * Every attribution the view carries, one line each: the voiceprint's and the v3 inscription's.
 * `disagree` is true when both are there and differ, so the page can warn instead of picking one.
 * `unattributed` is set when a v3 inscription is there but has no attribution (an incomplete work:
 * its parts are not all on chain, so the head's signature covers nothing yet). `checked` is true
 * only when there is something attributed and nothing unattributed: the page may then say it was
 * checked in this browser.
 */
export function shownAttributions(view: Pick<VoiceIDView, 'voiceprint' | 'inscription'>): {
  lines: ShownAttribution[]
  disagree: boolean
  unattributed: string | null
  checked: boolean
} {
  const lines: ShownAttribution[] = []
  if (view.voiceprint?.attribution) lines.push({ source: 'voiceprint', attribution: view.voiceprint.attribution })
  if (view.inscription?.attribution) lines.push({ source: 'inscription', attribution: view.inscription.attribution })
  let unattributed: string | null = null
  if (view.inscription && !view.inscription.attribution) {
    const why = view.inscription.resolved && !view.inscription.resolved.complete ? 'inscription incomplete' : 'inscription not attributed'
    unattributed = `Unattributed: ${why}${view.inscription.problem ? ` (${view.inscription.problem})` : ''}.`
  }
  return {
    lines,
    disagree: lines.length === 2 && lines[0].attribution !== lines[1].attribution,
    unattributed,
    checked: lines.length > 0 && !unattributed,
  }
}

/**
 * Generation counter for async file reads: only the newest read may write state. A read that
 * finishes after another file was picked, or after Cancel, is dropped.
 */
export function latestOnly() {
  let gen = 0
  return {
    /** Start a read; keep the token. */
    next: (): number => ++gen,
    /** Cancel any read in flight. */
    cancel: (): void => { gen++ },
    /** Is this read still the newest? */
    current: (token: number): boolean => token === gen,
  }
}

export type TemplateRead = { bytes: Uint8Array; error?: undefined } | { bytes?: undefined; error: string }

/**
 * Size check, read, content check. Resolves to null when the read went stale (a newer pick or a
 * Cancel happened while arrayBuffer() was pending), so the caller does not touch state.
 */
export async function readTemplate(
  file: { size: number; arrayBuffer(): Promise<ArrayBuffer> },
  gate: ReturnType<typeof latestOnly>,
  check: (bytes: Uint8Array) => void,
): Promise<TemplateRead | null> {
  const token = gate.next()
  const sizeErr = templateSizeError(file.size) // before reading: a large file is never loaded
  if (sizeErr) return { error: sizeErr }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!gate.current(token)) return null
  try { check(bytes); return { bytes } } catch (e) { return { error: (e as Error).message } }
}
