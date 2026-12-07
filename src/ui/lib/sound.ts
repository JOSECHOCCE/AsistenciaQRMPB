'use client';

/**
 * Motor de micro-sonidos táctiles sintetizados con Web Audio API.
 * Cero archivos externos, latencia instantánea y control de silencio persistente.
 */

const STORAGE_KEY = 'ae3:sound:enabled';

let audioCtx: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function tone(
  freq: number,
  durationMs: number,
  options: {
    type?: OscillatorType;
    gain?: number;
    endFreq?: number;
    delayMs?: number;
  } = {}
) {
  if (!isSoundEnabled()) return;
  const ctx = getContext();
  if (!ctx) return;

  const now = ctx.currentTime + (options.delayMs ?? 0) / 1000;
  const duration = durationMs / 1000;

  const osc = ctx.createOscillator();
  const gainNode = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  osc.type = options.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, now);
  if (options.endFreq) {
    osc.frequency.exponentialRampToValueAtTime(options.endFreq, now + duration);
  }

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2400, now);

  const peak = options.gain ?? 0.045;
  gainNode.gain.setValueAtTime(0.0001, now);
  gainNode.gain.exponentialRampToValueAtTime(peak, now + 0.008);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(filter);
  filter.connect(gainNode);
  gainNode.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + duration + 0.015);
}

export const soundFX = {
  /** Clic táctil ultra sutil para navegación y pestañas */
  tick() {
    tone(520, 42, { type: 'triangle', gain: 0.032, endFreq: 380 });
  },
  /** Transición suave al cambiar de vista o período */
  morph() {
    tone(392, 68, { type: 'sine', gain: 0.03, endFreq: 523.25 });
  },
  /** Apertura elegante para Ctrl+K o drawer lateral */
  open() {
    tone(440, 85, { type: 'sine', gain: 0.034 });
    tone(659.25, 110, { type: 'sine', gain: 0.028, delayMs: 42 });
  },
  /** Cierre suave */
  close() {
    tone(523.25, 70, { type: 'sine', gain: 0.026, endFreq: 370 });
  },
  /** Confirmación cristalina (ingreso puntual / sincronización completada) */
  success() {
    tone(587.33, 95, { type: 'sine', gain: 0.042 });
    tone(880, 165, { type: 'sine', gain: 0.04, delayMs: 65 });
  },
  /** Atención o aviso cálido (incidencia / tardanza) */
  alert() {
    tone(466.16, 95, { type: 'triangle', gain: 0.038 });
    tone(415.3, 130, { type: 'triangle', gain: 0.034, delayMs: 110 });
  },
};
