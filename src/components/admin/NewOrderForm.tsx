'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Loader2,
  Map as MapIcon,
  MapPin,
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

type PinGeoStatus =
  | 'idle'
  | 'searching'
  | 'exact'
  | 'intersection'
  | 'street'
  | 'approximate'
  | 'manual'
  | 'not_found';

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
  const [pickupGeoStatus, setPickupGeoStatus] = useState<PinGeoStatus>('idle');
  const [deliveryGeoStatus, setDeliveryGeoStatus] =
    useState<PinGeoStatus>('idle');
  const [pickupMatchedLabel, setPickupMatchedLabel] = useState<string | null>(
    null
  );
  const [deliveryMatchedLabel, setDeliveryMatchedLabel] = useState<
    string | null
  >(null);

  const pickupGeoReqRef = useRef(0);
  const deliveryGeoReqRef = useRef(0);
  const pickupForwardReqRef = useRef(0);
  const deliveryForwardReqRef = useRef(0);
  const pickupDebounceRef = useRef<number | null>(null);
  const deliveryDebounceRef = useRef<number | null>(null);
  const pickupGeocodedTextRef = useRef<string>('');
  const deliveryGeocodedTextRef = useRef<string>('');
  const pickupInFlightRef = useRef<{
    text: string;
    promise: Promise<GeoCoords | null>;
  } | null>(null);
  const deliveryInFlightRef = useRef<{
    text: string;
    promise: Promise<GeoCoords | null>;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdBanner, setCreatedBanner] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (pickupDebounceRef.current) {
        window.clearTimeout(pickupDebounceRef.current);
      }
      if (deliveryDebounceRef.current) {
        window.clearTimeout(deliveryDebounceRef.current);
      }
    };
  }, []);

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

  const forwardGeocodeAddress = async (
    address: string
  ): Promise<{
    coords: GeoCoords;
    precision: 'exact' | 'intersection' | 'street' | 'approximate';
    matchedLabel?: string;
  } | null> => {
    const trimmed = address.trim();
    if (trimmed.length < 3) return null;
    try {
      const token = await getCurrentAccessToken();
      const res = await fetch(
        `/api/geocode/forward?q=${encodeURIComponent(trimmed)}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        }
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        found?: boolean;
        lat?: number;
        lng?: number;
        precision?: 'exact' | 'intersection' | 'street' | 'approximate';
        matchedLabel?: string;
      };
      if (
        !data.found ||
        typeof data.lat !== 'number' ||
        !Number.isFinite(data.lat) ||
        typeof data.lng !== 'number' ||
        !Number.isFinite(data.lng)
      ) {
        return null;
      }
      return {
        coords: { lat: data.lat, lng: data.lng },
        precision: data.precision ?? 'approximate',
        matchedLabel: data.matchedLabel,
      };
    } catch {
      return null;
    }
  };

  const runForwardGeocode = (
    kind: 'pickup' | 'delivery',
    rawAddress: string
  ): Promise<GeoCoords | null> => {
    const isPickup = kind === 'pickup';
    const debounceRef = isPickup ? pickupDebounceRef : deliveryDebounceRef;
    const reqRef = isPickup ? pickupForwardReqRef : deliveryForwardReqRef;
    const geocodedTextRef = isPickup
      ? pickupGeocodedTextRef
      : deliveryGeocodedTextRef;
    const inFlightRef = isPickup ? pickupInFlightRef : deliveryInFlightRef;
    const setCoords = isPickup ? setPickupCoords : setDeliveryCoords;
    const setStatus = isPickup ? setPickupGeoStatus : setDeliveryGeoStatus;
    const setLabel = isPickup
      ? setPickupMatchedLabel
      : setDeliveryMatchedLabel;

    if (debounceRef.current) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }

    const trimmed = rawAddress.trim();
    if (trimmed.length < 3) {
      geocodedTextRef.current = '';
      setStatus('idle');
      setLabel(null);
      return Promise.resolve(null);
    }

    if (inFlightRef.current && inFlightRef.current.text === trimmed) {
      return inFlightRef.current.promise;
    }

    const reqId = ++reqRef.current;
    setStatus('searching');

    const promise = (async (): Promise<GeoCoords | null> => {
      try {
        const result = await forwardGeocodeAddress(trimmed);
        if (reqRef.current !== reqId) {
          return null;
        }
        if (result) {
          geocodedTextRef.current = trimmed;
          setCoords(result.coords);
          setStatus(result.precision);
          setLabel(result.matchedLabel ?? null);
          return result.coords;
        }
        geocodedTextRef.current = '';
        setStatus('not_found');
        setLabel(null);
        return null;
      } finally {
        if (reqRef.current === reqId) {
          inFlightRef.current = null;
        }
      }
    })();

    inFlightRef.current = { text: trimmed, promise };
    return promise;
  };

  const handlePickupCoordsChange = (coords: GeoCoords | null) => {
    if (pickupDebounceRef.current) {
      window.clearTimeout(pickupDebounceRef.current);
      pickupDebounceRef.current = null;
    }
    pickupForwardReqRef.current += 1;
    pickupInFlightRef.current = null;

    setPickupCoords(coords);
    setPickupMatchedLabel(null);
    const reqId = ++pickupGeoReqRef.current;
    if (!coords) {
      setResolvingPickup(false);
      setPickupGeoStatus('idle');
      pickupGeocodedTextRef.current = '';
      return;
    }
    setPickupGeoStatus('manual');
    setResolvingPickup(true);
    void resolveAddressFromCoords(coords).then((address) => {
      if (pickupGeoReqRef.current !== reqId) return;
      pickupGeocodedTextRef.current = address.trim();
      setPickupAddress(address);
      setResolvingPickup(false);
    });
  };

  const handleDeliveryCoordsChange = (coords: GeoCoords | null) => {
    if (deliveryDebounceRef.current) {
      window.clearTimeout(deliveryDebounceRef.current);
      deliveryDebounceRef.current = null;
    }
    deliveryForwardReqRef.current += 1;
    deliveryInFlightRef.current = null;

    setDeliveryCoords(coords);
    setDeliveryMatchedLabel(null);
    const reqId = ++deliveryGeoReqRef.current;
    if (!coords) {
      setResolvingDelivery(false);
      setDeliveryGeoStatus('idle');
      deliveryGeocodedTextRef.current = '';
      return;
    }
    setDeliveryGeoStatus('manual');
    setResolvingDelivery(true);
    void resolveAddressFromCoords(coords).then((address) => {
      if (deliveryGeoReqRef.current !== reqId) return;
      deliveryGeocodedTextRef.current = address.trim();
      setDeliveryAddress(address);
      setResolvingDelivery(false);
    });
  };

  const handlePickupAddressInput = (value: string) => {
    setPickupAddress(value);
    pickupGeoReqRef.current += 1;
    setResolvingPickup(false);
    pickupForwardReqRef.current += 1;
    pickupInFlightRef.current = null;
    pickupGeocodedTextRef.current = '';
    setPickupCoords(null);
    setPickupMatchedLabel(null);

    if (pickupDebounceRef.current) {
      window.clearTimeout(pickupDebounceRef.current);
      pickupDebounceRef.current = null;
    }

    if (value.trim().length >= 4) {
      setPickupGeoStatus('idle');
      pickupDebounceRef.current = window.setTimeout(() => {
        void runForwardGeocode('pickup', value);
      }, 750);
    } else {
      setPickupGeoStatus('idle');
    }
  };

  const handleDeliveryAddressInput = (value: string) => {
    setDeliveryAddress(value);
    deliveryGeoReqRef.current += 1;
    setResolvingDelivery(false);
    deliveryForwardReqRef.current += 1;
    deliveryInFlightRef.current = null;
    deliveryGeocodedTextRef.current = '';
    setDeliveryCoords(null);
    setDeliveryMatchedLabel(null);

    if (deliveryDebounceRef.current) {
      window.clearTimeout(deliveryDebounceRef.current);
      deliveryDebounceRef.current = null;
    }

    if (value.trim().length >= 4) {
      setDeliveryGeoStatus('idle');
      deliveryDebounceRef.current = window.setTimeout(() => {
        void runForwardGeocode('delivery', value);
      }, 750);
    } else {
      setDeliveryGeoStatus('idle');
    }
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

    const trimmedPickup = pickupAddress.trim();
    const trimmedDelivery = deliveryAddress.trim();

    if (!trimmedPickup) {
      setFormError('Ingresa la dirección de recogida.');
      return;
    }
    if (!trimmedDelivery) {
      setFormError('Ingresa la dirección de entrega.');
      return;
    }
    if (!Number.isFinite(Number(deliveryFeeRaw)) || parsedFee <= 0) {
      setFormError('Ingresa un valor de domicilio válido mayor a $0 COP.');
      return;
    }

    setSubmitting(true);
    try {
      const needsPickup =
        !pickupCoords ||
        (pickupGeoStatus !== 'manual' &&
          pickupGeocodedTextRef.current !== trimmedPickup);
      const needsDelivery =
        !deliveryCoords ||
        (deliveryGeoStatus !== 'manual' &&
          deliveryGeocodedTextRef.current !== trimmedDelivery);

      const [resolvedPickup, resolvedDelivery] = await Promise.all([
        needsPickup
          ? runForwardGeocode('pickup', trimmedPickup)
          : Promise.resolve(pickupCoords),
        needsDelivery
          ? runForwardGeocode('delivery', trimmedDelivery)
          : Promise.resolve(deliveryCoords),
      ]);

      const finalPickupCoords = resolvedPickup ?? pickupCoords;
      const finalDeliveryCoords = resolvedDelivery ?? deliveryCoords;

      if (dispatchMode === 'nearest' && !finalPickupCoords) {
        setShowMap(true);
        setActivePinMode('pickup');
        setFormError(
          'No pudimos ubicar automáticamente la dirección de recogida. Marca el Pin de Recogida (R) en el mapa o pulsa "Usar centro Valledupar ahora".'
        );
        return;
      }

      const payload: CreateOrderInput = {
        client_name: clientName.trim() || null,
        client_phone: clientPhone.trim() || null,
        pickup_address: trimmedPickup,
        pickup_lat: finalPickupCoords?.lat ?? null,
        pickup_lng: finalPickupCoords?.lng ?? null,
        delivery_address: trimmedDelivery,
        delivery_lat: finalDeliveryCoords?.lat ?? null,
        delivery_lng: finalDeliveryCoords?.lng ?? null,
        notes: notes.trim() || null,
        delivery_fee: parsedFee,
        cash_to_collect: parsedCash,
        payment_method: paymentMethod,
        dispatch_mode: dispatchMode,
      };

      const created = await createOrder(payload);
      if (pickupDebounceRef.current) {
        window.clearTimeout(pickupDebounceRef.current);
        pickupDebounceRef.current = null;
      }
      if (deliveryDebounceRef.current) {
        window.clearTimeout(deliveryDebounceRef.current);
        deliveryDebounceRef.current = null;
      }
      pickupForwardReqRef.current += 1;
      deliveryForwardReqRef.current += 1;
      pickupInFlightRef.current = null;
      deliveryInFlightRef.current = null;
      pickupGeocodedTextRef.current = '';
      deliveryGeocodedTextRef.current = '';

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
      setPickupGeoStatus('idle');
      setDeliveryGeoStatus('idle');
      setPickupMatchedLabel(null);
      setDeliveryMatchedLabel(null);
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
                {resolvingPickup ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold normal-case tracking-normal text-[#059669]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Ubicando dirección...
                  </span>
                ) : pickupGeoStatus === 'searching' ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold normal-case tracking-normal text-slate-600">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Ubicando pin...
                  </span>
                ) : pickupGeoStatus === 'manual' ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100 text-[#065F46] text-[10px] font-extrabold normal-case tracking-normal">
                    <MapPin className="w-3 h-3" />
                    Pin manual
                  </span>
                ) : pickupGeoStatus === 'exact' ||
                  pickupGeoStatus === 'intersection' ? (
                  <span
                    title={pickupMatchedLabel || undefined}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100 text-[#065F46] text-[10px] font-extrabold normal-case tracking-normal"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    Pin ubicado
                  </span>
                ) : pickupGeoStatus === 'street' ||
                  pickupGeoStatus === 'approximate' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMap(true);
                      setActivePinMode('pickup');
                    }}
                    title={
                      pickupMatchedLabel
                        ? `Aproximado a: ${pickupMatchedLabel}. Toca para ajustar en mapa.`
                        : 'Pin aproximado. Toca para ajustar en mapa.'
                    }
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-[#92400E] text-[10px] font-extrabold normal-case tracking-normal cursor-pointer"
                  >
                    <MapPin className="w-3 h-3" />
                    Pin aprox.
                  </button>
                ) : pickupGeoStatus === 'not_found' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMap(true);
                      setActivePinMode('pickup');
                    }}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-[#92400E] text-[10px] font-extrabold normal-case tracking-normal cursor-pointer"
                  >
                    <MapPin className="w-3 h-3" />
                    Ubicar en mapa
                  </button>
                ) : null}
              </label>
              <input
                id="order-pickup-address"
                type="text"
                required
                value={pickupAddress}
                onChange={(e) => handlePickupAddressInput(e.target.value)}
                onBlur={() => {
                  const trimmed = pickupAddress.trim();
                  if (
                    trimmed.length >= 4 &&
                    pickupGeoStatus !== 'manual' &&
                    pickupGeoStatus !== 'searching' &&
                    pickupGeocodedTextRef.current !== trimmed
                  ) {
                    void runForwardGeocode('pickup', trimmed);
                  }
                }}
                placeholder="Ej: Cra 13 # 14-20, Centro"
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-bold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
              />
              {pickupMatchedLabel &&
                pickupGeoStatus !== 'manual' &&
                pickupGeoStatus !== 'searching' &&
                pickupGeoStatus !== 'not_found' && (
                  <p
                    className={`mt-1 text-[10px] font-semibold truncate ${
                      pickupGeoStatus === 'exact' ||
                      pickupGeoStatus === 'intersection'
                        ? 'text-[#065F46]'
                        : 'text-[#92400E]'
                    }`}
                    title={pickupMatchedLabel}
                  >
                    Ubicado: {pickupMatchedLabel}
                  </p>
                )}
            </div>

            <div>
              <label
                htmlFor="order-delivery-address"
                className="flex items-center justify-between gap-2 text-[11px] font-extrabold uppercase tracking-wide text-[#92400E] mb-1"
              >
                <span>Dirección de Entrega *</span>
                {resolvingDelivery ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold normal-case tracking-normal text-[#B45309]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Ubicando dirección...
                  </span>
                ) : deliveryGeoStatus === 'searching' ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold normal-case tracking-normal text-slate-600">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Ubicando pin...
                  </span>
                ) : deliveryGeoStatus === 'manual' ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100 text-[#065F46] text-[10px] font-extrabold normal-case tracking-normal">
                    <MapPin className="w-3 h-3" />
                    Pin manual
                  </span>
                ) : deliveryGeoStatus === 'exact' ||
                  deliveryGeoStatus === 'intersection' ? (
                  <span
                    title={deliveryMatchedLabel || undefined}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100 text-[#065F46] text-[10px] font-extrabold normal-case tracking-normal"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    Pin ubicado
                  </span>
                ) : deliveryGeoStatus === 'street' ||
                  deliveryGeoStatus === 'approximate' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMap(true);
                      setActivePinMode('delivery');
                    }}
                    title={
                      deliveryMatchedLabel
                        ? `Aproximado a: ${deliveryMatchedLabel}. Toca para ajustar en mapa.`
                        : 'Pin aproximado. Toca para ajustar en mapa.'
                    }
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-[#92400E] text-[10px] font-extrabold normal-case tracking-normal cursor-pointer"
                  >
                    <MapPin className="w-3 h-3" />
                    Pin aprox.
                  </button>
                ) : deliveryGeoStatus === 'not_found' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMap(true);
                      setActivePinMode('delivery');
                    }}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-[#92400E] text-[10px] font-extrabold normal-case tracking-normal cursor-pointer"
                  >
                    <MapPin className="w-3 h-3" />
                    Ubicar en mapa
                  </button>
                ) : null}
              </label>
              <input
                id="order-delivery-address"
                type="text"
                required
                value={deliveryAddress}
                onChange={(e) => handleDeliveryAddressInput(e.target.value)}
                onBlur={() => {
                  const trimmed = deliveryAddress.trim();
                  if (
                    trimmed.length >= 4 &&
                    deliveryGeoStatus !== 'manual' &&
                    deliveryGeoStatus !== 'searching' &&
                    deliveryGeocodedTextRef.current !== trimmed
                  ) {
                    void runForwardGeocode('delivery', trimmed);
                  }
                }}
                placeholder="Ej: Calle 16 # 9-34, Novalito"
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-sm font-bold text-[#0F172A] placeholder:text-slate-400 focus:border-[#059669] focus:outline-none"
              />
              {deliveryMatchedLabel &&
                deliveryGeoStatus !== 'manual' &&
                deliveryGeoStatus !== 'searching' &&
                deliveryGeoStatus !== 'not_found' && (
                  <p
                    className={`mt-1 text-[10px] font-semibold truncate ${
                      deliveryGeoStatus === 'exact' ||
                      deliveryGeoStatus === 'intersection'
                        ? 'text-[#065F46]'
                        : 'text-[#92400E]'
                    }`}
                    title={deliveryMatchedLabel}
                  >
                    Ubicado: {deliveryMatchedLabel}
                  </p>
                )}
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
