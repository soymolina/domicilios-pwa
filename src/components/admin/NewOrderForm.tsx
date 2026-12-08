'use client';

import React, { useState } from 'react';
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
import { createOrder } from '@/lib/dataService';
import { formatCOP } from '@/lib/format';
import { DEFAULT_CITY_CENTER } from '@/lib/geo';
import type { GeoCoords } from '@/components/admin/PickupMapPicker';

const PickupMapPicker = dynamic(
  () => import('@/components/admin/PickupMapPicker'),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-56 rounded-2xl border-2 border-slate-300 bg-slate-100 flex items-center justify-center text-xs font-extrabold text-slate-600">
        Cargando mapa OpenStreetMap...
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

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdBanner, setCreatedBanner] = useState<string | null>(null);

  const parsedFee = Math.max(0, Math.round(Number(deliveryFeeRaw) || 0));
  const parsedCash = Math.max(0, Math.round(Number(cashToCollectRaw) || 0));
  const mapExpanded = showMap || dispatchMode === 'nearest';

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
    <section className="bg-white border-2 border-slate-300 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
      <div className="flex items-center justify-between gap-2 border-b-2 border-slate-100 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#059669] text-white flex items-center justify-center shrink-0">
            <PlusCircle className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#0F172A]">
              Nuevo Pedido Rápido
            </h2>
            <p className="text-xs font-semibold text-slate-600">
              Despacho instantáneo en Pesos Colombianos (COP)
            </p>
          </div>
        </div>
      </div>

      {formError && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border-2 border-[#DC2626] p-3 text-xs sm:text-sm font-bold text-[#991B1B] space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <span>{formError}</span>
          </div>
          {dispatchMode === 'nearest' && !pickupCoords && (
            <button
              type="button"
              onClick={() => {
                setPickupCoords({
                  lat: DEFAULT_CITY_CENTER.lat,
                  lng: DEFAULT_CITY_CENTER.lng,
                });
                setFormError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#059669] text-white text-xs font-extrabold cursor-pointer"
            >
              Usar ubicación central ahora
            </button>
          )}
        </div>
      )}

      {createdBanner && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border-2 border-[#059669] p-3 text-xs sm:text-sm font-extrabold text-[#065F46] flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
          <span>{createdBanner}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Cliente y WhatsApp */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="order-client-name"
              className="block text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-1"
            >
              Cliente (opcional)
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="order-client-name"
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Ej: Andrés Pardo"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="order-client-phone"
              className="block text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-1"
            >
              WhatsApp Cliente (opcional)
            </label>
            <div className="relative">
              <Smartphone className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="order-client-phone"
                type="tel"
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                placeholder="Ej: 3104567890"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Direcciones de Recogida y Entrega */}
        <div className="space-y-3">
          <div>
            <label
              htmlFor="order-pickup-address"
              className="block text-xs font-extrabold uppercase tracking-wide text-[#065F46] mb-1"
            >
              Dirección de Recogida *
            </label>
            <input
              id="order-pickup-address"
              type="text"
              required
              value={pickupAddress}
              onChange={(e) => setPickupAddress(e.target.value)}
              placeholder="Ej: Cra 13 # 63-24, Asadero El Corralón"
              className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-sm font-bold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="order-delivery-address"
              className="block text-xs font-extrabold uppercase tracking-wide text-[#92400E] mb-1"
            >
              Dirección de Entrega *
            </label>
            <input
              id="order-delivery-address"
              type="text"
              required
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="Ej: Calle 72 # 10-34 Apto 402"
              className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-sm font-bold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
            />
          </div>
        </div>

        {/* Observaciones */}
        <div>
          <label
            htmlFor="order-notes"
            className="block text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-1"
          >
            Observaciones / Instrucciones
          </label>
          <textarea
            id="order-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ej: Llevar devuelta de $50.000, preguntar por caja 2, portería blanca"
            className="w-full px-3.5 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-semibold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
          />
        </div>

        {/* Valor del Domicilio COP + Botones rápidos */}
        <div className="rounded-xl bg-emerald-50/70 border-2 border-emerald-200 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="order-delivery-fee"
              className="text-xs font-extrabold uppercase tracking-wide text-[#065F46]"
            >
              Valor del Domicilio (COP) *
            </label>
            <span className="text-base font-black text-[#059669]">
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
            className="w-full px-3.5 py-2.5 rounded-xl border-2 border-emerald-400 bg-white text-base font-extrabold text-[#0F172A] focus:border-[#059669] focus:outline-none"
          />

          <div className="flex flex-wrap gap-1.5">
            {QUICK_FEES.map((fee) => (
              <button
                key={fee}
                type="button"
                onClick={() => setDeliveryFeeRaw(String(fee))}
                className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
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

        {/* Valor a Recaudar por Producto COP */}
        <div className="rounded-xl bg-slate-50 border-2 border-slate-200 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="order-cash-collect"
              className="text-xs font-extrabold uppercase tracking-wide text-slate-700"
            >
              Efectivo a Recaudar Producto (COP)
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
            className="w-full px-3.5 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-extrabold text-[#0F172A] focus:border-[#059669] focus:outline-none"
          />

          <div className="flex flex-wrap gap-1.5">
            {QUICK_CASH.map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setCashToCollectRaw(String(val))}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  parsedCash === val
                    ? 'bg-[#0F172A] text-white'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
                }`}
              >
                {val === 0 ? 'Sin recaudo ($0)' : formatCOP(val)}
              </button>
            ))}
          </div>
        </div>

        {/* Método de Pago */}
        <div>
          <span className="block text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-1.5">
            Método de Pago
          </span>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'efectivo', label: 'Efectivo', icon: Banknote },
                { id: 'transferencia', label: 'Transferencia', icon: Smartphone },
                { id: 'pagado', label: 'Ya pagado', icon: CreditCard },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = paymentMethod === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPaymentMethod(opt.id)}
                  className={`flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-xl text-xs font-extrabold border-2 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Modo de Despacho */}
        <div className="space-y-2">
          <span className="block text-xs font-extrabold uppercase tracking-wide text-slate-700">
            Modo de Despacho
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSelectDispatchMode('first_come')}
              className={`flex items-start gap-2.5 p-3 rounded-xl border-2 text-left cursor-pointer transition-colors ${
                dispatchMode === 'first_come'
                  ? 'bg-emerald-50 border-[#059669] text-[#0F172A]'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Radio
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  dispatchMode === 'first_come' ? 'text-[#059669]' : 'text-slate-500'
                }`}
              />
              <div>
                <div className="text-xs font-extrabold">
                  Libre (El primero que acepte)
                </div>
                <div className="text-[11px] font-medium text-slate-600">
                  Suena a todos los conectados al instante
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleSelectDispatchMode('nearest')}
              className={`flex items-start gap-2.5 p-3 rounded-xl border-2 text-left cursor-pointer transition-colors ${
                dispatchMode === 'nearest'
                  ? 'bg-amber-50 border-[#D97706] text-[#0F172A]'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Navigation
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  dispatchMode === 'nearest' ? 'text-[#D97706]' : 'text-slate-500'
                }`}
              />
              <div>
                <div className="text-xs font-extrabold">
                  Automático (El más cercano)
                </div>
                <div className="text-[11px] font-medium text-slate-600">
                  Turnos exclusivos de 25s por cercanía GPS
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Toggle y Mini-mapa Leaflet */}
        <div className="space-y-2">
          {dispatchMode === 'first_come' && (
            <button
              type="button"
              onClick={() => setShowMap((prev) => !prev)}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border-2 border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-extrabold text-slate-800 cursor-pointer transition-colors"
            >
              <MapIcon className="w-4 h-4 text-[#059669]" />
              {showMap
                ? 'Ocultar Mini-Mapa GPS (Opcional)'
                : 'Ubicar Pines en Mapa OpenStreetMap (Opcional)'}
            </button>
          )}

          {mapExpanded && (
            <PickupMapPicker
              pickupCoords={pickupCoords}
              deliveryCoords={deliveryCoords}
              activePinMode={activePinMode}
              onChangePinMode={setActivePinMode}
              onChangePickup={setPickupCoords}
              onChangeDelivery={setDeliveryCoords}
              onlineDrivers={drivers}
              requiredPickup={dispatchMode === 'nearest'}
            />
          )}
        </div>

        {/* Botón Principal Publicar Pedido */}
        <button
          type="submit"
          disabled={submitting}
          className="w-full inline-flex items-center justify-center gap-2.5 py-4 px-5 rounded-2xl bg-[#059669] hover:bg-[#047857] text-white font-black text-base shadow-sm cursor-pointer disabled:opacity-60 transition-colors"
        >
          <Send className="w-5 h-5" />
          {submitting
            ? 'Publicando pedido...'
            : `Publicar Pedido (${formatCOP(parsedFee)})`}
        </button>
      </form>
    </section>
  );
}
