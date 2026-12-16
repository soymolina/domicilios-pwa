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

const ALERT_SOUND_STORAGE_KEY = 'nexa_alert_sound_config_v1';
const SILENT_WAV_DATA_URL =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
const VALID_PRESETS = new Set<AlertSoundPreset>([
  'classic_bell',
  'rappi_chime',
  'moto_siren',
  'soft_radar',
  'custom_audio',
]);

let sharedAudioContext: AudioContext | null = null;
let fallbackAudioElement: HTMLAudioElement | null = null;
let fallbackAudioUnlocked = false;

let decodedAudioDataUrl: string | null = null;
let decodedAudioBuffer: AudioBuffer | null = null;
let decodingAudioDataUrl: string | null = null;
let decodingAudioPromise: Promise<AudioBuffer | null> | null = null;

function hydrateActiveSoundConfigFromStorage(): AlertSoundConfig {
  const defaults: AlertSoundConfig = {
    preset: 'classic_bell',
    custom_audio_data_url: null,
    custom_audio_name: null,
    volume: 0.9,
    updated_at: '2026-01-01T00:00:00.000Z',
  };

  if (typeof window === 'undefined') {
    return defaults;
  }

  try {
    const raw = window.localStorage.getItem(ALERT_SOUND_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AlertSoundConfig>;
    const preset =
      parsed?.preset && VALID_PRESETS.has(parsed.preset)
        ? parsed.preset
        : 'classic_bell';
    const rawVol = Number(parsed?.volume ?? 0.9);
    const volume = Number.isFinite(rawVol)
      ? Math.min(1, Math.max(0.3, Math.round(rawVol * 100) / 100))
      : 0.9;
    const customDataUrl =
      typeof parsed?.custom_audio_data_url === 'string' &&
      parsed.custom_audio_data_url.startsWith('data:audio/')
        ? parsed.custom_audio_data_url
        : null;

    return {
      preset:
        preset === 'custom_audio' && !customDataUrl ? 'classic_bell' : preset,
      custom_audio_data_url: customDataUrl,
      custom_audio_name:
        typeof parsed?.custom_audio_name === 'string' &&
        parsed.custom_audio_name.trim()
          ? parsed.custom_audio_name.trim()
          : null,
      volume,
      updated_at:
        typeof parsed?.updated_at === 'string' && parsed.updated_at
          ? parsed.updated_at
          : defaults.updated_at,
    };
  } catch {
    return defaults;
  }
}

let activeSoundConfig: AlertSoundConfig = hydrateActiveSoundConfigFromStorage();

let isAlertLoopActive = false;
let loopSessionId = 0;
let loopTimerId: number | null = null;
let activeLoopGain: GainNode | null = null;
let activeLoopBufferSource: AudioBufferSourceNode | null = null;
let activeLoopOscillators: OscillatorNode[] = [];
let activeCustomAudio: HTMLAudioElement | null = null;

let previewSessionId = 0;
let activePreviewGain: GainNode | null = null;
let activePreviewSource: AudioBufferSourceNode | null = null;
let activePreviewOscillators: OscillatorNode[] = [];
let activePreviewAudio: HTMLAudioElement | null = null;

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer | null {
  if (typeof window === 'undefined') return null;
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUrl.slice(0, commaIdx).toLowerCase();
    if (!header.includes(';base64')) return null;

    const base64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  } catch {
    return null;
  }
}

function decodeAudioBufferCompat(
  ctx: AudioContext,
  raw: ArrayBuffer
): Promise<AudioBuffer> {
  const copy = raw.slice(0);
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    try {
      const maybePromise = ctx.decodeAudioData(
        copy,
        (buf) => {
          if (!settled) {
            settled = true;
            resolve(buf);
          }
        },
        (err) => {
          if (!settled) {
            settled = true;
            reject(err ?? new Error('No se pudo decodificar el audio'));
          }
        }
      );
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(
          (buf) => {
            if (!settled) {
              settled = true;
              resolve(buf);
            }
          },
          (err) => {
            if (!settled) {
              settled = true;
              reject(err);
            }
          }
        );
      }
    } catch (err) {
      if (!settled) {
        settled = true;
        reject(err);
      }
    }
  });
}

