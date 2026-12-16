'use client';

import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronsRight, Loader2, Lock, PackageCheck } from 'lucide-react';

interface SlideToConfirmProps {
  label: string;
  loadingLabel?: string;
  lockedLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'pickup' | 'delivery';
  onConfirm: () => Promise<void> | void;
}

const THUMB_SIZE_PX = 56;
const TRACK_PADDING_PX = 6;
const RELEASE_THRESHOLD = 0.82;
const DRAG_AUTO_TRIGGER_THRESHOLD = 0.94;

export function SlideToConfirm({
  label,
  loadingLabel = 'Actualizando pedido...',
  lockedLabel,
  disabled = false,
  loading = false,
  variant = 'pickup',
  onConfirm,
}: SlideToConfirmProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const startClientXRef = useRef<number>(0);
  const startOffsetRef = useRef<number>(0);
  const maxTravelRef = useRef<number>(1);
  const inFlightRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);

  const [dragOffsetPx, setDragOffsetPx] = useState<number>(0);
  const [maxTravelPx, setMaxTravelPx] = useState<number>(200);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const updateMeasure = () => {
      const width = el.getBoundingClientRect().width;
      const nextMax = Math.max(
        1,
        Math.round(width - THUMB_SIZE_PX - TRACK_PADDING_PX * 2)
      );
      maxTravelRef.current = nextMax;
      setMaxTravelPx(nextMax);
    };

    updateMeasure();
    const observer = new ResizeObserver(updateMeasure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [disabled, loading]);

  const resetSlider = () => {
    activePointerIdRef.current = null;
    if (!mountedRef.current) return;
    setIsDragging(false);
    setDragOffsetPx(0);
  };

  const triggerConfirm = async () => {
    if (inFlightRef.current || disabled || loading) return;
    inFlightRef.current = true;
    activePointerIdRef.current = null;
    if (mountedRef.current) {
      setIsDragging(false);
      setDragOffsetPx(maxTravelRef.current);
    }
    try {
      await onConfirm();
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setDragOffsetPx(0);
        setIsDragging(false);
      }
    }
  };

  const stopTouchBubble = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
  };

  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        onTouchStart={stopTouchBubble}
        onTouchMove={stopTouchBubble}
        onTouchEnd={stopTouchBubble}
        className="flex min-h-[68px] w-full items-center justify-center gap-3 rounded-2xl bg-emerald-700 px-5 py-4 text-lg font-black text-white shadow-lg select-none"
      >
        <Loader2 className="h-6 w-6 shrink-0 animate-spin" />
        <span>{loadingLabel}</span>
      </div>
    );
  }

  if (disabled) {
    return (
      <div
        role="status"
        aria-live="polite"
        onTouchStart={stopTouchBubble}
        onTouchMove={stopTouchBubble}
        onTouchEnd={stopTouchBubble}
        className="flex min-h-[68px] w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-slate-300 bg-slate-100 px-4 py-3 text-center text-sm font-black text-slate-700 shadow-xs select-none"
      >
        <Lock className="h-5 w-5 shrink-0 text-amber-700" />
        <span className="leading-snug">{lockedLabel || label}</span>
      </div>
    );
  }

  const progress = Math.min(1, Math.max(0, dragOffsetPx / Math.max(1, maxTravelPx)));

  const handleThumbPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || loading || inFlightRef.current) return;
    e.stopPropagation();
    const el = trackRef.current;
    if (el) {
      const width = el.getBoundingClientRect().width;
      const computedMax = Math.max(
        1,
        Math.round(width - THUMB_SIZE_PX - TRACK_PADDING_PX * 2)
      );
      maxTravelRef.current = computedMax;
      setMaxTravelPx(computedMax);
    }

    activePointerIdRef.current = e.pointerId;
    startClientXRef.current = e.clientX;
    startOffsetRef.current = dragOffsetPx;
    setIsDragging(true);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignorar si el navegador no soporta pointer capture
    }
  };

  const handleThumbPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (
      activePointerIdRef.current !== e.pointerId ||
      inFlightRef.current ||
      disabled ||
      loading
    ) {
      return;
    }
    e.stopPropagation();
    const deltaX = e.clientX - startClientXRef.current;
    const maxTravel = Math.max(1, maxTravelRef.current);
    const nextOffset = Math.max(0, Math.min(maxTravel, startOffsetRef.current + deltaX));
    setDragOffsetPx(nextOffset);

    if (nextOffset / maxTravel >= DRAG_AUTO_TRIGGER_THRESHOLD) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignorar
      }
      void triggerConfirm();
    }
  };

  const handleThumbPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (activePointerIdRef.current !== e.pointerId || inFlightRef.current) {
      return;
    }
    e.stopPropagation();
    const maxTravel = Math.max(1, maxTravelRef.current);
    const currentProgress = dragOffsetPx / maxTravel;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignorar
    }

    if (currentProgress >= RELEASE_THRESHOLD) {
      void triggerConfirm();
    } else {
      resetSlider();
    }
  };

  const handleThumbPointerCancel = (
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    resetSlider();
  };

  return (
    <div
      ref={trackRef}
      onTouchStart={stopTouchBubble}
      onTouchMove={stopTouchBubble}
      onTouchEnd={stopTouchBubble}
      className="relative flex min-h-[68px] w-full items-center overflow-hidden rounded-2xl border-2 border-emerald-700 bg-emerald-600 p-1.5 shadow-lg touch-none select-none"
    >
      {/* Relleno progresivo detrás del thumb */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 left-0 rounded-l-2xl bg-emerald-800/50 ${
          isDragging ? '' : 'transition-[width] duration-200'
        }`}
        style={{
          width: `${Math.round(dragOffsetPx + THUMB_SIZE_PX + TRACK_PADDING_PX)}px`,
        }}
      />

      {/* Texto centrado guía */}
      <div
        aria-hidden="true"
        className="pointer-events-none relative z-10 flex w-full items-center justify-center gap-1.5 pl-14 pr-3 text-center transition-opacity"
        style={{ opacity: Math.max(0.25, 1 - progress * 0.9) }}
      >
        <span className="truncate text-base sm:text-lg font-black text-white drop-shadow-xs">
          {label}
        </span>
        <ChevronsRight className="h-5 w-5 shrink-0 text-emerald-100 animate-pulse" />
      </div>

      {/* Thumb deslizable */}
      <button
        type="button"
        aria-label={label}
        onPointerDown={handleThumbPointerDown}
        onPointerMove={handleThumbPointerMove}
        onPointerUp={handleThumbPointerUp}
        onPointerCancel={handleThumbPointerCancel}
        className={`absolute left-1.5 z-20 flex h-14 w-14 items-center justify-center rounded-xl bg-white text-emerald-700 shadow-md touch-none cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-white ${
          isDragging ? 'scale-[1.03]' : 'transition-transform duration-200'
        }`}
        style={{
          transform: `translate3d(${Math.round(dragOffsetPx)}px, 0, 0)`,
        }}
      >
        {variant === 'pickup' ? (
          <PackageCheck className="h-7 w-7" />
        ) : (
          <CheckCircle2 className="h-7 w-7" />
        )}
      </button>
    </div>
  );
}
