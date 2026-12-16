'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Pencil,
  Phone,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type { Profile } from '@/types/database';
import {
  createAdminUser,
  deleteUserAccount,
  getAdmins,
  getDriverEmailsForAdmin,
  updateProfileName,
} from '@/lib/dataService';

interface AdminsManagerModalProps {
  open: boolean;
  currentAdminId?: string | null;
  onClose: () => void;
}

export function AdminsManagerModal({
  open,
  currentAdminId = null,
  onClose,
}: AdminsManagerModalProps) {
  const [admins, setAdmins] = useState<Profile[]>([]);
  const [emailsById, setEmailsById] = useState<Record<string, string>>({});
  const [loadingList, setLoadingList] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [savingNameId, setSavingNameId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;

    Promise.all([getAdmins(), getDriverEmailsForAdmin()])
      .then(([list, emails]) => {
        if (!active) return;
        setAdmins(list);
        if (Object.keys(emails).length > 0) {
          setEmailsById(emails);
        }
        setLoadingList(false);
      })
      .catch(() => {
        if (!active) return;
        setLoadingList(false);
      });

    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const handleStartEditName = (adm: Profile) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setConfirmDeleteId(null);
    setEditingId(adm.id);
    setEditingName(adm.full_name || '');
  };

  const handleSaveName = async (adm: Profile) => {
    const trimmed = editingName.trim();
    if (!trimmed) {
      setErrorMsg('El nombre del administrador no puede estar vacío.');
      return;
    }
    setErrorMsg(null);
    setSavingNameId(adm.id);
    try {
      const updatedProfile = await updateProfileName(adm.id, trimmed);
      setEditingId(null);
      setSuccessMsg(`Nombre actualizado a ${updatedProfile.full_name}.`);
      const updatedList = await getAdmins();
      setAdmins(updatedList);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible actualizar el nombre.'
      );
    } finally {
      setSavingNameId(null);
    }
  };

  const handleConfirmDeleteAdmin = async (adm: Profile) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setDeletingId(adm.id);
    try {
      await deleteUserAccount(adm.id, 'admin');
      setConfirmDeleteId(null);
      setSuccessMsg(`Administrador ${adm.full_name} eliminado definitivamente.`);
      const [updatedList, emails] = await Promise.all([
        getAdmins(),
        getDriverEmailsForAdmin(),
      ]);
      setAdmins(updatedList);
      if (Object.keys(emails).length > 0) {
        setEmailsById(emails);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible eliminar el administrador.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!fullName.trim()) {
      setErrorMsg('Ingresa el nombre completo del administrador.');
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setErrorMsg('Ingresa un correo electrónico válido.');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    setCreating(true);
    try {
      const created = await createAdminUser({
        full_name: fullName.trim(),
        email: email.trim().toLowerCase(),
        password,
        phone: phone.trim() || null,
      });

      setFullName('');
      setEmail('');
      setPassword('');
      setPhone('');
      setSuccessMsg(`Administrador ${created.full_name} creado con éxito.`);

      setLoadingList(true);
      const updated = await getAdmins();
      setAdmins(updated);
      setLoadingList(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible crear el administrador.'
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admins-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border-2 border-slate-300 rounded-2xl shadow-xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden text-[#0F172A]">
        {/* Encabezado */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b-2 border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0F172A] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2
                id="admins-modal-title"
                className="text-base font-extrabold text-[#0F172A]"
              >
                Administradores de Central
              </h2>
              <p className="text-xs font-semibold text-slate-600">
                Gestiona quién puede despachar pedidos y ver finanzas
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de administradores"
            className="p-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Cuerpo */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border-2 border-[#DC2626] p-3 text-xs font-bold text-[#991B1B] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="rounded-xl bg-emerald-50 border-2 border-[#059669] p-3 text-xs font-extrabold text-[#065F46] flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="rounded-2xl bg-slate-50 border-2 border-[#059669] p-4 space-y-3"
          >
            <h3 className="text-sm font-extrabold text-[#0F172A]">
              Agregar Nuevo Administrador
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="new-admin-name"
                  className="block text-xs font-extrabold text-slate-700 mb-1"
                >
                  Nombre completo *
                </label>
                <input
                  id="new-admin-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ej: Carolina Pérez"
                  className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] focus:border-[#059669] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="new-admin-phone"
                  className="block text-xs font-extrabold text-slate-700 mb-1"
                >
                  Teléfono WhatsApp (opcional)
                </label>
                <input
                  id="new-admin-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="3104567890"
                  className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] focus:border-[#059669] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="new-admin-email"
                  className="block text-xs font-extrabold text-slate-700 mb-1"
                >
                  Correo de acceso *
                </label>
                <input
                  id="new-admin-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@correo.com"
                  className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] focus:border-[#059669] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="new-admin-password"
                  className="block text-xs font-extrabold text-slate-700 mb-1"
                >
                  Contraseña (mín. 6) *
                </label>
                <input
                  id="new-admin-password"
                  type="password"
                  minLength={6}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••"
                  className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] focus:border-[#059669] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60 transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {creating ? 'Creando...' : 'Crear Administrador'}
              </button>
            </div>
          </form>

          {/* Lista compacta de administradores actuales */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                Administradores Activos ({admins.length})
              </h3>
              {loadingList && (
                <span className="text-xs font-semibold text-slate-500">
                  Actualizando...
                </span>
              )}
            </div>

            {admins.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs font-semibold text-slate-500">
                Cargando administradores...
              </div>
            ) : (
              <div className="space-y-2">
                {admins.map((adm) => {
                  const isEditingThis = editingId === adm.id;
                  const isSelf = Boolean(currentAdminId && adm.id === currentAdminId);
                  const isConfirmingDelete = confirmDeleteId === adm.id;
                  const isDeletingThis = deletingId === adm.id;
                  const displayEmail = emailsById[adm.id] || adm.email || null;

                  return (
                    <div
                      key={adm.id}
                      className={`rounded-xl border-2 px-3.5 py-2.5 space-y-2 transition-colors ${
                        isConfirmingDelete
                          ? 'border-red-300 bg-red-50/50'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div
                          className={
                            isEditingThis
                              ? 'min-w-0 w-full basis-full'
                              : 'min-w-[160px] flex-1'
                          }
                        >
                          {isEditingThis ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={editingName}
                                onChange={(e) => setEditingName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleSaveName(adm);
                                  } else if (e.key === 'Escape') {
                                    setEditingId(null);
                                  }
                                }}
                                aria-label={`Editar nombre de ${adm.full_name}`}
                                className="min-w-0 flex-1 px-2.5 py-1.5 rounded-lg border-2 border-[#059669] bg-white text-sm font-bold text-[#0F172A] focus:outline-none"
                                autoFocus
                              />
                              <button
                                type="button"
                                disabled={savingNameId === adm.id}
                                onClick={() => void handleSaveName(adm)}
                                className="p-1.5 rounded-lg bg-[#059669] text-white cursor-pointer disabled:opacity-60 shrink-0"
                                title="Guardar nombre"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="p-1.5 rounded-lg bg-slate-100 text-slate-700 cursor-pointer shrink-0"
                                title="Cancelar"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <p className="text-sm font-extrabold text-[#0F172A] truncate">
                                {adm.full_name}
                              </p>
                              <button
                                type="button"
                                onClick={() => handleStartEditName(adm)}
                                className="p-1 rounded-md text-slate-500 hover:text-[#059669] hover:bg-emerald-50 cursor-pointer shrink-0"
                                title="Editar nombre"
                                aria-label={`Editar nombre de ${adm.full_name}`}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                          <p className="text-xs font-semibold text-slate-600 flex items-center gap-1 truncate mt-0.5">
                            <Phone className="w-3 h-3 text-slate-500 shrink-0" />
                            <span>{adm.phone || 'Sin teléfono'}</span>
                            {displayEmail && (
                              <span className="text-slate-500 truncate">
                                • {displayEmail}
                              </span>
                            )}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-[#065F46] border border-emerald-300">
                            {isSelf ? 'Tú · Admin' : 'Admin'}
                          </span>

                          {!isSelf && (
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => {
                                setErrorMsg(null);
                                setSuccessMsg(null);
                                setEditingId(null);
                                setConfirmDeleteId((prev) =>
                                  prev === adm.id ? null : adm.id
                                );
                              }}
                              className="p-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-[#991B1B] cursor-pointer disabled:opacity-50 transition-colors"
                              title="Eliminar administrador"
                              aria-label={`Eliminar administrador ${adm.full_name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isConfirmingDelete && (
                        <div className="rounded-lg border border-red-300 bg-white px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#991B1B]">
                            ¿Eliminar definitivamente a{' '}
                            <strong>{adm.full_name}</strong>?
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => void handleConfirmDeleteAdmin(adm)}
                              className="px-2.5 py-1 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                            >
                              {isDeletingThis ? 'Eliminando...' : 'Sí, eliminar'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
