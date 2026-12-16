'use client';

import type { AlertSoundConfig, AlertSoundPreset } from '@/types/database';

/**
 * Generador de alertas sonoras Web Audio API + soporte para audio personalizado (.mp3/.wav)
 * con respaldo automático al timbre generado por código para evitar fallos sin red.
 */

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

export interface AlertSoundPresetMeta {
  id: Exclude<AlertSoundPreset, 'custom_audio'>;
  name: string;
  description: string;
}

export const ALERT_SOUND_PRESETS: AlertSoundPresetMeta[] = [
  {
    id: 'classic_bell',
    name: 'Timbre Doble Clásico',
    description: 'Doble campana ascendente de alta potencia para uso en moto.',
  },
  {
    id: 'rappi_chime',
    name: 'Alerta Dinámica (Estilo App)',
    description: 'Melodía rápida de 4 notas tipo plataforma de domicilios.',
  },
  {
    id: 'moto_siren',
    name: 'Urgente / Sirena Corta',
    description: 'Pulso bitonal agudo pensado para ruido fuerte en la calle.',
  },
  {
    id: 'soft_radar',
    name: 'Sonar Suave',
    description: 'Campana armónica nítida y menos estridente.',
  },
];

let sharedAudioContext: AudioContext | null = null;
let activeSoundConfig: AlertSoundConfig = {
  preset: 'classic_bell',
  custom_audio_data_url: null,
  custom_audio_name: null,
  volume: 0.9,
  updated_at: '2026-01-01T00:00:00.000Z',
};

export function setActiveAlertSoundConfig(config: AlertSoundConfig): void {
  activeSoundConfig = { ...config };
}

export function getActiveAlertSoundConfig(): AlertSoundConfig {
  return { ...activeSoundConfig };
}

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
 * Desbloquea el AudioContext tras un gesto del usuario en la app móvil.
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
  peakGain = 0.28,
  wave: OscillatorType = 'triangle'
): void {
  const mainOsc = ctx.createOscillator();
  const harmonicOsc = ctx.createOscillator();
  const noteGain = ctx.createGain();
  const harmonicGain = ctx.createGain();

  mainOsc.type = wave;
  mainOsc.frequency.setValueAtTime(frequencyHz, startTime);

  harmonicOsc.type = 'sine';
  harmonicOsc.frequency.setValueAtTime(frequencyHz * 2, startTime);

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

async function playSynthesizedPreset(
  preset: Exclude<AlertSoundPreset, 'custom_audio'>,
  volume: number
): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const scale = Math.min(1.15, Math.max(0.25, volume));
    const base = ctx.currentTime + 0.01;

    if (preset === 'rappi_chime') {
      // Melodía enérgica de 4 notas ascendentes con remate brillante
      scheduleBellNote(ctx, 659.25, base, 0.1, 0.28 * scale, 'triangle');
      scheduleBellNote(ctx, 880, base + 0.09, 0.1, 0.31 * scale, 'triangle');
      scheduleBellNote(ctx, 1174.66, base + 0.18, 0.11, 0.34 * scale, 'triangle');
      scheduleBellNote(ctx, 1567.98, base + 0.27, 0.28, 0.38 * scale, 'triangle');
      scheduleBellNote(ctx, 1174.66, base + 0.62, 0.1, 0.3 * scale, 'triangle');
      scheduleBellNote(ctx, 1567.98, base + 0.72, 0.32, 0.38 * scale, 'triangle');
    } else if (preset === 'moto_siren') {
      // Doble pulso bitonal de alta visibilidad auditiva
      for (let i = 0; i < 3; i += 1) {
        const offset = base + i * 0.28;
        scheduleBellNote(ctx, 1100, offset, 0.12, 0.32 * scale, 'sawtooth');
        scheduleBellNote(ctx, 1480, offset + 0.12, 0.13, 0.34 * scale, 'sawtooth');
      }
    } else if (preset === 'soft_radar') {
      // Campana armónica nítida
      scheduleBellNote(ctx, 523.25, base, 0.22, 0.24 * scale, 'sine');
      scheduleBellNote(ctx, 783.99, base + 0.14, 0.28, 0.28 * scale, 'sine');
      scheduleBellNote(ctx, 1046.5, base + 0.3, 0.4, 0.3 * scale, 'sine');
    } else {
      // classic_bell: Doble campana ascendente (La5 -> Re6 -> Mi6 / Sol6)
      scheduleBellNote(ctx, 880, base, 0.14, 0.32 * scale, 'triangle');
      scheduleBellNote(ctx, 1174.66, base + 0.11, 0.14, 0.34 * scale, 'triangle');
      scheduleBellNote(ctx, 1318.51, base + 0.22, 0.24, 0.36 * scale, 'triangle');

      const secondBell = base + 0.48;
      scheduleBellNote(ctx, 880, secondBell, 0.14, 0.32 * scale, 'triangle');
      scheduleBellNote(
        ctx,
        1174.66,
        secondBell + 0.11,
        0.14,
        0.35 * scale,
        'triangle'
      );
      scheduleBellNote(
        ctx,
        1567.98,
        secondBell + 0.22,
        0.32,
        0.38 * scale,
        'triangle'
      );
    }

    return ctx.state === 'running';
  } catch {
    return false;
  }
}

