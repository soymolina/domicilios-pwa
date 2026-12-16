'use client';

import React, { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Map as MapIcon,
  Navigation,
  PlusCircle,
  Radio,
  Send,
  Smartphone,
  User,
} from 'lucide-react';
import type {
  CreateOrderInput,
  DispatchMode,
  Order,
  PaymentMethod,
  Profile,
} from '@/types/database';
import { createOrder, getCurrentAccessToken } from '@/lib/dataService';
import { formatCOP } from '@/lib/format';
import { DEFAULT_CITY_CENTER } from '@/lib/geo';
import type { GeoCoords } from '@/components/admin/PickupMapPicker';

const PickupMapPicker = dynamic(
  () => import('@/components/admin/PickupMapPicker'),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-56 rounded-2xl border-2 border-slate-300 bg-slate-100 flex items-center justify-center text-xs font-extrabold text-slate-600">
        Cargando mapa interactivo...
      </div>
    ),
  }
);

interface NewOrderFormProps {
  drivers: Profile[];
  onOrderCreated?: (order: Order) => void;
}

const QUICK_FEES = [5000, 6000, 7000, 8000, 10000];
const QUICK_CASH = [0, 25000, 50000, 80000];

export function NewOrderForm({ drivers, onOrderCreated }: NewOrderFormProps) {
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [deliveryFeeRaw, setDeliveryFeeRaw] = useState('6000');
  const [cashToCollectRaw, setCashToCollectRaw] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');
  const [dispatchMode, setDispatchMode] = useState<DispatchMode>('first_come');

  const [showMap, setShowMap] = useState(false);
  const [activePinMode, setActivePinMode] = useState<'pickup' | 'delivery'>('pickup');
  const [pickupCoords, setPickupCoords] = useState<GeoCoords | null>(null);
  const [deliveryCoords, setDeliveryCoords] = useState<GeoCoords | null>(null);
  const [resolvingPickup, setResolvingPickup] = useState(false);
  const [resolvingDelivery, setResolvingDelivery] = useState(false);
  const pickupGeoReqRef = useRef(0);
  const deliveryGeoReqRef = useRef(0);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdBanner, setCreatedBanner] = useState<string | null>(null);

  const parsedFee = Math.max(0, Math.round(Number(deliveryFeeRaw) || 0));
  const parsedCash = Math.max(0, Math.round(Number(cashToCollectRaw) || 0));
  const mapExpanded = showMap || dispatchMode === 'nearest';

  const resolveAddressFromCoords = async (coords: GeoCoords): Promise<string> => {
    const fallback = `Pin (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`;
    try {
      const token = await getCurrentAccessToken();
      const res = await fetch(
        `/api/geocode/reverse?lat=${encodeURIComponent(
          String(coords.lat)
        )}&lng=${encodeURIComponent(String(coords.lng))}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        }
      );
      if (!res.ok) return fallback;
      const data = (await res.json()) as { address?: string };
      return data.address?.trim() || fallback;
    } catch {
      return fallback;
    }
  };

  const handlePickupCoordsChange = (coords: GeoCoords | null) => {
    setPickupCoords(coords);
    const reqId = ++pickupGeoReqRef.current;
    if (!coords) {
      setResolvingPickup(false);
      return;
    }
    setResolvingPickup(true);
    void resolveAddressFromCoords(coords).then((address) => {
      if (pickupGeoReqRef.current !== reqId) return;
      setPickupAddress(address);
      setResolvingPickup(false);
    });
  };

  const handleDeliveryCoordsChange = (coords: GeoCoords | null) => {
    setDeliveryCoords(coords);
    const reqId = ++deliveryGeoReqRef.current;
    if (!coords) {
      setResolvingDelivery(false);
      return;
    }
    setResolvingDelivery(true);
    void resolveAddressFromCoords(coords).then((address) => {
      if (deliveryGeoReqRef.current !== reqId) return;
      setDeliveryAddress(address);
      setResolvingDelivery(false);
    });
  };

  const handleSelectDispatchMode = (mode: DispatchMode) => {
    setDispatchMode(mode);
    setFormError(null);
    if (mode === 'nearest') {
      setShowMap(true);
      setActivePinMode('pickup');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!pickupAddress.trim()) {
      setFormError('Ingresa la dirección de recogida.');
      return;
    }
    if (!deliveryAddress.trim()) {
      setFormError('Ingresa la dirección de entrega.');
      return;
    }
    if (!Number.isFinite(Number(deliveryFeeRaw)) || parsedFee <= 0) {
      setFormError('Ingresa un valor de domicilio válido mayor a $0 COP.');
      return;
    }
    if (dispatchMode === 'nearest' && !pickupCoords) {
      setShowMap(true);
      setActivePinMode('pickup');
      setFormError(
        'Para despacho Automático ("El más cercano") debes marcar el Pin de Recogida (R) en el mapa o pulsar "Fijar ubicación central".'
      );
      return;
    }

    const payload: CreateOrderInput = {
      client_name: clientName.trim() || null,
      client_phone: clientPhone.trim() || null,
      pickup_address: pickupAddress.trim(),
      pickup_lat: pickupCoords?.lat ?? null,
      pickup_lng: pickupCoords?.lng ?? null,
      delivery_address: deliveryAddress.trim(),
      delivery_lat: deliveryCoords?.lat ?? null,
      delivery_lng: deliveryCoords?.lng ?? null,
      notes: notes.trim() || null,
      delivery_fee: parsedFee,
      cash_to_collect: parsedCash,
      payment_method: paymentMethod,
      dispatch_mode: dispatchMode,
    };

    setSubmitting(true);
    try {
      const created = await createOrder(payload);
      setClientName('');
      setClientPhone('');
      setPickupAddress('');
      setDeliveryAddress('');
      setNotes('');
      setDeliveryFeeRaw('6000');
      setCashToCollectRaw('0');
      setPaymentMethod('efectivo');
      setPickupCoords(null);
      setDeliveryCoords(null);
      if (dispatchMode === 'first_come') {
        setShowMap(false);
      }
      setCreatedBanner(
        `Pedido ${created.order_code} publicado (${formatCOP(created.delivery_fee)} • ${
          created.dispatch_mode === 'nearest' ? 'El más cercano' : 'Modo Libre'
        }).`
      );
      window.setTimeout(() => setCreatedBanner(null), 4000);
      onOrderCreated?.(created);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'No fue posible publicar el pedido.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="bg-white border-2 border-slate-300 rounded-2xl p-4 shadow-xs flex flex-col h-full gap-3">
      <div className="flex items-center justify-between gap-2 border-b-2 border-slate-100 pb-2.5 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[#059669] text-white flex items-center justify-center shrink-0">
            <PlusCircle className="w-4 h-4" />
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A]">
              Nuevo Pedido Rápido
            </h2>
            <span className="hidden sm:inline text-[11px] font-semibold text-slate-500">
              • Despacho instantáneo en COP
            </span>
          </div>
        </div>
      </div>

      {formError && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border-2 border-[#DC2626] p-2.5 text-xs font-bold text-[#991B1B] space-y-1.5 shrink-0"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <span>{formError}</span>
          </div>
          {dispatchMode === 'nearest' && !pickupCoords && (
            <button
              type="button"
              onClick={() => {
                handlePickupCoordsChange({
                  lat: DEFAULT_CITY_CENTER.lat,
                  lng: DEFAULT_CITY_CENTER.lng,
                });
                setFormError(null);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#059669] text-white text-xs font-extrabold cursor-pointer"
            >
              Usar centro Valledupar ahora
            </button>
          )}
        </div>
      )}

      {createdBanner && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border-2 border-[#059669] p-2.5 text-xs font-extrabold text-[#065F46] flex items-center gap-2 shrink-0"
        >
          <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
          <span>{createdBanner}</span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="flex-1 flex flex-col justify-between gap-3 min-h-0"
      >
        <div className="space-y-3 overflow-y-auto pr-0.5 flex-1">
          {/* Fila 1: Cliente y WhatsApp */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="order-client-name"
                className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-700 mb-1"
              >
                Cliente (opcional)
              </label>
              <div className="relative">
                <User className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="order-client-name"
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Ej: Andrés Pardo"
                  className="w-full pl-8 pr-2.5 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="order-client-phone"
                className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-700 mb-1"
              >
                WhatsApp (opcional)
              </label>
              <div className="relative">
                <Smartphone className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="order-client-phone"
                  type="tel"
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  placeholder="Ej: 3104567890"
                  className="w-full pl-8 pr-2.5 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Fila 2: Direcciones de Recogida y Entrega lado a lado */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="order-pickup-address"
                className="flex items-center justify-between gap-2 text-[11px] font-extrabold uppercase tracking-wide text-[#065F46] mb-1"
              >
                <span>Dirección de Recogida *</span>
                {resolvingPickup && (
                  <span className="text-[10px] font-bold normal-case tracking-normal text-[#059669]">
                    Ubicando dirección...
                  </span>
                )}
              </label>
              <input
                id="order-pickup-address"
                type="text"
                required
                value={pickupAddress}
                onChange={(e) => setPickupAddress(e.target.value)}
                placeholder="Ej: Cra 13 # 14-20, Centro"
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-bold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="order-delivery-address"
                className="flex items-center justify-between gap-2 text-[11px] font-extrabold uppercase tracking-wide text-[#92400E] mb-1"
              >
                <span>Dirección de Entrega *</span>
                {resolvingDelivery && (
                  <span className="text-[10px] font-bold normal-case tracking-normal text-[#B45309]">
                    Ubicando dirección...
                  </span>
                )}
              </label>
              <input
                id="order-delivery-address"
                type="text"
                required
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder="Ej: Calle 16 # 9-34, Novalito"
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-bold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
              />
            </div>
          </div>

          {/* Fila 3: Observaciones compactas en 1 línea */}
          <div>
            <label
              htmlFor="order-notes"
              className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-700 mb-1"
            >
              Observaciones / Instrucciones
            </label>
            <input
              id="order-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej: Llevar devuelta de $50.000, preguntar por caja 2, portería blanca"
              className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
            />
          </div>

          {/* Fila 4: Valor Domicilio y Recaudo Producto lado a lado */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-emerald-50/70 border-2 border-emerald-200 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-1">
                <label
                  htmlFor="order-delivery-fee"
                  className="text-[11px] font-extrabold uppercase tracking-wide text-[#065F46]"
                >
                  Valor Domicilio *
                </label>
                <span className="text-sm font-black text-[#059669]">
                  {formatCOP(parsedFee)}
                </span>
              </div>

              <input
                id="order-delivery-fee"
                type="number"
                min={500}
                step={500}
                required
                value={deliveryFeeRaw}
                onChange={(e) => setDeliveryFeeRaw(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border-2 border-emerald-400 bg-white text-sm font-extrabold text-[#0F172A] focus:border-[#059669] focus:outline-none"
              />

              <div className="flex flex-wrap gap-1">
                {QUICK_FEES.map((fee) => (
                  <button
                    key={fee}
                    type="button"
                    onClick={() => setDeliveryFeeRaw(String(fee))}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold cursor-pointer transition-colors ${
                      parsedFee === fee
                        ? 'bg-[#059669] text-white'
                        : 'bg-white text-slate-800 border border-emerald-300 hover:bg-emerald-100'
                    }`}
                  >
                    {formatCOP(fee)}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border-2 border-slate-200 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-1">
                <label
                  htmlFor="order-cash-collect"
                  className="text-[11px] font-extrabold uppercase tracking-wide text-slate-700"
                >
                  Recaudo Producto
                </label>
                <span className="text-sm font-black text-[#0F172A]">
                  {formatCOP(parsedCash)}
                </span>
              </div>

              <input
                id="order-cash-collect"
                type="number"
                min={0}
                step={1000}
                value={cashToCollectRaw}
                onChange={(e) => setCashToCollectRaw(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border-2 border-slate-300 bg-white text-sm font-extrabold text-[#0F172A] focus:border-[#059669] focus:outline-none"
              />

              <div className="flex flex-wrap gap-1">
                {QUICK_CASH.map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setCashToCollectRaw(String(val))}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                      parsedCash === val
                        ? 'bg-[#0F172A] text-white'
                        : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {val === 0 ? 'Sin recaudo' : formatCOP(val)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Fila 5: Método de Pago y Modo de Despacho lado a lado */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <span className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-700 mb-1">
                Método de Pago
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'efectivo', label: 'Efectivo', icon: Banknote },
                    { id: 'transferencia', label: 'Transf.', icon: Smartphone },
                    { id: 'pagado', label: 'Pagado', icon: CreditCard },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = paymentMethod === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPaymentMethod(opt.id)}
                      className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1.5 rounded-xl text-[11px] font-extrabold border-2 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="block text-[11px] font-extrabold uppercase tracking-wide text-slate-700 mb-1">
                Modo de Despacho
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSelectDispatchMode('first_come')}
                  className={`flex flex-col items-start justify-center p-2 px-2.5 rounded-xl border-2 text-left cursor-pointer transition-colors ${
                    dispatchMode === 'first_come'
                      ? 'bg-emerald-50 border-[#059669] text-[#0F172A]'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-1 text-[11px] font-extrabold">
                    <Radio
                      className={`w-3.5 h-3.5 shrink-0 ${
                        dispatchMode === 'first_come'
                          ? 'text-[#059669]'
                          : 'text-slate-500'
                      }`}
                    />
                    <span>Libre</span>
                  </div>
                  <div className="text-[10px] font-semibold text-slate-600 truncate w-full">
                    1ro que acepte
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectDispatchMode('nearest')}
                  className={`flex flex-col items-start justify-center p-2 px-2.5 rounded-xl border-2 text-left cursor-pointer transition-colors ${
                    dispatchMode === 'nearest'
                      ? 'bg-amber-50 border-[#D97706] text-[#0F172A]'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-1 text-[11px] font-extrabold">
                    <Navigation
                      className={`w-3.5 h-3.5 shrink-0 ${
                        dispatchMode === 'nearest'
                          ? 'text-[#D97706]'
                          : 'text-slate-500'
                      }`}
                    />
                    <span>Más cercano</span>
                  </div>
                  <div className="text-[10px] font-semibold text-slate-600 truncate w-full">
                    Turnos GPS 25s
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* Fila 6: Toggle de Mapa y Mini-mapa Leaflet */}
          {dispatchMode === 'first_come' && (
            <button
              type="button"
              onClick={() => setShowMap((prev) => !prev)}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl border-2 border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-extrabold text-slate-800 cursor-pointer transition-colors"
            >
              <MapIcon className="w-3.5 h-3.5 text-[#059669]" />
              {showMap
                ? 'Ocultar Mini-Mapa GPS (Opcional)'
                : 'Ubicar en mapa (Opcional)'}
            </button>
          )}

          {mapExpanded && (
            <PickupMapPicker
              pickupCoords={pickupCoords}
              deliveryCoords={deliveryCoords}
              activePinMode={activePinMode}
              onChangePinMode={setActivePinMode}
              onChangePickup={handlePickupCoordsChange}
              onChangeDelivery={handleDeliveryCoordsChange}
              onlineDrivers={drivers}
              requiredPickup={dispatchMode === 'nearest'}
            />
          )}
        </div>

        {/* Botón Principal Publicar Pedido anclado abajo */}
        <button
          type="submit"
          disabled={submitting}
          className="shrink-0 w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-black text-sm sm:text-base shadow-sm cursor-pointer disabled:opacity-60 transition-colors"
        >
          <Send className="w-4 h-4" />
          {submitting
            ? 'Publicando pedido...'
            : `Publicar Pedido (${formatCOP(parsedFee)})`}
        </button>
      </form>
    </section>
  );
}
