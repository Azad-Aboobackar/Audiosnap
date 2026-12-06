import { useEffect, useRef } from 'react';

/**
 * Renders a static peak waveform of the extracted audio.
 *
 * The blob was produced by AudioSnap itself, so decoding it with
 * WebAudio is same-origin and reliable — unlike decoding arbitrary
 * website media, which we deliberately do not attempt here.
 */
export default function Waveform({ src, themeKey }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    let audioCtx = null;

    (async () => {
      try {
        const response = await fetch(src);
        const arrayBuffer = await response.arrayBuffer();
        audioCtx = new AudioContext();
        const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
        if (cancelled) return;
        draw(canvasRef.current, audioBuffer);
      } catch {
        // Waveform is decorative — fail silently.
      } finally {
        audioCtx?.close().catch(() => {});
      }
    })();

    return () => {
      cancelled = true;
    };
    // themeKey re-draws with the new palette after a theme switch.
  }, [src, themeKey]);

  return <canvas ref={canvasRef} className="waveform" height={56} aria-hidden="true" />;
}

function draw(canvas, audioBuffer) {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 336;
  const height = 56;
  canvas.width = width * dpr;
  canvas.height = height * dpr;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const styles = getComputedStyle(canvas);
  const barColor = styles.getPropertyValue('--accent').trim() || '#6366f1';
  const trackColor = styles.getPropertyValue('--wave-track').trim() || 'rgba(127,127,127,0.25)';

  const bars = Math.floor(width / 3);
  const samples = audioBuffer.getChannelData(0);
  const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : samples;
  const step = Math.max(1, Math.floor(samples.length / bars));

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = trackColor;
  ctx.fillRect(0, height / 2 - 0.5, width, 1);

  ctx.fillStyle = barColor;
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    const from = i * step;
    const to = Math.min(samples.length, from + step);
    for (let j = from; j < to; j += 16) {
      const v = Math.max(Math.abs(samples[j]), Math.abs(right[j]));
      if (v > peak) peak = v;
    }
    const barHeight = Math.max(2, peak * (height - 8));
    const x = i * 3;
    ctx.fillRect(x, (height - barHeight) / 2, 2, barHeight);
  }
}
