'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MdClose, MdLocationOn, MdRefresh } from 'react-icons/md';
import { OrbitalEngine, type OrbitalProduct } from '@/components/orbital/orbital-engine';
import { getCachedImage, preloadAll } from '@/components/orbital/product-images';

export interface OrbitalSkater {
  username: string | null;
  name: string | null;
  photo: string | null;
  role: string;
  distanceMeters: number;
  availability: 'available' | 'pending' | 'occupied';
}

interface SkaterOrbitalCanvasProps {
  skaters: OrbitalSkater[];
  pendingUsernames: ReadonlySet<string>;
  saving: boolean;
  isRefreshing: boolean;
  canvasError: string;
  notice: { message: string; isError: boolean } | null;
  onRefresh: () => void;
  onChallenge: (skater: OrbitalSkater) => void;
}

interface OrbitalSkaterState {
  id: string;
  skater: OrbitalSkater;
}

const CANVAS_BG = '#0a0a0f';
const AVAILABILITY_COLORS = {
  available: '#22c55e',
  pending: '#f59e0b',
  occupied: '#ef4444',
} as const;

export default function SkaterOrbitalCanvas({
  skaters,
  pendingUsernames,
  saving,
  isRefreshing,
  canvasError,
  notice,
  onRefresh,
  onChallenge,
}: SkaterOrbitalCanvasProps) {
  const t = useTranslations('skateGamesPage');
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<OrbitalEngine | null>(null);
  const animationRef = useRef<number | null>(null);
  const lastTimeRef = useRef(0);
  const [imagesReady, setImagesReady] = useState(false);
  const [selectedSkaterId, setSelectedSkaterId] = useState<string | null>(null);

  const skaterSignature = JSON.stringify(skaters
    .map((skater, index) => [orbitalId(skater, index), skater.name, skater.photo])
    .sort(([firstId], [secondId]) => String(firstId).localeCompare(String(secondId))));
  const [orbitalSnapshot, setOrbitalSnapshot] = useState(() => ({
    signature: skaterSignature,
    skaters: skaters.map((skater, index) => ({ id: orbitalId(skater, index), skater })),
  }));
  useEffect(() => {
    setOrbitalSnapshot((current) => current.signature === skaterSignature
      ? current
      : {
        signature: skaterSignature,
        skaters: skaters.map((skater, index) => ({ id: orbitalId(skater, index), skater })),
      });
  }, [skaters, skaterSignature]);
  const orbitalSkaters = orbitalSnapshot.skaters;
  const skatersByIdRef = useRef(new Map<string, OrbitalSkater>());
  skatersByIdRef.current = new Map(skaters.map((skater, index) => [orbitalId(skater, index), skater]));
  const products = useMemo<OrbitalProduct[]>(
    () => orbitalSkaters.map(({ id, skater }) => ({
      id,
      slug: id,
      name: skater.name || skater.username || 'Skater',
      price: null,
      imageUrl: skater.photo,
    })),
    [orbitalSkaters]
  );
  const selectedSkater = selectedSkaterId
    ? skatersByIdRef.current.get(selectedSkaterId) ?? null
    : null;
  const selectedChallengePending = Boolean(
    selectedSkater?.username && pendingUsernames.has(selectedSkater.username)
  );

  useEffect(() => {
    let cancelled = false;
    const urls = products.map((product) => product.imageUrl).filter((url): url is string => Boolean(url));

    if (urls.length === 0) {
      setImagesReady(true);
      return;
    }

    setImagesReady(false);
    void preloadAll(urls).then(() => {
      if (!cancelled) setImagesReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [products]);

  const getCanvasCoords = useCallback((event: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const initialRect = container.getBoundingClientRect();
    const engine = new OrbitalEngine({
      width: initialRect.width,
      height: initialRect.height,
      products,
      radius: 38,
      minSpeed: 18,
      maxSpeed: 42,
      separationPadding: 1.15,
    });
    const context = canvas.getContext('2d');
    if (!context) return;

    engineRef.current = engine;
    setSelectedSkaterId(null);
    lastTimeRef.current = 0;

    const resizeCanvas = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      engine.resize(rect.width, rect.height);
    };

    const render = (width: number, height: number) => {
      context.fillStyle = CANVAS_BG;
      context.fillRect(0, 0, width, height);

      context.strokeStyle = 'rgba(52, 239, 194, 0.045)';
      context.lineWidth = 1;
      for (let x = 0; x < width; x += 40) {
        context.beginPath();
        context.moveTo(x, 0);
        context.lineTo(x, height);
        context.stroke();
      }
      for (let y = 0; y < height; y += 40) {
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(width, y);
        context.stroke();
      }

      for (const skaterState of engine.getProducts()) {
        const radius = skaterState.radius * (skaterState.anchored ? 1.25 : skaterState.hovered ? 1.1 : 1);
        const currentSkater = skatersByIdRef.current.get(skaterState.id);
        const statusColor = AVAILABILITY_COLORS[currentSkater?.availability ?? 'available'];
        const image = skaterState.product.imageUrl
          ? getCachedImage(skaterState.product.imageUrl)
          : null;

        if (skaterState.anchored) {
          const pulse = 3 + (Math.sin(Date.now() / 220) + 1) * 5;
          context.save();
          context.beginPath();
          context.arc(skaterState.x, skaterState.y, radius + pulse, 0, Math.PI * 2);
          context.strokeStyle = 'rgba(255, 62, 181, 0.8)';
          context.lineWidth = 3;
          context.shadowColor = '#ff3eb5';
          context.shadowBlur = 18;
          context.stroke();
          context.restore();
        } else if (skaterState.hovered) {
          context.shadowColor = statusColor;
          context.shadowBlur = 20;
        }

        if (image) {
          context.save();
          context.beginPath();
          context.arc(skaterState.x, skaterState.y, radius, 0, Math.PI * 2);
          context.clip();
          const size = radius * 2;
          const aspect = image.naturalWidth / image.naturalHeight;
          let sx = 0;
          let sy = 0;
          let sw = image.naturalWidth;
          let sh = image.naturalHeight;
          if (aspect > 1) {
            sw = image.naturalHeight;
            sx = (image.naturalWidth - sw) / 2;
          } else {
            sh = image.naturalWidth;
            sy = (image.naturalHeight - sh) / 2;
          }
          context.drawImage(image, sx, sy, sw, sh, skaterState.x - radius, skaterState.y - radius, size, size);
          context.restore();
        } else {
          const gradient = context.createLinearGradient(
            skaterState.x - radius,
            skaterState.y - radius,
            skaterState.x + radius,
            skaterState.y + radius
          );
          gradient.addColorStop(0, skaterState.anchored ? '#ff3eb5' : '#34efc2');
          gradient.addColorStop(1, '#a855f7');
          context.fillStyle = gradient;
          context.beginPath();
          context.arc(skaterState.x, skaterState.y, radius, 0, Math.PI * 2);
          context.fill();
        }

        context.shadowBlur = 0;
        context.strokeStyle = statusColor;
        context.shadowColor = statusColor;
        context.shadowBlur = skaterState.anchored || skaterState.hovered ? 14 : 5;
        context.lineWidth = skaterState.anchored || skaterState.hovered ? 4 : 3;
        context.beginPath();
        context.arc(skaterState.x, skaterState.y, radius, 0, Math.PI * 2);
        context.stroke();
        context.shadowBlur = 0;

        if (!image) {
          context.fillStyle = '#ffffff';
          context.font = `bold ${radius * 0.6}px sans-serif`;
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillText(skaterState.product.name.charAt(0).toUpperCase(), skaterState.x, skaterState.y);
        }

        if (skaterState.anchored) {
          const skater = skatersByIdRef.current.get(skaterState.id);
          context.font = 'bold 14px sans-serif';
          context.fillStyle = '#ffffff';
          context.shadowColor = 'rgba(0, 0, 0, 0.8)';
          context.shadowBlur = 4;
          context.fillText(skaterState.product.name, skaterState.x, skaterState.y + radius + 20);
          if (skater) {
            context.font = '12px sans-serif';
            context.fillStyle = 'rgba(255, 255, 255, 0.8)';
            context.fillText(
              `~${approximateDistance(skater.distanceMeters)} m`,
              skaterState.x,
              skaterState.y + radius + 38
            );
          }
          context.shadowBlur = 0;
        }
      }

      if (!engine.getAnchored()) {
        context.fillStyle = 'rgba(52, 239, 194, 0.75)';
        context.font = 'bold 12px sans-serif';
        context.textAlign = 'center';
        context.fillText(t('selectSkaterHint'), width / 2, height - 24);
      }
    };

    resizeCanvas();
    const animate = (timestamp: number) => {
      if (engineRef.current !== engine) return;
      const deltaTime = lastTimeRef.current ? (timestamp - lastTimeRef.current) / 1000 : 0;
      lastTimeRef.current = timestamp;
      engine.update(Math.min(deltaTime, 0.05));
      render(container.clientWidth, container.clientHeight);
      animationRef.current = requestAnimationFrame(animate);
    };
    animationRef.current = requestAnimationFrame(animate);

    const resizeObserver = new ResizeObserver(resizeCanvas);
    resizeObserver.observe(container);

    return () => {
      if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
      resizeObserver.disconnect();
      engineRef.current = null;
    };
  }, [products, t]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && selectedSkaterId) {
        engineRef.current?.releaseAnchored();
        setSelectedSkaterId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedSkaterId]);

  const handleMouseMove = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = getCanvasCoords(event);
    engineRef.current?.handleHover(x, y);
  };

  const handleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = getCanvasCoords(event);
    const selected = engineRef.current?.handleClick(x, y) ?? null;
    setSelectedSkaterId(selected?.id ?? null);
  };

  const closePanel = () => {
    engineRef.current?.releaseAnchored();
    setSelectedSkaterId(null);
  };

  return (
    <div className="relative h-full min-h-[480px] w-full">
      <div
        ref={containerRef}
        className="absolute inset-0 overflow-hidden border border-cyan-500/30"
      >
        <canvas
          ref={canvasRef}
          aria-label={t('skatersCanvasAria')}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => engineRef.current?.handleHover(-9999, -9999)}
          onClick={handleClick}
          className="block cursor-pointer"
        />
        {!imagesReady && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70 backdrop-blur-sm">
            <div className="text-center">
              <div className="mx-auto mb-3 h-12 w-12 animate-spin rounded-full border-4 border-cyan-400 border-t-transparent" />
              <p className="text-sm font-bold uppercase tracking-wider text-cyan-400">{t('loadingSkaterImages')}</p>
            </div>
          </div>
        )}
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 p-4 md:p-6">
        <div className="pointer-events-auto rounded-xl border border-cyan-800/70 bg-neutral-950/85 px-4 py-3 shadow-lg backdrop-blur-sm">
          <p className="text-sm font-black uppercase tracking-wider text-white">{t('canvasTitle')}</p>
          <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-cyan-200">
            {skaters.length} {t('nearbySkaters')} · {t('canvasRadius')}
          </p>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[9px] font-bold uppercase tracking-wider text-neutral-300">
            <AvailabilityLegendItem color="bg-green-500" label={t('availabilityAvailable')} />
            <AvailabilityLegendItem color="bg-amber-400" label={t('availabilityPending')} />
            <AvailabilityLegendItem color="bg-red-500" label={t('availabilityOccupied')} />
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          aria-label={t('refreshNearby')}
          className="pointer-events-auto inline-flex items-center gap-2 rounded-xl border border-cyan-800/70 bg-neutral-950/85 px-4 py-3 text-xs font-black uppercase tracking-wider text-cyan-100 shadow-lg backdrop-blur-sm transition-colors hover:border-cyan-400 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          <MdRefresh className={isRefreshing ? 'animate-spin' : ''} />
          <span className="hidden sm:inline">{t('refreshNearby')}</span>
        </button>
      </div>

      {notice && (
        <p
          role={notice.isError ? 'alert' : 'status'}
          className={`absolute left-1/2 top-20 z-20 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 rounded-xl border px-4 py-3 text-center text-sm font-semibold shadow-lg backdrop-blur-sm ${
            notice.isError
              ? 'border-red-700 bg-red-950/95 text-red-200'
              : 'border-green-700 bg-green-950/95 text-green-200'
          }`}
        >
          {notice.message}
        </p>
      )}

      {canvasError && (
        <p
          role="alert"
          className="absolute left-1/2 top-1/2 z-10 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-amber-700 bg-neutral-950/95 p-5 text-center text-sm text-amber-100 shadow-xl"
        >
          {canvasError}
        </p>
      )}

      {!canvasError && isRefreshing && skaters.length === 0 && (
        <p className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-neutral-700 bg-neutral-950/90 px-5 py-3 text-sm text-neutral-300 shadow-lg">
          {t('loadingNearby')}
        </p>
      )}

      {!canvasError && !isRefreshing && skaters.length === 0 && (
        <p className="absolute left-1/2 top-1/2 z-10 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-dashed border-neutral-700 bg-neutral-950/90 p-5 text-center text-sm text-neutral-300 shadow-lg">
          {t('noNearbyUsers')}
        </p>
      )}

      {selectedSkater && (
        <div className="absolute bottom-4 left-1/2 z-10 max-h-[48%] w-[90%] max-w-md -translate-x-1/2 overflow-y-auto rounded-2xl border-2 border-pink-500 bg-neutral-900/95 p-5 shadow-2xl shadow-pink-500/20 backdrop-blur-md">
          <button
            type="button"
            onClick={closePanel}
            aria-label={t('closeSkaterPanel')}
            className="absolute right-3 top-3 text-2xl font-bold text-neutral-400 hover:text-white"
          >
            <MdClose />
          </button>
          <div className="flex items-center gap-3 pr-8">
            <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-cyan-400 bg-neutral-800 text-lg font-black text-cyan-200">
              {selectedSkater.photo ? (
                <img src={selectedSkater.photo} alt="" className="h-full w-full object-cover" />
              ) : (
                (selectedSkater.name || selectedSkater.username || 'S').charAt(0).toUpperCase()
              )}
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-lg font-black uppercase tracking-wide text-white">
                {selectedSkater.name || selectedSkater.username}
              </h3>
              <p className="truncate text-xs text-neutral-400">@{selectedSkater.username}</p>
            </div>
          </div>
          <p className="mt-4 flex items-center gap-2 text-sm text-cyan-200">
            <MdLocationOn /> ~{approximateDistance(selectedSkater.distanceMeters)} m
          </p>
          <button
            type="button"
            onClick={() => void onChallenge(selectedSkater)}
            disabled={saving || selectedChallengePending || !selectedSkater.username}
            className={`mt-4 w-full rounded-lg px-4 py-3 text-xs font-black uppercase text-white transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
              selectedChallengePending ? 'bg-amber-900 text-amber-100' : 'bg-cyan-600 hover:bg-cyan-700'
            }`}
          >
            {selectedChallengePending ? t('challengePending') : saving ? t('sending') : t('challenge')}
          </button>
        </div>
      )}
    </div>
  );
}

function AvailabilityLegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-2 w-2 rounded-full ${color}`} aria-hidden="true" />
      {label}
    </span>
  );
}

function orbitalId(skater: OrbitalSkater, index: number) {
  return skater.username || `skater-${index}`;
}

function approximateDistance(distanceMeters: number) {
  return Math.max(10, Math.round(distanceMeters / 10) * 10);
}