async function getOrDecodeCustomAudioBuffer(
  ctx: AudioContext,
  dataUrl: string
): Promise<AudioBuffer | null> {
  if (decodedAudioDataUrl === dataUrl && decodedAudioBuffer) {
    return decodedAudioBuffer;
  }
  if (decodingAudioDataUrl === dataUrl && decodingAudioPromise) {
    return decodingAudioPromise;
  }

  decodingAudioDataUrl = dataUrl;
  const promise = (async () => {
    try {
      const raw = dataUrlToArrayBuffer(dataUrl);
      if (!raw) return null;
      const buffer = await decodeAudioBufferCompat(ctx, raw);
      if (decodingAudioDataUrl === dataUrl) {
        decodedAudioDataUrl = dataUrl;
        decodedAudioBuffer = buffer;
      }
      return buffer;
    } catch {
      return null;
    } finally {
      if (decodingAudioDataUrl === dataUrl) {
        decodingAudioDataUrl = null;
        decodingAudioPromise = null;
      }
    }
  })();

  decodingAudioPromise = promise;
  return promise;
}

export function setActiveAlertSoundConfig(config: AlertSoundConfig): void {
  const prevPreset = activeSoundConfig.preset;
  const prevDataUrl = activeSoundConfig.custom_audio_data_url;
  activeSoundConfig = { ...config };

  if (config.custom_audio_data_url !== prevDataUrl) {
    decodedAudioDataUrl = null;
    decodedAudioBuffer = null;
    decodingAudioDataUrl = null;
    decodingAudioPromise = null;
  }

  if (
    config.preset === 'custom_audio' &&
    config.custom_audio_data_url &&
    sharedAudioContext &&
    sharedAudioContext.state !== 'closed'
  ) {
    void getOrDecodeCustomAudioBuffer(
      sharedAudioContext,
      config.custom_audio_data_url
    );
  }

  if (
    isAlertLoopActive &&
    (config.preset !== prevPreset ||
      config.custom_audio_data_url !== prevDataUrl)
  ) {
    startNewOrderAlertLoop();
  }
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

async function resumeAudioContextWithTimeout(
  ctx: AudioContext,
  timeoutMs = 350
): Promise<boolean> {
  if (ctx.state === 'running') return true;
  if (ctx.state === 'closed') return false;
  if (typeof window === 'undefined') return false;

  try {
    await Promise.race([
      ctx.resume(),
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, timeoutMs);
      }),
    ]);
    return (ctx.state as AudioContextState) === 'running';
  } catch {
    return false;
  }
}

export function isAudioUnlocked(): boolean {
  return Boolean(sharedAudioContext && sharedAudioContext.state === 'running');
}

/**
 * Desbloquea el AudioContext y pre-habilita audio personalizado tras un gesto del usuario.
 */
