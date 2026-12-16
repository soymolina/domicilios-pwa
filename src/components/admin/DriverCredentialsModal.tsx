'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  MessageCircle,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { Profile } from '@/types/database';
import { updateDriverCredentials } from '@/lib/dataService';
import { buildWhatsAppUrl } from '@/lib/format';

interface DriverCredentialsModalProps {
  open: boolean;
  driver: Profile | null;
  currentEmail: string | null;
  onClose: () => void;
  onSaved: (updated: { driverId: string; email: string | null }) => void;
}

export function DriverCredentialsModal({
  open,
  driver,
  currentEmail,
  onClose,
  onSaved,
}: DriverCredentialsModalProps) {
  if (!open || !driver) return null;

  return (
    <DriverCredentialsModalBody
      key={driver.id}
      driver={driver}
      currentEmail={currentEmail}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

interface DriverCredentialsModalBodyProps {
  driver: Profile;
  currentEmail: string | null;
  onClose: () => void;
  onSaved: (updated: { driverId: string; email: string | null }) => void;
}

function generateEasyPassword(): string {
  const digits = Math.floor(1000 + Math.random() * 9000);
  return `Nexa${digits}`;
}

function DriverCredentialsModalBody({
  driver,
  currentEmail,
  onClose,
  onSaved,
}: DriverCredentialsModalBodyProps) {
  const initialEmail = currentEmail || driver.email || '';
  const [emailInput, setEmailInput] = useState<string>(initialEmail);
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'email' | 'all' | null>(null);
  const [savedSummary, setSavedSummary] = useState<{
    email: string | null;
    password: string | null;
  } | null>(null);

  const handleCopy = async (text: string, field: 'email' | 'all') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((curr) => (curr === field ? null : curr));
      }, 2500);
    } catch {
      // Ignorar si clipboard no está disponible
    }
  };

  const handleGeneratePassword = () => {
    setPasswordInput(generateEasyPassword());
    setShowPassword(true);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanEmail = emailInput.trim().toLowerCase();
    const hasEmailInput = cleanEmail.length > 0;
    const emailChanged =
      hasEmailInput && cleanEmail !== initialEmail.trim().toLowerCase();
    const hasNewPassword = passwordInput.length > 0;

    if (!emailChanged && !hasNewPassword) {
      setErrorMsg(
        'Modifica el correo o escribe una nueva contraseña para guardar cambios.'
      );
      return;
    }

    if (hasEmailInput && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Ingresa un correo electrónico válido.');
      return;
    }

    if (hasNewPassword && passwordInput.length < 6) {
      setErrorMsg('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }

    setSaving(true);
    try {
      const result = await updateDriverCredentials({
        driverId: driver.id,
        email: emailChanged ? cleanEmail : undefined,
        password: hasNewPassword ? passwordInput : undefined,
      });

      const finalEmail = result.email || cleanEmail || initialEmail || null;
      setSavedSummary({
        email: finalEmail,
        password: hasNewPassword ? passwordInput : null,
      });
      setPasswordInput('');
      onSaved({ driverId: driver.id, email: finalEmail });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible actualizar los datos de acceso.'
      );
    } finally {
      setSaving(false);
    }
  };

  const shareText = savedSummary
    ? [
        `Hola ${driver.full_name}, estos son tus datos de acceso a Mensajería Nexa:`,
        savedSummary.email ? `Correo: ${savedSummary.email}` : null,
        savedSummary.password
          ? `Nueva contraseña: ${savedSummary.password}`
          : null,
        'App web / descarga: https://domicilios-pwa.vercel.app/login',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="driver-credentials-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden rounded-3xl border-2 border-slate-300 bg-white text-[#0F172A] shadow-xl">
        {/* Cabecera */}
        <div className="flex items-center justify-between gap-3 border-b-2 border-slate-200 bg-slate-50 px-5 py-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F172A] text-emerald-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="driver-credentials-modal-title"
                className="truncate text-base font-black text-slate-950"
              >
                Acceso de {driver.full_name}
              </h2>
              <p className="text-xs font-bold text-slate-600">
                Ver correo o asignar nueva contraseña
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="rounded-xl border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Cuerpo */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex-1 overflow-y-auto p-5 space-y-4"
        >
          <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-950">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <p className="leading-snug">
              Por seguridad, las contraseñas anteriores quedan cifradas y no se
              pueden consultar. Si el repartidor olvidó su clave, asígnale una
              nueva aquí al instante.
            </p>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border-2 border-[#DC2626] bg-red-50 p-3 text-xs font-bold text-[#991B1B]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
              <span>{errorMsg}</span>
            </div>
          )}

          {savedSummary && (
            <div
              role="status"
              className="rounded-2xl border-2 border-[#059669] bg-emerald-50 p-3.5 space-y-2.5 text-xs text-[#065F46]"
            >
              <div className="flex items-center gap-2 font-black">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#059669]" />
                <span>¡Credenciales actualizadas!</span>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-white p-2.5 space-y-1 text-slate-900">
                {savedSummary.email && (
                  <p className="font-bold">
                    Correo:{' '}
                    <span className="font-mono font-black">
                      {savedSummary.email}
                    </span>
                  </p>
                )}
                {savedSummary.password && (
                  <p className="font-bold">
                    Nueva clave:{' '}
                    <span className="font-mono font-black">
                      {savedSummary.password}
                    </span>
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy(shareText, 'all')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#059669] hover:bg-[#047857] px-3 py-1.5 text-xs font-extrabold text-white cursor-pointer"
                >
                  {copiedField === 'all' ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {copiedField === 'all' ? 'Copiado' : 'Copiar acceso'}
                  </span>
                </button>

                {driver.phone && (
                  <a
                    href={buildWhatsAppUrl(driver.phone, shareText)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-600 bg-white hover:bg-emerald-100 px-3 py-1.5 text-xs font-extrabold text-[#065F46]"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>Enviar por WhatsApp</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Campo Correo */}
          <div className="space-y-1.5">
            <label
              htmlFor="cred-driver-email"
              className="block text-xs font-black uppercase tracking-wide text-slate-700"
            >
              Correo de acceso
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  id="cred-driver-email"
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="correo@repartidor.com"
                  className="w-full rounded-xl border-2 border-slate-300 bg-white py-2.5 pr-3 pl-9 text-sm font-bold text-slate-950 placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={!emailInput.trim()}
                onClick={() => void handleCopy(emailInput.trim(), 'email')}
                className="inline-flex h-[42px] shrink-0 items-center gap-1 rounded-xl border-2 border-slate-300 bg-slate-50 hover:bg-slate-100 px-3 text-xs font-extrabold text-slate-800 disabled:opacity-50 cursor-pointer"
                title="Copiar correo"
              >
                {copiedField === 'email' ? (
                  <Check className="h-3.5 w-3.5 text-[#059669]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedField === 'email' ? 'Listo' : 'Copiar'}</span>
              </button>
            </div>
          </div>

          {/* Campo Nueva Contraseña */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="cred-driver-password"
                className="block text-xs font-black uppercase tracking-wide text-slate-700"
              >
                Nueva contraseña (opcional, mín. 6)
              </label>
              <button
                type="button"
                onClick={handleGeneratePassword}
                className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#059669] hover:text-[#047857] cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Generar clave</span>
              </button>
            </div>
            <div className="relative">
              <input
                id="cred-driver-password"
                type={showPassword ? 'text' : 'password'}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Escribe una nueva clave o usa Generar clave"
                autoComplete="new-password"
                className="w-full rounded-xl border-2 border-slate-300 bg-white py-2.5 pr-11 pl-3.5 text-sm font-bold text-slate-950 placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Ocultar clave' : 'Ver clave'}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-100 px-4 py-2.5 text-xs font-extrabold text-slate-800 cursor-pointer"
            >
              Cerrar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#059669] hover:bg-[#047857] px-4 py-2.5 text-xs font-black text-white shadow-xs disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Guardando...' : 'Guardar correo / contraseña'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
