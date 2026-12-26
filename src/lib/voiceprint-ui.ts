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

/** The one attribution to show: the voiceprint's if there is one, else the v3 inscription's. */
export function shownAttribution(view: Pick<VoiceIDView, 'voiceprint' | 'inscription'>): Attribution | null {
  return view.voiceprint?.attribution ?? view.inscription?.attribution ?? null
}
