"use client";

import React, { useState, useEffect, useId, useMemo, useCallback } from 'react';
import { AlertTriangle, ArrowRight, Package, Send } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { RESOURCE_META, formatThousands } from '@/components/ui/resources';
import { DEFAULT_TRAVEL_TICKS, MIN_TRAVEL_TICKS } from '../lib/constants/travel';
import {
  TRANSPORT_CARGO_KEYS,
  type TransportCargo,
  type TransportCargoKey,
  type TransportShipId,
  createEmptyTransportCargo,
  getTotalTransportCargo,
  getTransportCapacity,
} from '../lib/constants/transport';
import type { PlanetTransferInput } from '../lib/game/gameState';

export interface TransportSourceInfo {
  index: number;
  name: string;
  departureTurn: number;
  availableShips: number;
  stocks: {
    metal: number;
    mineral: number;
    food: number;
    energy: number;
  };
  workersIdle: number;
  soldiers: number;
  scientists: number;
}

export interface TransportDestinationOption {
  index: number;
  label: string;
  name: string;
  startTurn: number;
}

interface TransportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (input: PlanetTransferInput) => boolean | void;
  shipId: TransportShipId;
  shipName: string;
  source: TransportSourceInfo;
  destinations: TransportDestinationOption[];
}

const CARGO_LABELS: Record<TransportCargoKey, { label: string; colorClass: string; hint?: string }> = {
  metal: { label: 'Metal', colorClass: RESOURCE_META.metal.text },
  mineral: { label: 'Mineral', colorClass: RESOURCE_META.mineral.text },
  food: { label: 'Food', colorClass: RESOURCE_META.food.text },
  energy: { label: 'Energy', colorClass: RESOURCE_META.energy.text },
  workers: { label: 'Workers', colorClass: RESOURCE_META.workers.text, hint: 'idle' },
  soldiers: { label: 'Soldiers', colorClass: RESOURCE_META.soldiers.text },
  scientists: { label: 'Scientists', colorClass: RESOURCE_META.scientists.text },
};

function getAvailableByCargoKey(source: TransportSourceInfo): TransportCargo {
  return {
    metal: Math.max(0, Math.floor(source.stocks.metal)),
    mineral: Math.max(0, Math.floor(source.stocks.mineral)),
    food: Math.max(0, Math.floor(source.stocks.food)),
    energy: Math.max(0, Math.floor(source.stocks.energy)),
    workers: Math.max(0, Math.floor(source.workersIdle)),
    soldiers: Math.max(0, Math.floor(source.soldiers)),
    scientists: Math.max(0, Math.floor(source.scientists)),
  };
}

