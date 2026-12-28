// The Voicecoin logo animation: the 35 spinner frames from voicecoin-qt
// (src/qt/res/movies/spinner-000..034.png), played in order on an <img>.
export const FRAME_COUNT = 35;
export const FRAME_MS = 40;

export const frameUrl = (i: number): string => `${import.meta.env.BASE_URL}img/spinner/spinner-${String(i).padStart(3, '0')}.png`;

export function startSpinner(img: HTMLImageElement): () => void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  // Preload so the loop never flickers on a slow first pass.
  for (let i = 0; i < FRAME_COUNT; i++) new Image().src = frameUrl(i);
  let frame = 0;
  let last = 0;
  let raf = 0;
  const tick = (now: number) => {
    if (now - last >= FRAME_MS) {
      frame = (frame + 1) % FRAME_COUNT;
      img.src = frameUrl(frame);
      last = now;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}