export async function unlockAudioContext(): Promise<boolean> {
  const ctx = getOrCreateAudioContext();

  if (
    typeof window !== 'undefined' &&
    !fallbackAudioUnlocked &&
    !activeCustomAudio &&
    !activePreviewAudio
  ) {
    try {
      if (!fallbackAudioElement) {
        fallbackAudioElement = new Audio(SILENT_WAV_DATA_URL);
        fallbackAudioElement.preload = 'auto';
      }
      fallbackAudioElement.volume = 0;
      const playPromise = fallbackAudioElement.play();
      if (playPromise && typeof playPromise.then === 'function') {
        void playPromise
          .then(() => {
            fallbackAudioUnlocked = true;
            if (
              fallbackAudioElement &&
              activeCustomAudio !== fallbackAudioElement &&
              activePreviewAudio !== fallbackAudioElement
            ) {
              fallbackAudioElement.pause();
              fallbackAudioElement.currentTime = 0;
            }
          })
          .catch(() => {
            // El navegador bloqueó reproducción silenciosa; se reintentará en el siguiente gesto
          });
      }
    } catch {
      // Ignorar si el navegador restringe HTMLAudioElement
    }
  }

  if (!ctx) {
    return false;
  }

  try {
    await resumeAudioContextWithTimeout(ctx, 400);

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

    if (
      activeSoundConfig.preset === 'custom_audio' &&
      activeSoundConfig.custom_audio_data_url
    ) {
      void getOrDecodeCustomAudioBuffer(
        ctx,
        activeSoundConfig.custom_audio_data_url
      );
    }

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
  wave: OscillatorType = 'triangle',
  destination?: AudioNode,
  oscCollector?: OscillatorNode[]
): void {
  const mainOsc = ctx.createOscillator();
  const harmonicOsc = ctx.createOscillator();
  const noteGain = ctx.createGain();
  const harmonicGain = ctx.createGain();
  const target = destination ?? ctx.destination;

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
  noteGain.connect(target);
  harmonicGain.connect(target);

  mainOsc.start(startTime);
  harmonicOsc.start(startTime);
  mainOsc.stop(startTime + durationSec + 0.02);
  harmonicOsc.stop(startTime + durationSec + 0.02);

  if (oscCollector) {
    oscCollector.push(mainOsc, harmonicOsc);
  }
}

interface PlaySynthOptions {
  destination?: AudioNode;
  oscCollector?: OscillatorNode[];
  isStillValid?: () => boolean;
}

async function playSynthesizedPreset(
  preset: Exclude<AlertSoundPreset, 'custom_audio'>,
  volume: number,
  options?: PlaySynthOptions
): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;

  try {
    const running = await resumeAudioContextWithTimeout(ctx);
    if (options?.isStillValid && !options.isStillValid()) {
      return false;
    }
    if (!running && ctx.state !== 'running') {
      return false;
    }

    const scale = Math.min(1.15, Math.max(0.25, volume));
    const base = ctx.currentTime + 0.01;
    const dest = options?.destination;
    const collector = options?.oscCollector;

    if (preset === 'rappi_chime') {
      // Melodía enérgica de 4 notas ascendentes con remate brillante
      scheduleBellNote(ctx, 659.25, base, 0.1, 0.28 * scale, 'triangle', dest, collector);
      scheduleBellNote(ctx, 880, base + 0.09, 0.1, 0.31 * scale, 'triangle', dest, collector);
      scheduleBellNote(ctx, 1174.66, base + 0.18, 0.11, 0.34 * scale, 'triangle', dest, collector);
      scheduleBellNote(ctx, 1567.98, base + 0.27, 0.28, 0.38 * scale, 'triangle', dest, collector);
      scheduleBellNote(ctx, 1174.66, base + 0.62, 0.1, 0.3 * scale, 'triangle', dest, collector);
      scheduleBellNote(ctx, 1567.98, base + 0.72, 0.32, 0.38 * scale, 'triangle', dest, collector);
    } else if (preset === 'moto_siren') {
      // Doble pulso bitonal de alta visibilidad auditiva
      for (let i = 0; i < 3; i += 1) {
        const offset = base + i * 0.28;
        scheduleBellNote(ctx, 1100, offset, 0.12, 0.32 * scale, 'sawtooth', dest, collector);
        scheduleBellNote(ctx, 1480, offset + 0.12, 0.13, 0.34 * scale, 'sawtooth', dest, collector);
      }
    } else if (preset === 'soft_radar') {
      // Campana armónica nítida
      scheduleBellNote(ctx, 523.25, base, 0.22, 0.24 * scale, 'sine', dest, collector);
      scheduleBellNote(ctx, 783.99, base + 0.14, 0.28, 0.28 * scale, 'sine', dest, collector);
      scheduleBellNote(ctx, 1046.5, base + 0.3, 0.4, 0.3 * scale, 'sine', dest, collector);
    } else {
      // classic_bell: Doble campana ascendente (La5 -> Re6 -> Mi6 / Sol6)
      scheduleBellNote(ctx, 880, base, 0.14, 0.32 * scale, 'triangle', dest, collector);
      scheduleBellNote(ctx, 1174.66, base + 0.11, 0.14, 0.34 * scale, 'triangle', dest, collector);
      scheduleBellNote(ctx, 1318.51, base + 0.22, 0.24, 0.36 * scale, 'triangle', dest, collector);

      const secondBell = base + 0.48;
      scheduleBellNote(ctx, 880, secondBell, 0.14, 0.32 * scale, 'triangle', dest, collector);
      scheduleBellNote(
        ctx,
        1174.66,
        secondBell + 0.11,
        0.14,
        0.35 * scale,
        'triangle',
        dest,
        collector
      );
      scheduleBellNote(
        ctx,
        1567.98,
        secondBell + 0.22,
        0.32,
        0.38 * scale,
        'triangle',
        dest,
        collector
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

function stopActiveLoopNodes(): void {
  if (activeLoopBufferSource) {
    try {
      activeLoopBufferSource.onended = null;
      activeLoopBufferSource.stop(0);
    } catch {
      // Ignorar si ya finalizó
    }
    try {
      activeLoopBufferSource.disconnect();
    } catch {
      // Ignorar
    }
    activeLoopBufferSource = null;
  }

  if (activeLoopOscillators.length > 0) {
    for (const osc of activeLoopOscillators) {
      try {
        osc.stop(0);
      } catch {
        // Ignorar si ya finalizó
      }
      try {
        osc.disconnect();
      } catch {
        // Ignorar
      }
    }
    activeLoopOscillators = [];
  }

  if (activeLoopGain) {
    try {
      activeLoopGain.disconnect();
    } catch {
      // Ignorar
    }
    activeLoopGain = null;
  }

  if (activeCustomAudio) {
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
}

/**
 * Detiene inmediatamente el bucle de alerta de nuevo pedido y silencia cualquier audio en curso.
 */
export function stopNewOrderAlertLoop(): void {
  isAlertLoopActive = false;
  loopSessionId += 1;
  if (typeof window !== 'undefined' && loopTimerId !== null) {
    window.clearTimeout(loopTimerId);
    loopTimerId = null;
  }
  stopActiveLoopNodes();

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
  isAlertLoopActive = true;
  const mySessionId = loopSessionId;
  const isSessionAlive = () =>
    isAlertLoopActive && mySessionId === loopSessionId;

  const scheduleNextCycle = (delayMs: number) => {
    if (!isSessionAlive()) return;
    if (loopTimerId !== null) {
      window.clearTimeout(loopTimerId);
    }
    loopTimerId = window.setTimeout(() => {
      loopTimerId = null;
      void runCycle();
    }, delayMs);
  };

  const runSynthCycle = async (
    preset: Exclude<AlertSoundPreset, 'custom_audio'>,
    vol: number
  ) => {
    if (!isSessionAlive()) return;
    const ctx = getOrCreateAudioContext();
    if (!ctx) {
      scheduleNextCycle(1750);
      return;
    }

    stopActiveLoopNodes();
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(1, ctx.currentTime);
    gain.connect(ctx.destination);
    const oscs: OscillatorNode[] = [];
    activeLoopGain = gain;
    activeLoopOscillators = oscs;

    triggerAlertVibration();
    await playSynthesizedPreset(preset, vol, {
      destination: gain,
      oscCollector: oscs,
      isStillValid: isSessionAlive,
    });
    if (!isSessionAlive()) {
      stopActiveLoopNodes();
      return;
    }
    scheduleNextCycle(1750);
  };

  const runCycle = async () => {
    if (!isSessionAlive()) return;

    const cfg = overrideConfig ?? activeSoundConfig;
    const vol = Math.min(1, Math.max(0.3, Number(cfg.volume) || 0.9));

    if (cfg.preset === 'custom_audio' && cfg.custom_audio_data_url) {
      const dataUrl = cfg.custom_audio_data_url;

      // 1. Motor primario: Web Audio API (AudioBufferSourceNode) — evita bloqueo NotAllowedError en WebView
      const ctx = getOrCreateAudioContext();
      if (ctx) {
        const running = await resumeAudioContextWithTimeout(ctx);
        if (!isSessionAlive()) return;

        if (running || ctx.state === 'running') {
          const buffer = await getOrDecodeCustomAudioBuffer(ctx, dataUrl);
          if (!isSessionAlive()) return;

          if (buffer) {
            try {
              stopActiveLoopNodes();
              const gain = ctx.createGain();
              gain.gain.setValueAtTime(vol, ctx.currentTime);
              gain.connect(ctx.destination);

              const source = ctx.createBufferSource();
              source.buffer = buffer;
              source.connect(gain);

              activeLoopGain = gain;
              activeLoopBufferSource = source;
              triggerAlertVibration();

              source.onended = () => {
                if (activeLoopBufferSource === source) {
                  activeLoopBufferSource = null;
                }
                if (activeLoopGain === gain) {
                  try {
                    gain.disconnect();
                  } catch {
                    // Ignorar
                  }
                  activeLoopGain = null;
                }
                if (isSessionAlive()) {
                  scheduleNextCycle(500);
                }
              };

              source.start(0);
              return;
            } catch {
              stopActiveLoopNodes();
            }
          }
        }
      }

      if (!isSessionAlive()) return;

      // 2. Respaldo secundario: HTMLAudioElement reutilizable pre-desbloqueado
      stopActiveLoopNodes();
      try {
        const audio = fallbackAudioElement ?? new Audio();
        fallbackAudioElement = audio;
        if (audio.src !== dataUrl) {
          audio.src = dataUrl;
        } else {
          audio.currentTime = 0;
        }
        audio.volume = vol;
        activeCustomAudio = audio;
        triggerAlertVibration();

        audio.onended = () => {
          if (activeCustomAudio === audio) {
            activeCustomAudio = null;
          }
          if (isSessionAlive()) {
            scheduleNextCycle(500);
          }
        };
        audio.onerror = () => {
          if (activeCustomAudio === audio) {
            activeCustomAudio = null;
          }
          if (isSessionAlive()) {
            void runSynthCycle('classic_bell', vol);
          }
        };

        await audio.play();
        if (!isSessionAlive()) {
          try {
            audio.onended = null;
            audio.onerror = null;
            audio.pause();
            audio.currentTime = 0;
          } catch {
            // Ignorar
          }
          if (activeCustomAudio === audio) {
            activeCustomAudio = null;
          }
        }
        return;
      } catch {
        stopActiveLoopNodes();
        if (isSessionAlive()) {
          await runSynthCycle('classic_bell', vol);
        }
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
 * Detiene cualquier reproducción de vista previa en curso (usado desde la central).
 */
export function stopAlertSoundPreview(): void {
  previewSessionId += 1;
  if (activePreviewSource) {
    try {
      activePreviewSource.onended = null;
      activePreviewSource.stop(0);
    } catch {
      // Ignorar
    }
    try {
      activePreviewSource.disconnect();
    } catch {
      // Ignorar
    }
    activePreviewSource = null;
  }

  if (activePreviewOscillators.length > 0) {
    for (const osc of activePreviewOscillators) {
      try {
        osc.stop(0);
      } catch {
        // Ignorar
      }
      try {
        osc.disconnect();
      } catch {
        // Ignorar
      }
    }
    activePreviewOscillators = [];
  }

  if (activePreviewGain) {
    try {
      activePreviewGain.disconnect();
    } catch {
      // Ignorar
    }
    activePreviewGain = null;
  }

  if (activePreviewAudio) {
    try {
      activePreviewAudio.onended = null;
      activePreviewAudio.onerror = null;
      activePreviewAudio.pause();
      activePreviewAudio.currentTime = 0;
    } catch {
      // Ignorar
    }
    activePreviewAudio = null;
  }
}

/**
 * Reproduce la alerta configurada una sola vez (audio propio de la central o tono Web Audio),
 * con respaldo automático al timbre clásico si el archivo falla o el navegador lo bloquea.
 */
export async function playNewOrderAlert(
  overrideConfig?: AlertSoundConfig
): Promise<boolean> {
  stopAlertSoundPreview();
  const myPreviewId = previewSessionId;
  const isPreviewAlive = () => myPreviewId === previewSessionId;

  const cfg = overrideConfig ?? activeSoundConfig;
  const vol = Math.min(1, Math.max(0.3, Number(cfg.volume) || 0.9));

  triggerAlertVibration();

  if (cfg.preset === 'custom_audio' && cfg.custom_audio_data_url) {
    const dataUrl = cfg.custom_audio_data_url;
    const ctx = getOrCreateAudioContext();
    if (ctx) {
      const running = await resumeAudioContextWithTimeout(ctx);
      if (!isPreviewAlive()) return false;
      if (running || ctx.state === 'running') {
        const buffer = await getOrDecodeCustomAudioBuffer(ctx, dataUrl);
        if (!isPreviewAlive()) return false;
        if (buffer) {
          try {
            const gain = ctx.createGain();
            gain.gain.setValueAtTime(vol, ctx.currentTime);
            gain.connect(ctx.destination);

            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(gain);
            activePreviewGain = gain;
            activePreviewSource = source;

            source.onended = () => {
              if (activePreviewSource === source) {
                activePreviewSource = null;
              }
              if (activePreviewGain === gain) {
                try {
                  gain.disconnect();
                } catch {
                  // Ignorar
                }
                activePreviewGain = null;
              }
            };

            source.start(0);
            return true;
          } catch {
            stopAlertSoundPreview();
          }
        }
      }
    }

    if (!isPreviewAlive()) return false;

    try {
      const audio = fallbackAudioElement ?? new Audio();
      fallbackAudioElement = audio;
      if (audio.src !== dataUrl) {
        audio.src = dataUrl;
      } else {
        audio.currentTime = 0;
      }
      audio.volume = vol;
      activePreviewAudio = audio;
      audio.onended = () => {
        if (activePreviewAudio === audio) {
          activePreviewAudio = null;
        }
      };
      audio.onerror = () => {
        if (activePreviewAudio === audio) {
          activePreviewAudio = null;
        }
      };
      await audio.play();
      if (!isPreviewAlive()) {
        stopAlertSoundPreview();
        return false;
      }
      return true;
    } catch {
      if (!isPreviewAlive()) return false;
      // Respaldo inmediato al timbre Web Audio si falla el audio personalizado
      const fallbackCtx = getOrCreateAudioContext();
      if (!fallbackCtx) return false;
      const gain = fallbackCtx.createGain();
      gain.gain.setValueAtTime(1, fallbackCtx.currentTime);
      gain.connect(fallbackCtx.destination);
      const oscs: OscillatorNode[] = [];
      activePreviewGain = gain;
      activePreviewOscillators = oscs;
      return playSynthesizedPreset('classic_bell', vol, {
        destination: gain,
        oscCollector: oscs,
        isStillValid: isPreviewAlive,
      });
    }
  }

  const synthPreset: Exclude<AlertSoundPreset, 'custom_audio'> =
    cfg.preset === 'custom_audio' ? 'classic_bell' : cfg.preset;
  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(1, ctx.currentTime);
  gain.connect(ctx.destination);
  const oscs: OscillatorNode[] = [];
  activePreviewGain = gain;
  activePreviewOscillators = oscs;
  return playSynthesizedPreset(synthPreset, vol, {
    destination: gain,
    oscCollector: oscs,
    isStillValid: isPreviewAlive,
  });
}

/**
 * Breve tono de confirmación al activar o desactivar el interruptor de conexión.
 */
export async function playConnectionTone(isOnline: boolean): Promise<void> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  try {
    const running = await resumeAudioContextWithTimeout(ctx);
    if (!running && ctx.state !== 'running') return;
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
    const running = await resumeAudioContextWithTimeout(ctx);
    if (!running && ctx.state !== 'running') return;
    const now = ctx.currentTime + 0.01;
    scheduleBellNote(ctx, 783.99, now, 0.1, 0.22); // Sol5
    scheduleBellNote(ctx, 1046.5, now + 0.09, 0.22, 0.26); // Do6
  } catch {
    // Silencioso en caso de bloqueo del navegador
  }
}