function triggerAlertVibration(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const navWithActivation = navigator as Navigator & {
      userActivation?: { hasBeenActive?: boolean };
    };
    if (
      navWithActivation.userActivation &&
      !navWithActivation.userActivation.hasBeenActive
    ) {
      return;
    }
    try {
      navigator.vibrate([180, 90, 220]);
    } catch {
      // Ignorar si el navegador restringe vibración
    }
  }
}

let loopSessionId = 0;
let loopTimerId: number | null = null;
let activeCustomAudio: HTMLAudioElement | null = null;

function stopActiveCustomAudio(): void {
  if (!activeCustomAudio) return;
  try {
    activeCustomAudio.onended = null;
    activeCustomAudio.onerror = null;
    activeCustomAudio.pause();
    activeCustomAudio.currentTime = 0;
  } catch {
    // Ignorar error al detener audio
  }
  activeCustomAudio = null;
}

/**
 * Detiene inmediatamente el bucle de alerta de nuevo pedido y silencia cualquier audio en curso.
 */
export function stopNewOrderAlertLoop(): void {
  loopSessionId += 1;
  if (typeof window !== 'undefined' && loopTimerId !== null) {
    window.clearTimeout(loopTimerId);
    loopTimerId = null;
  }
  stopActiveCustomAudio();

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const navWithActivation = navigator as Navigator & {
      userActivation?: { hasBeenActive?: boolean };
    };
    if (
      !navWithActivation.userActivation ||
      navWithActivation.userActivation.hasBeenActive
    ) {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignorar
      }
    }
  }
}

/**
 * Inicia la reproducción en bucle continuo de la alerta de nuevo pedido
 * hasta que se llame a stopNewOrderAlertLoop().
 */
export function startNewOrderAlertLoop(
  overrideConfig?: AlertSoundConfig
): void {
  if (typeof window === 'undefined') return;

  stopNewOrderAlertLoop();
  const mySessionId = loopSessionId;

  const scheduleNextCycle = (delayMs: number) => {
    if (mySessionId !== loopSessionId) return;
    loopTimerId = window.setTimeout(() => {
      loopTimerId = null;
      void runCycle();
    }, delayMs);
  };

  const runSynthCycle = async (
    preset: Exclude<AlertSoundPreset, 'custom_audio'>,
    vol: number
  ) => {
    if (mySessionId !== loopSessionId) return;
    triggerAlertVibration();
    await playSynthesizedPreset(preset, vol);
    scheduleNextCycle(1750);
  };

  const runCycle = async () => {
    if (mySessionId !== loopSessionId) return;

    const cfg = overrideConfig ?? activeSoundConfig;
    const vol = Math.min(1, Math.max(0.3, Number(cfg.volume) || 0.9));

    if (cfg.preset === 'custom_audio' && cfg.custom_audio_data_url) {
      stopActiveCustomAudio();
      try {
        const audio = new Audio(cfg.custom_audio_data_url);
        audio.volume = vol;
        activeCustomAudio = audio;
        triggerAlertVibration();

        audio.onended = () => {
          if (activeCustomAudio === audio) {
            activeCustomAudio = null;
          }
          scheduleNextCycle(500);
        };
        audio.onerror = () => {
          if (activeCustomAudio === audio) {
            activeCustomAudio = null;
          }
          void runSynthCycle('classic_bell', vol);
        };

        await audio.play();
        return;
      } catch {
        stopActiveCustomAudio();
        await runSynthCycle('classic_bell', vol);
        return;
      }
    }

    const synthPreset: Exclude<AlertSoundPreset, 'custom_audio'> =
      cfg.preset === 'custom_audio' ? 'classic_bell' : cfg.preset;
    await runSynthCycle(synthPreset, vol);
  };

  void runCycle();
}

/**
 * Reproduce la alerta configurada una sola vez (audio propio de la central o tono Web Audio),
 * con respaldo automático al timbre clásico si el archivo falla o el navegador lo bloquea.
 */
export async function playNewOrderAlert(
  overrideConfig?: AlertSoundConfig
): Promise<boolean> {
  const cfg = overrideConfig ?? activeSoundConfig;
  const vol = Math.min(1, Math.max(0.3, Number(cfg.volume) || 0.9));

  triggerAlertVibration();

  if (cfg.preset === 'custom_audio' && cfg.custom_audio_data_url) {
    try {
      const audio = new Audio(cfg.custom_audio_data_url);
      audio.volume = vol;
      await audio.play();
      return true;
    } catch {
      // Respaldo inmediato al timbre Web Audio si falla el audio personalizado
      return playSynthesizedPreset('classic_bell', vol);
    }
  }

  const synthPreset: Exclude<AlertSoundPreset, 'custom_audio'> =
    cfg.preset === 'custom_audio' ? 'classic_bell' : cfg.preset;
  return playSynthesizedPreset(synthPreset, vol);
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