export function TransportModal({
  isOpen,
  onClose,
  onSubmit,
  shipId,
  shipName,
  source,
  destinations,
}: TransportModalProps) {
  const idPrefix = useId();
  const [destIndex, setDestIndex] = useState<number>(destinations[0]?.index ?? -1);
  const [shipCount, setShipCount] = useState<number>(1);
  const [travelTicks, setTravelTicks] = useState<number>(DEFAULT_TRAVEL_TICKS);
  const [cargo, setCargo] = useState<TransportCargo>(() => createEmptyTransportCargo());

  useEffect(() => {
    if (!isOpen) return;
    setDestIndex(destinations[0]?.index ?? -1);
    setShipCount(1);
    setTravelTicks(DEFAULT_TRAVEL_TICKS);
    setCargo(createEmptyTransportCargo());
  }, [isOpen, shipId, source.index, source.departureTurn, destinations]);

  const clampedShips = Math.max(1, Math.min(source.availableShips, Math.floor(shipCount) || 1));
  const validTravel = Math.max(MIN_TRAVEL_TICKS, Math.floor(travelTicks) || MIN_TRAVEL_TICKS);
  const arrivalTurn = source.departureTurn + validTravel;
  const selectedDest = destinations.find((d) => d.index === destIndex) ?? destinations[0];

  const capacity = useMemo(
    () => getTransportCapacity(shipId, clampedShips),
    [shipId, clampedShips],
  );
  const available = useMemo(() => getAvailableByCargoKey(source), [source]);

  const maxLoadByKey = useMemo(() => {
    const limits = createEmptyTransportCargo();
    for (const key of TRANSPORT_CARGO_KEYS) {
      limits[key] = Math.min(capacity[key], available[key]);
    }
    return limits;
  }, [capacity, available]);

  const clampedCargo = useMemo(() => {
    const next = createEmptyTransportCargo();
    for (const key of TRANSPORT_CARGO_KEYS) {
      next[key] = Math.max(0, Math.min(maxLoadByKey[key], Math.floor(cargo[key]) || 0));
    }
    return next;
  }, [cargo, maxLoadByKey]);

  const totalLoaded = getTotalTransportCargo(clampedCargo);
  const arrivesTooEarly = selectedDest !== undefined && arrivalTurn < selectedDest.startTurn;
  const minTicksForDest = selectedDest
    ? Math.max(MIN_TRAVEL_TICKS, selectedDest.startTurn - source.departureTurn)
    : MIN_TRAVEL_TICKS;
  const canSubmit = Boolean(selectedDest) && !arrivesTooEarly && source.availableShips >= 1;

  const updateCargoField = useCallback((key: TransportCargoKey, raw: string) => {
    const parsed = parseInt(raw, 10);
    setCargo((prev) => ({
      ...prev,
      [key]: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
    }));
  }, []);

  const handleLoadMaxField = useCallback(
    (key: TransportCargoKey) => {
      setCargo((prev) => ({ ...prev, [key]: maxLoadByKey[key] }));
    },
    [maxLoadByKey],
  );

  const handleLoadAllMax = useCallback(() => {
    setCargo({ ...maxLoadByKey });
  }, [maxLoadByKey]);

  const handleClearCargo = useCallback(() => {
    setCargo(createEmptyTransportCargo());
  }, []);

  const handleConfirm = useCallback(() => {
    if (!selectedDest || !canSubmit) return;
    const ok = onSubmit({
      sourcePlanetIndex: source.index,
      destPlanetIndex: selectedDest.index,
      shipId,
      shipCount: clampedShips,
      departureTurn: source.departureTurn,
      travelTicks: validTravel,
      cargo: clampedCargo,
    });
    if (ok !== false) onClose();
  }, [selectedDest, canSubmit, onSubmit, source.index, source.departureTurn, shipId, clampedShips, validTravel, clampedCargo, onClose]);

  if (!isOpen) return null;

  return (
    <Modal
      onClose={onClose}
      eyebrow="Transport mission"
      title={`Load ${shipName}`}
      titleId="transport-modal-title"
      description={`Load resources and colonists on ${source.name} at T${source.departureTurn}, or leave cargo empty to relocate ships.`}
      icon={<Package className="h-5 w-5" />}
      widthClass="max-w-2xl"
      footer={
        <>
          <button type="button" onClick={onClose} className="btn btn-secondary">
            Cancel
          </button>
          <button type="button" onClick={handleConfirm} disabled={!canSubmit} className="btn btn-primary">
            <Send aria-hidden="true" />
            Send transport
          </button>
        </>
      }
    >
      <section className="mb-5 border-b border-filament pb-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor={`${idPrefix}-dest`} className="eyebrow mb-1.5 block">Destination</label>
            <select
              id={`${idPrefix}-dest`}
              value={selectedDest?.index ?? ''}
              onChange={(e) => setDestIndex(parseInt(e.target.value, 10))}
              className="field"
            >
              {destinations.map((dest) => (
                <option key={dest.index} value={dest.index}>
                  {dest.label} · {dest.name} (T{dest.startTurn})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={`${idPrefix}-ships`} className="eyebrow mb-1.5 block">
              Ships (max {source.availableShips})
            </label>
            <input
              id={`${idPrefix}-ships`}
              type="number"
              min={1}
              max={source.availableShips}
              value={shipCount}
              onChange={(e) => setShipCount(Math.max(1, Math.min(source.availableShips, parseInt(e.target.value, 10) || 1)))}
              onFocus={(e) => e.target.select()}
              className="field"
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-ticks`} className="eyebrow mb-1.5 block">Travel time (ticks)</label>
            <input
              id={`${idPrefix}-ticks`}
              type="number"
              min={MIN_TRAVEL_TICKS}
              value={travelTicks}
              onChange={(e) => setTravelTicks(parseInt(e.target.value, 10) || MIN_TRAVEL_TICKS)}
              onFocus={(e) => e.target.select()}
              className="field"
            />
          </div>
        </div>

        <div className="well mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-2.5 text-sm">
          <span className="font-semibold text-ink">
            {source.name} · T{source.departureTurn}
          </span>
          <ArrowRight className="h-4 w-4 text-ink-3" aria-hidden="true" />
          <span className="font-semibold text-oiii">
            {selectedDest ? `${selectedDest.name} · T${arrivalTurn}` : `T${arrivalTurn}`}
          </span>
          <span className="text-xs text-ink-3">
            ({clampedShips}× {shipName} {totalLoaded > 0 ? 'moves to destination and unloads' : 'relocates empty to destination'})
          </span>
        </div>

        {arrivesTooEarly && selectedDest && (
          <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-danger">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {selectedDest.name} starts on T{selectedDest.startTurn}. Enter at least {minTicksForDest} tick{minTicksForDest === 1 ? '' : 's'}.
          </p>
        )}
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="panel-title">Cargo to load</h3>
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleLoadAllMax} className="btn btn-secondary btn-sm">
              Fill max
            </button>
            <button type="button" onClick={handleClearCargo} className="btn btn-ghost btn-sm">
              Clear
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {TRANSPORT_CARGO_KEYS.map((key) => {
            const meta = CARGO_LABELS[key];
            const maxVal = maxLoadByKey[key];
            return (
              <div key={key} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 border-b border-filament/50 pb-2 last:border-0 last:pb-0">
                <div className="min-w-0">
                  <label htmlFor={`${idPrefix}-cargo-${key}`} className={`text-sm font-semibold ${meta.colorClass}`}>
                    {meta.label}
                  </label>
                  <div className="text-xs text-ink-3">
                    Cap {formatThousands(capacity[key])} · Avail {formatThousands(available[key])}
                    {meta.hint ? ` ${meta.hint}` : ''}
                  </div>
                </div>
                <input
                  id={`${idPrefix}-cargo-${key}`}
                  type="number"
                  min={0}
                  max={maxVal}
                  value={clampedCargo[key]}
                  disabled={maxVal === 0}
                  onChange={(e) => updateCargoField(key, e.target.value)}
                  onFocus={(e) => e.target.select()}
                  className="field field-sm w-28 text-right"
                />
                <button
                  type="button"
                  disabled={maxVal === 0}
                  onClick={() => handleLoadMaxField(key)}
                  className="btn btn-ghost btn-sm"
                >
                  Max
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </Modal>
  );
}
