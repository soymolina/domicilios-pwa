'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  X,
} from 'lucide-react';
import { changeMyPassword } from '@/lib/dataService';

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
}

export function ChangePasswordModal({
  open,
  onClose,
}: ChangePasswordModalProps) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleClose = () => {
    setNewPassword('');
    setConfirmPassword('');
    setShowNew(false);
    setShowConfirm(false);
    setErrorMsg(null);
    setSuccessMsg(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (newPassword.length < 6) {
      setErrorMsg('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMsg('Las contraseñas no coinciden. Verifica e intenta de nuevo.');
      return;
    }

    setSaving(true);
    try {
      await changeMyPassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setSuccessMsg('¡Contraseña actualizada con éxito!');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible actualizar tu contraseña.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="driver-password-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border-2 border-slate-300 bg-white text-[#0F172A] shadow-xl">
        {/* Cabecera */}
        <div className="flex items-center justify-between gap-3 border-b-2 border-slate-200 bg-slate-50 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#059669] text-white">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="driver-password-modal-title"
                className="text-base font-black text-slate-950"
              >
                Cambiar mi Clave
              </h2>
              <p className="text-xs font-bold text-slate-600">
                Actualiza tu contraseña de acceso
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Cerrar modal"
            className="rounded-xl border border-slate-300 bg-white p-2 text-slate-700 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Formulario */}
        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border-2 border-red-600 bg-red-50 p-3 text-xs font-extrabold text-red-950"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-3 text-xs font-extrabold text-emerald-950"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
              <span>{successMsg}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="driver-new-password"
              className="mb-1.5 block text-xs font-black uppercase tracking-wide text-slate-700"
            >
              Nueva contraseña (mín. 6 caracteres)
            </label>
            <div className="relative">
              <input
                id="driver-new-password"
                type={showNew ? 'text' : 'password'}
                minLength={6}
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••"
                className="w-full rounded-2xl border-2 border-slate-300 bg-white py-3.5 pr-12 pl-4 text-base font-bold text-slate-950 placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNew((prev) => !prev)}
                aria-label={showNew ? 'Ocultar contraseña' : 'Ver contraseña'}
                className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
              >
                {showNew ? (
                  <EyeOff className="h-5 w-5" />
                ) : (
                  <Eye className="h-5 w-5" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="driver-confirm-password"
              className="mb-1.5 block text-xs font-black uppercase tracking-wide text-slate-700"
            >
              Confirmar contraseña
            </label>
            <div className="relative">
              <input
                id="driver-confirm-password"
                type={showConfirm ? 'text' : 'password'}
                minLength={6}
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••"
                className="w-full rounded-2xl border-2 border-slate-300 bg-white py-3.5 pr-12 pl-4 text-base font-bold text-slate-950 placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={
                  showConfirm ? 'Ocultar confirmación' : 'Ver confirmación'
                }
                className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
              >
                {showConfirm ? (
                  <EyeOff className="h-5 w-5" />
                ) : (
                  <Eye className="h-5 w-5" />
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleClose}
              className="min-h-[50px] flex-1 rounded-2xl border-2 border-slate-300 bg-slate-50 px-4 py-3 text-sm font-extrabold text-slate-800 hover:bg-slate-100"
            >
              Cerrar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[50px] flex-1 rounded-2xl bg-[#059669] px-4 py-3 text-sm font-black text-white shadow-sm transition hover:bg-[#047857] disabled:opacity-60"
            >
              {saving ? 'Guardando...' : 'Guardar Clave'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
