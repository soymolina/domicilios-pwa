'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Ban,
  Bike,
  Check,
  CheckCircle2,
  Download,
  MapPin,
  MessageCircle,
  Moon,
  Pencil,
  Percent,
  Phone,
  ShieldCheck,
  Smartphone,
  UserPlus,
  X,
} from 'lucide-react';
import type { Order, Profile } from '@/types/database';
import {
  createDriver,
  isDemoMode,
  setDriverAccountActive,
  suspendAllDrivers,
  updateDriverCommission,
  updateProfileName,
} from '@/lib/dataService';
import { buildWhatsAppUrl, formatColombiaTime } from '@/lib/format';

interface DriversRealtimePanelProps {
  drivers: Profile[];
  orders: Order[];
  onChanged?: () => void;
}

type DriverAvailability = 'available' | 'busy' | 'offline' | 'suspended';

export function DriversRealtimePanel({
  drivers,
  orders,
  onChanged,
}: DriversRealtimePanelProps) {
  const [demoMode] = useState<boolean>(() => isDemoMode());
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [commissionPctRaw, setCommissionPctRaw] = useState('20');
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const [editingCommissionId, setEditingCommissionId] = useState<string | null>(
    null
  );
  const [editingPctValue, setEditingPctValue] = useState<string>('20');
  const [savingCommissionId, setSavingCommissionId] = useState<string | null>(
    null
  );

  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [editingNameValue, setEditingNameValue] = useState<string>('');
  const [savingNameId, setSavingNameId] = useState<string | null>(null);

  const [togglingActiveId, setTogglingActiveId] = useState<string | null>(null);
  const [confirmEndDay, setConfirmEndDay] = useState<boolean>(false);
  const [endingDay, setEndingDay] = useState<boolean>(false);

  // Mapa driver_id -> pedido activo (accepted / picked_up)
  const activeOrdersByDriver = new Map<string, Order>();
  orders.forEach((ord) => {
    if (
      (ord.status === 'accepted' || ord.status === 'picked_up') &&
      ord.driver_id
    ) {
      activeOrdersByDriver.set(ord.driver_id, ord);
    }
  });

  const classifyDriver = (driver: Profile): DriverAvailability => {
    if (activeOrdersByDriver.has(driver.id)) return 'busy';
    if (!driver.is_active) return 'suspended';
    if (driver.is_online) return 'available';
    return 'offline';
  };

  const sortedDrivers = [...drivers].sort((a, b) => {
    const rank: Record<DriverAvailability, number> = {
      available: 0,
      busy: 1,
      offline: 2,
      suspended: 3,
    };
    return rank[classifyDriver(a)] - rank[classifyDriver(b)];
  });

  const availableCount = drivers.filter(
    (d) => classifyDriver(d) === 'available'
  ).length;
  const busyCount = drivers.filter((d) => classifyDriver(d) === 'busy').length;
  const offlineCount = drivers.filter(
    (d) => classifyDriver(d) === 'offline'
  ).length;
  const suspendedCount = drivers.filter((d) => !d.is_active).length;
  const hasAnyActiveDriver = drivers.some((d) => d.is_active);

  const showToast = (msg: string) => {
    setFeedbackMsg(msg);
    window.setTimeout(() => {
      setFeedbackMsg((curr) => (curr === msg ? null : curr));
    }, 3500);
  };

  const handleRegisterDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!fullName.trim()) {
      setErrorMsg('Ingresa el nombre completo del repartidor.');
      return;
    }

    if (!demoMode) {
      if (!email.trim() || !email.includes('@')) {
        setErrorMsg('Ingresa un correo electrónico válido para que el repartidor inicie sesión.');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('La contraseña debe tener al menos 6 caracteres.');
        return;
      }
    }

    const pct = Number(commissionPctRaw);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      setErrorMsg('El porcentaje de comisión debe estar entre 0% y 100%.');
      return;
    }

    setCreating(true);
    try {
      const created = await createDriver({
        full_name: fullName.trim(),
        email: email.trim() || null,
        password: password || undefined,
        phone: phone.trim() || null,
        vehicle_plate: vehiclePlate.trim().toUpperCase() || null,
        commission_rate: pct / 100,
      });
      setFullName('');
      setEmail('');
      setPassword('');
      setPhone('');
      setVehiclePlate('');
      setCommissionPctRaw('20');
      setShowRegisterForm(false);
      showToast(`Repartidor ${created.full_name} registrado con éxito.`);
      onChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible registrar el repartidor.'
      );
    } finally {
      setCreating(false);
    }
  };

  const handleStartEditCommission = (driver: Profile) => {
    setEditingCommissionId(driver.id);
    setEditingPctValue(String(Math.round(driver.commission_rate * 100)));
  };

  const handleSaveCommission = async (driver: Profile) => {
    const pct = Number(editingPctValue);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      setErrorMsg('Ingresa una comisión válida entre 0% y 100%.');
      return;
    }
    setErrorMsg(null);
    setSavingCommissionId(driver.id);
    try {
      await updateDriverCommission(driver.id, pct / 100);
      setEditingCommissionId(null);
      showToast(
        `Comisión de ${driver.full_name} actualizada a ${Math.round(pct)}%.`
      );
      onChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible actualizar la comisión.'
      );
    } finally {
      setSavingCommissionId(null);
    }
  };

  const handleStartEditName = (driver: Profile) => {
    setErrorMsg(null);
    setEditingNameId(driver.id);
    setEditingNameValue(driver.full_name || '');
  };

  const handleSaveName = async (driver: Profile) => {
    const trimmed = editingNameValue.trim();
    if (!trimmed) {
      setErrorMsg('El nombre del repartidor no puede estar vacío.');
      return;
    }
    setErrorMsg(null);
    setSavingNameId(driver.id);
    try {
      const updated = await updateProfileName(driver.id, trimmed);
      setEditingNameId(null);
      showToast(`Nombre actualizado a ${updated.full_name}.`);
      onChanged?.();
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

  const handleToggleAccountActive = async (driver: Profile) => {
    const nextActive = !driver.is_active;
    setErrorMsg(null);
    setTogglingActiveId(driver.id);
    try {
      await setDriverAccountActive(driver.id, nextActive);
      showToast(
        nextActive
          ? `Cuenta de ${driver.full_name} habilitada.`
          : `Cuenta de ${driver.full_name} suspendida. Ya no recibirá pedidos.`
      );
      onChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible cambiar el estado de la cuenta.'
      );
    } finally {
      setTogglingActiveId(null);
    }
  };

  const handleConfirmEndDay = async () => {
    setErrorMsg(null);
    setEndingDay(true);
    try {
      const count = await suspendAllDrivers();
      setConfirmEndDay(false);
      showToast(
        `Fin de jornada: ${count} repartidor(es) pausados hasta que los habilites.`
      );
      onChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible pausar a los repartidores.'
      );
    } finally {
      setEndingDay(false);
    }
  };

  return (
    <section className="bg-white border-2 border-slate-300 rounded-2xl p-4 shadow-xs flex flex-col h-full gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-100 pb-2.5 shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#0F172A] text-white flex items-center justify-center shrink-0">
            <Bike className="w-4 h-4 text-emerald-400" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A]">
              Repartidores en Vivo
            </h2>
            <p className="text-[11px] font-semibold text-slate-600">
              GPS, % comisión y acceso
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowRegisterForm((prev) => !prev);
            setErrorMsg(null);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-xs font-extrabold cursor-pointer transition-colors"
        >
          {showRegisterForm ? (
            <>
              <X className="w-3.5 h-3.5" />
              Cerrar registro
            </>
          ) : (
            <>
              <UserPlus className="w-3.5 h-3.5" />
              Nuevo Repartidor
            </>
          )}
        </button>
      </div>

      {/* Resumen de estados (4 cajitas compactas) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-1.5 text-center shrink-0">
        <div className="rounded-xl bg-emerald-50 border-2 border-emerald-300 p-1.5">
          <div className="text-base font-black text-[#059669]">
            {availableCount}
          </div>
          <div className="text-[10px] font-extrabold text-[#065F46]">
            Disponibles
          </div>
        </div>
        <div className="rounded-xl bg-amber-50 border-2 border-amber-300 p-1.5">
          <div className="text-base font-black text-[#B45309]">{busyCount}</div>
          <div className="text-[10px] font-extrabold text-[#78350F]">
            En servicio
          </div>
        </div>
        <div className="rounded-xl bg-slate-100 border-2 border-slate-300 p-1.5">
          <div className="text-base font-black text-slate-700">
            {offlineCount}
          </div>
          <div className="text-[10px] font-extrabold text-slate-600">
            Offline
          </div>
        </div>
        <div className="rounded-xl bg-red-50 border-2 border-red-300 p-1.5">
          <div className="text-base font-black text-[#DC2626]">
            {suspendedCount}
          </div>
          <div className="text-[10px] font-extrabold text-[#991B1B]">
            Suspendidos
          </div>
        </div>
      </div>

      {/* Fin de jornada (Pausar toda la flota) */}
      {hasAnyActiveDriver && (
        <div className="shrink-0">
          {confirmEndDay ? (
            <div className="rounded-xl bg-red-50 border-2 border-[#DC2626] p-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#991B1B]">
                ¿Pausar toda la flota hasta mañana?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={endingDay}
                  onClick={() => void handleConfirmEndDay()}
                  className="px-2.5 py-1 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {endingDay ? 'Pausando...' : 'Sí, pausar todos'}
                </button>
                <button
                  type="button"
                  disabled={endingDay}
                  onClick={() => setConfirmEndDay(false)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmEndDay(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-red-50 hover:border-red-300 text-slate-700 hover:text-[#991B1B] text-xs font-extrabold cursor-pointer transition-colors"
            >
              <Moon className="w-3.5 h-3.5" />
              Fin de jornada (Pausar todos)
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border-2 border-[#DC2626] p-3 text-xs font-bold text-[#991B1B] flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {feedbackMsg && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border-2 border-[#059669] p-3 text-xs font-extrabold text-[#065F46] flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {/* Formulario integrado para Registrar Nuevo Repartidor */}
      {showRegisterForm && (
        <form
          onSubmit={handleRegisterDriver}
          className="rounded-2xl bg-slate-50 border-2 border-[#059669] p-4 space-y-3"
        >
          <h3 className="text-sm font-extrabold text-[#0F172A]">
            Registrar Nuevo Repartidor
          </h3>

          <div>
            <label
              htmlFor="new-driver-name"
              className="block text-xs font-extrabold text-slate-700 mb-1"
            >
              Nombre completo *
            </label>
            <input
              id="new-driver-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ej: Mateo Vargas"
              className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] focus:border-[#059669] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="new-driver-email"
                className="block text-xs font-extrabold text-slate-700 mb-1"
              >
                Correo de acceso {!demoMode && '*'}
              </label>
              <input
                id="new-driver-email"
                type="email"
                required={!demoMode}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="repartidor@correo.com"
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] focus:border-[#059669] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="new-driver-password"
                className="block text-xs font-extrabold text-slate-700 mb-1"
              >
                Contraseña (mín. 6) {!demoMode && '*'}
              </label>
              <input
                id="new-driver-password"
                type="password"
                minLength={demoMode ? undefined : 6}
                required={!demoMode}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••"
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] focus:border-[#059669] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label
                htmlFor="new-driver-phone"
                className="block text-xs font-extrabold text-slate-700 mb-1"
              >
                Teléfono WhatsApp
              </label>
              <input
                id="new-driver-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="3123456789"
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] focus:border-[#059669] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="new-driver-plate"
                className="block text-xs font-extrabold text-slate-700 mb-1"
              >
                Placa Moto/Vehículo
              </label>
              <input
                id="new-driver-plate"
                type="text"
                value={vehiclePlate}
                onChange={(e) => setVehiclePlate(e.target.value.toUpperCase())}
                placeholder="KLM-45G"
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-mono font-extrabold text-[#0F172A] uppercase focus:border-[#059669] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="new-driver-commission"
                className="block text-xs font-extrabold text-slate-700 mb-1"
              >
                Comisión Central (%)
              </label>
              <input
                id="new-driver-commission"
                type="number"
                min={0}
                max={100}
                step={1}
                required
                value={commissionPctRaw}
                onChange={(e) => setCommissionPctRaw(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-extrabold text-[#0F172A] focus:border-[#059669] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowRegisterForm(false)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {creating ? 'Guardando...' : 'Guardar Repartidor'}
            </button>
          </div>
        </form>
      )}

      {/* Lista de Repartidores */}
      {sortedDrivers.length === 0 && !showRegisterForm ? (
        <div className="flex-1 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-1.5">
          <p className="text-sm font-extrabold text-slate-800">
            Sin repartidores registrados
          </p>
          <p className="text-xs font-semibold text-slate-600">
            Pulsa Nuevo Repartidor para crear el primero.
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
          {sortedDrivers.map((driver) => {
          const state = classifyDriver(driver);
          const currentOrder = activeOrdersByDriver.get(driver.id);
          const pct = Math.round(driver.commission_rate * 100);
          const isEditing = editingCommissionId === driver.id;
          const isEditingName = editingNameId === driver.id;
          const isSuspended = !driver.is_active;

          return (
            <div
              key={driver.id}
              className={`rounded-2xl border-2 p-3.5 space-y-2.5 transition-colors ${
                isSuspended
                  ? 'bg-red-50/50 border-red-300'
                  : state === 'available'
                  ? 'bg-emerald-50/40 border-emerald-300'
                  : state === 'busy'
                  ? 'bg-amber-50/40 border-amber-300'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0 flex-1">
                  {isEditingName ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={editingNameValue}
                        onChange={(e) => setEditingNameValue(e.target.value)}
                        aria-label={`Editar nombre de ${driver.full_name}`}
                        className="w-full max-w-[200px] px-2.5 py-1 rounded-lg border-2 border-[#059669] bg-white text-sm font-bold text-[#0F172A] focus:outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        disabled={savingNameId === driver.id}
                        onClick={() => void handleSaveName(driver)}
                        className="p-1.5 rounded-lg bg-[#059669] text-white cursor-pointer disabled:opacity-60 shrink-0"
                        title="Guardar nombre"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingNameId(null)}
                        className="p-1.5 rounded-lg bg-slate-100 text-slate-700 cursor-pointer shrink-0"
                        title="Cancelar"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-extrabold text-sm text-[#0F172A]">
                        {driver.full_name}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleStartEditName(driver)}
                        className="p-1 rounded-md text-slate-500 hover:text-[#059669] hover:bg-emerald-50 cursor-pointer shrink-0"
                        title="Editar nombre"
                        aria-label={`Editar nombre de ${driver.full_name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {driver.vehicle_plate && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 border border-amber-400 text-[#0F172A] font-mono font-black text-xs">
                          {driver.vehicle_plate}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {state === 'available' && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-100 text-[#065F46] border border-emerald-400">
                        <span className="w-2 h-2 rounded-full bg-[#059669]" />
                        Conectado (Disponible)
                      </span>
                    )}
                    {state === 'busy' && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-amber-100 text-[#78350F] border border-amber-400">
                        <span className="w-2 h-2 rounded-full bg-[#D97706]" />
                        En servicio ({currentOrder?.order_code})
                      </span>
                    )}
                    {state === 'offline' && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-200 text-slate-700 border border-slate-300">
                        <span className="w-2 h-2 rounded-full bg-slate-500" />
                        Desconectado
                      </span>
                    )}
                    {isSuspended && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-red-100 text-[#991B1B] border border-red-400">
                        <Ban className="w-3 h-3 text-[#DC2626]" />
                        Cuenta Suspendida
                      </span>
                    )}
                  </div>
                </div>

                {/* Controles inline de comisión y acceso */}
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {isEditing ? (
                    <div className="inline-flex items-center gap-1 bg-white border-2 border-[#059669] rounded-xl px-2 py-1">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        aria-label={`Porcentaje de comisión para ${driver.full_name}`}
                        value={editingPctValue}
                        onChange={(e) => setEditingPctValue(e.target.value)}
                        className="w-12 text-xs font-extrabold text-[#0F172A] text-right focus:outline-none"
                      />
                      <span className="text-xs font-extrabold text-slate-600">
                        %
                      </span>
                      <button
                        type="button"
                        disabled={savingCommissionId === driver.id}
                        onClick={() => handleSaveCommission(driver)}
                        className="p-1 rounded-lg bg-[#059669] text-white cursor-pointer"
                        title="Guardar comisión"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingCommissionId(null)}
                        className="p-1 rounded-lg bg-slate-100 text-slate-700 cursor-pointer"
                        title="Cancelar edición"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleStartEditCommission(driver)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-xs font-extrabold text-slate-800 cursor-pointer transition-colors"
                      title="Editar porcentaje de comisión para la central"
                    >
                      <Percent className="w-3 h-3 text-[#059669]" />
                      Comisión: {pct}%
                    </button>
                  )}

                  {isSuspended ? (
                    <button
                      type="button"
                      disabled={togglingActiveId === driver.id}
                      onClick={() => void handleToggleAccountActive(driver)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60 transition-colors"
                      title="Habilitar cuenta para recibir pedidos"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {togglingActiveId === driver.id
                        ? 'Habilitando...'
                        : 'Habilitar'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={togglingActiveId === driver.id}
                      onClick={() => void handleToggleAccountActive(driver)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-red-50 hover:bg-red-100 border border-red-300 text-[#991B1B] text-xs font-extrabold cursor-pointer disabled:opacity-60 transition-colors"
                      title="Suspender cuenta por falta de pago o cierre de turno"
                    >
                      <Ban className="w-3.5 h-3.5 text-[#DC2626]" />
                      {togglingActiveId === driver.id
                        ? 'Pausando...'
                        : 'Suspender'}
                    </button>
                  )}
                </div>
              </div>

              {/* Teléfono y última actualización GPS */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 pt-0.5">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <Phone className="w-3.5 h-3.5 text-slate-500" />
                    {driver.phone || 'Sin teléfono'}
                  </span>
                  {driver.phone && (
                    <a
                      href={buildWhatsAppUrl(driver.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#065F46] border border-emerald-300 font-extrabold"
                    >
                      <MessageCircle className="w-3 h-3" />
                      WA
                    </a>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                    <MapPin className="w-3.5 h-3.5 text-slate-500" />
                    {driver.last_lat !== null && driver.last_lng !== null ? (
                      <>
                        GPS {formatColombiaTime(driver.last_location_at)} (
                        {driver.last_lat.toFixed(3)}, {driver.last_lng.toFixed(3)})
                      </>
                    ) : (
                      'Sin reporte GPS'
                    )}
                  </span>
                  {driver.is_online &&
                    driver.last_lat !== null &&
                    driver.last_lng !== null && (
                      <Link
                        href={`/admin/map?driver=${encodeURIComponent(driver.id)}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-extrabold transition-colors"
                      >
                        Ver en mapa
                      </Link>
                    )}
                </div>
              </div>
            </div>
          );
        })}
        </div>
      )}

      {/* Enlace directo para compartir la APK Android con los repartidores */}
      <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
          <Smartphone className="w-3.5 h-3.5 text-[#059669]" />
          App Nativa Android
        </span>
        <a
          href="/downloads/MensajeriaNexa-Repartidor.apk"
          download="MensajeriaNexa-Repartidor.apk"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-400 text-xs font-extrabold text-[#0F172A] transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-[#059669]" />
          Descargar APK
        </a>
      </div>
    </section>
  );
}
