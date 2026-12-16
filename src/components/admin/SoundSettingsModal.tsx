'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Music,
  Play,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { AlertSoundConfig } from '@/types/database';
import {
  DEFAULT_ALERT_SOUND_CONFIG,
  getAlertSoundConfig,
  saveAlertSoundConfig,
} from '@/lib/dataService';
import {
  ALERT_SOUND_PRESETS,
  playNewOrderAlert,
  setActiveAlertSoundConfig,
  stopAlertSoundPreview,
  unlockAudioContext,
} from '@/components/driver/alertSound';

interface SoundSettingsModalProps {
  open: boolean;
  onClose: () => void;
}

const MAX_AUDIO_FILE_BYTES = 400 * 1024; // 400 KB

export function SoundSettingsModal({ open, onClose }: SoundSettingsModalProps) {
  const [draft, setDraft] = useState<AlertSoundConfig>({
    ...DEFAULT_ALERT_SOUND_CONFIG,
  });
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      stopAlertSoundPreview();
      return;
    }
    let active = true;
    getAlertSoundConfig()
      .then((cfg) => {
        if (!active) return;
        setDraft(cfg);
      })
      .catch(() => {
        // Mantener valor por defecto si hay error transitorio
      });
    return () => {
      active = false;
      stopAlertSoundPreview();
    };
  }, [open]);

  if (!open) return null;

  const handleClose = () => {
    stopAlertSoundPreview();
    setErrorMsg(null);
    setSuccessMsg(null);
    onClose();
  };

  const handlePreview = async (override?: Partial<AlertSoundConfig>) => {
    setErrorMsg(null);
    await unlockAudioContext();
    await playNewOrderAlert({ ...draft, ...override });
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('audio/')) {
      setErrorMsg('Selecciona un archivo de audio válido (.mp3, .wav, .ogg o .m4a).');
      return;
    }

    if (file.size > MAX_AUDIO_FILE_BYTES) {
      setErrorMsg(
        `El archivo pesa ${Math.round(file.size / 1024)} KB. El máximo permitido es 400 KB (usa un timbre o nota de voz corta).`
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : null;
      if (!result || !result.startsWith('data:audio/')) {
        setErrorMsg('No se pudo leer el archivo de audio.');
        return;
      }
      const next: AlertSoundConfig = {
        ...draft,
        preset: 'custom_audio',
        custom_audio_data_url: result,
        custom_audio_name: file.name,
      };
      setDraft(next);
      void handlePreview(next);
    };
    reader.onerror = () => {
      setErrorMsg('Error al leer el archivo seleccionado.');
    };
    reader.readAsDataURL(file);
  };

  const handleClearCustomAudio = () => {
    setDraft((prev) => ({
      ...prev,
      preset: prev.preset === 'custom_audio' ? 'classic_bell' : prev.preset,
      custom_audio_data_url: null,
      custom_audio_name: null,
    }));
  };

  const handleSave = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      const saved = await saveAlertSoundConfig(draft);
      setActiveAlertSoundConfig(saved);
      setDraft(saved);
      setSuccessMsg(
        'Sonido guardado. Todos los repartidores conectados usarán esta alerta automáticamente.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la configuración de sonido.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sound-settings-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden rounded-3xl border-2 border-slate-300 bg-white text-[#0F172A] shadow-xl">
        {/* Cabecera */}
        <div className="flex items-center justify-between gap-3 border-b-2 border-slate-200 bg-slate-50 px-5 py-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#059669] text-white">
              <Volume2 className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="sound-settings-modal-title"
                className="text-base sm:text-lg font-black text-slate-950"
              >
                Sonido de Alerta para Repartidores
              </h2>
              <p className="text-xs font-bold text-slate-600">
                Elige un timbre integrado o sube tu propio audio (.mp3 / .wav)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Cerrar ventana"
            className="rounded-xl p-1.5 text-slate-600 hover:bg-slate-200 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Contenido */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border-2 border-[#DC2626] bg-red-50 p-3 text-xs font-bold text-[#991B1B]"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#DC2626]" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-2xl border-2 border-[#059669] bg-emerald-50 p-3 text-xs font-extrabold text-[#065F46]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[#059669]" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Presets Web Audio */}
          <div className="space-y-2">
            <p className="text-xs font-black uppercase tracking-wider text-slate-600">
              1. Tonos integrados (sin descargas externas)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ALERT_SOUND_PRESETS.map((item) => {
                const selected = draft.preset === item.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border-2 p-3 flex flex-col justify-between gap-2 transition-colors ${
                      selected
                        ? 'border-[#059669] bg-emerald-50/80'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((prev) => ({ ...prev, preset: item.id }));
                        setSuccessMsg(null);
                      }}
                      className="text-left cursor-pointer space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-black text-[#0F172A]">
                          {item.name}
                        </span>
                        {selected && (
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#059669] text-white shrink-0">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-semibold text-slate-600 leading-snug">
                        {item.description}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handlePreview({ preset: item.id })}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-extrabold text-slate-800 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 text-[#059669]" />
                      Escuchar
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Audio propio (.mp3 / .wav) */}
          <div className="space-y-2">
            <p className="text-xs font-black uppercase tracking-wider text-slate-600">
              2. Audio personalizado (hasta 400 KB)
            </p>
            <div
              className={`rounded-2xl border-2 p-3.5 space-y-3 ${
                draft.preset === 'custom_audio'
                  ? 'border-[#059669] bg-emerald-50/70'
                  : 'border-slate-300 bg-slate-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                onChange={handleFileSelected}
                className="hidden"
              />

              {draft.custom_audio_data_url ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((prev) => ({ ...prev, preset: 'custom_audio' }));
                        setSuccessMsg(null);
                      }}
                      className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                    >
                      <Music className="w-4 h-4 text-[#059669] shrink-0" />
                      <span className="text-sm font-black text-[#0F172A] truncate">
                        {draft.custom_audio_name || 'Audio personalizado'}
                      </span>
                    </button>
                    {draft.preset === 'custom_audio' && (
                      <span className="px-2 py-0.5 rounded-full bg-[#059669] text-white text-[10px] font-black uppercase shrink-0">
                        Seleccionado
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handlePreview({ preset: 'custom_audio' })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-extrabold text-slate-900 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 text-[#059669]" />
                      Escuchar mi audio
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-extrabold text-slate-800 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Cambiar archivo
                    </button>

                    <button
                      type="button"
                      onClick={handleClearCustomAudio}
                      className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 px-3 py-1.5 text-xs font-extrabold text-[#991B1B] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Quitar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-slate-700">
                    Sube un timbre corto o voz en formato{' '}
                    <strong>.mp3, .wav u .ogg</strong> (máx. 400 KB). Si un celular bloquea el audio, sonará el timbre clásico de respaldo.
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border-2 border-[#059669] bg-white hover:bg-emerald-50 px-3.5 py-2 text-xs font-extrabold text-[#065F46] cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    Subir audio (.mp3 / .wav)
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Volumen */}
          <div className="rounded-2xl border-2 border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="nexa-alert-volume"
                className="text-xs font-black uppercase tracking-wider text-slate-700"
              >
                Volumen de alerta
              </label>
              <span className="text-sm font-black text-[#059669]">
                {Math.round(draft.volume * 100)}%
              </span>
            </div>
            <input
              id="nexa-alert-volume"
              type="range"
              min={30}
              max={100}
              step={5}
              value={Math.round(draft.volume * 100)}
              onChange={(e) => {
                const nextVol = Number(e.target.value) / 100;
                setDraft((prev) => ({ ...prev, volume: nextVol }));
              }}
              className="w-full accent-[#059669] cursor-pointer"
            />
          </div>
        </div>

        {/* Pie */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t-2 border-slate-200 bg-slate-50 px-5 py-3.5 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-100 px-4 py-2 text-xs sm:text-sm font-extrabold text-slate-800 cursor-pointer"
          >
            Cerrar
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="rounded-xl bg-[#059669] hover:bg-[#047857] px-4 py-2 text-xs sm:text-sm font-black text-white shadow-xs disabled:opacity-60 cursor-pointer transition-colors"
          >
            {saving
              ? 'Guardando...'
              : 'Guardar sonido para todos los repartidores'}
          </button>
        </div>
      </div>
    </div>
  );
}
