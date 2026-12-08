'use client';

/**
 * Generador de alertas sonoras 100% basado en Web Audio API (OscillatorNode + GainNode).
 * No depende de ningún archivo .mp3 o .wav externo, evitando errores 404 y bloqueos de red.
 */

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

let sharedAudioContext: AudioContext | null = null;

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }

  if (sharedAudioContext && sharedAudioContext.state !== 'closed') {
    return sharedAudioContext;
  }

  const AudioCtx =
    window.AudioContext || (window as WebkitWindow).webkitAudioContext;

  if (!AudioCtx) {
    return null;
  }

  try {
    sharedAudioContext = new AudioCtx();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export function isAudioUnlocked(): boolean {
  return Boolean(sharedAudioContext && sharedAudioContext.state === 'running');
}

/**
 * Desbloquea el AudioContext tras un gesto del usuario (activar switch de conexión,
 * tocar pantalla o pulsar "Probar timbre").
 */
export async function unlockAudioContext(): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    return false;
  }

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    // Pulso silencioso ultracorto de 10 ms para garantizar desbloqueo en iOS Safari / Android Chrome
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    osc.frequency.setValueAtTime(440, now);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.01);

    return ctx.state === 'running';
  } catch {
    return false;
  }
}

function scheduleBellNote(
  ctx: AudioContext,
  frequencyHz: number,
  startTime: number,
  durationSec: number,
  peakGain = 0.28
): void {
  // Oscilador principal (triangle: cuerpo cálido y audible en parlante de celular en la calle)
  const mainOsc = ctx.createOscillator();
  const harmonicOsc = ctx.createOscillator();
  const noteGain = ctx.createGain();
  const harmonicGain = ctx.createGain();

  mainOsc.type = 'triangle';
  mainOsc.frequency.setValueAtTime(frequencyHz, startTime);

  // Armónico superior suave (octava brillante tipo campana)
  harmonicOsc.type = 'sine';
  harmonicOsc.frequency.setValueAtTime(frequencyHz * 2, startTime);

  // Envolvente ADSR limpia sin clics
  noteGain.gain.setValueAtTime(0.0001, startTime);
  noteGain.gain.linearRampToValueAtTime(peakGain, startTime + 0.014);
  noteGain.gain.exponentialRampToValueAtTime(
    0.0008,
    startTime + Math.max(0.06, durationSec)
  );

  harmonicGain.gain.setValueAtTime(0.0001, startTime);
  harmonicGain.gain.linearRampToValueAtTime(peakGain * 0.35, startTime + 0.01);
  harmonicGain.gain.exponentialRampToValueAtTime(
    0.0005,
    startTime + Math.max(0.05, durationSec * 0.75)
  );

  mainOsc.connect(noteGain);
  harmonicOsc.connect(harmonicGain);
  noteGain.connect(ctx.destination);
  harmonicGain.connect(ctx.destination);

  mainOsc.start(startTime);
  harmonicOsc.start(startTime);
  mainOsc.stop(startTime + durationSec + 0.02);
  harmonicOsc.stop(startTime + durationSec + 0.02);
}

/**
 * Reproduce el timbre potente de nuevo pedido / oferta exclusiva (campana doble de despacho:
 * secuencia ascendente 880 Hz -> 1174.66 Hz -> 1318.51 Hz repetida dos veces).
 */
export async function playNewOrderAlert(): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    return false;
  }

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const base = ctx.currentTime + 0.01;

    // Primera campana ascendente (La5 -> Re6 -> Mi6)
    scheduleBellNote(ctx, 880, base, 0.14, 0.32);
    scheduleBellNote(ctx, 1174.66, base + 0.11, 0.14, 0.34);
    scheduleBellNote(ctx, 1318.51, base + 0.22, 0.24, 0.36);

    // Segunda campana de confirmación para máxima audibilidad en exteriores
    const secondBell = base + 0.48;
    scheduleBellNote(ctx, 880, secondBell, 0.14, 0.32);
    scheduleBellNote(ctx, 1174.66, secondBell + 0.11, 0.14, 0.35);
    scheduleBellNote(ctx, 1567.98, secondBell + 0.22, 0.32, 0.38);

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([180, 90, 220]);
      } catch {
        // Ignorar si el navegador restringe vibración
      }
    }

    return ctx.state === 'running';
  } catch {
    return false;
  }
}

/**
 * Breve tono de confirmación al activar o desactivar el interruptor de conexión.
 */
export async function playConnectionTone(isOnline: boolean): Promise<void> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const now = ctx.currentTime + 0.01;
    if (isOnline) {
      scheduleBellNote(ctx, 587.33, now, 0.11, 0.22); // Re5
      scheduleBellNote(ctx, 880, now + 0.1, 0.2, 0.26); // La5
    } else {
      scheduleBellNote(ctx, 659.25, now, 0.11, 0.18); // Mi5
      scheduleBellNote(ctx, 440, now + 0.1, 0.18, 0.18); // La4
    }
  } catch {
    // Silencioso en caso de bloqueo del navegador
  }
}

/**
 * Breve acorde positivo al completar un paso del pedido (recogido / entregado).
 */
export async function playStepSuccessTone(): Promise<void> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const now = ctx.currentTime + 0.01;
    scheduleBellNote(ctx, 783.99, now, 0.1, 0.22); // Sol5
    scheduleBellNote(ctx, 1046.5, now + 0.09, 0.22, 0.26); // Do6
  } catch {
    // Silencioso en caso de bloqueo del navegador
  }
}
