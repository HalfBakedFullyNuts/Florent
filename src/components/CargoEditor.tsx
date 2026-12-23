"use client";

import React, { useId } from 'react';
import type { CargoCapacity, TradeCargo } from '../lib/game/tradeRoutes';

interface CargoEditorProps {
  cargo: TradeCargo;
  capacity: CargoCapacity;
  onChange: (cargo: TradeCargo) => void;
}

const CARGO_RESOURCES: ReadonlyArray<{
  key: keyof TradeCargo;
  label: string;
  colorClass: string;
}> = [
  { key: 'metal', label: 'Metal', colorClass: 'text-res-metal' },
  { key: 'mineral', label: 'Mineral', colorClass: 'text-res-mineral' },
  { key: 'food', label: 'Food', colorClass: 'text-res-food' },
  { key: 'energy', label: 'Energy', colorClass: 'text-res-energy' },
];

/** Cargo inputs with per-resource limits and shared food+energy pool bar. */
export function CargoEditor({ cargo, capacity, onChange }: CargoEditorProps) {
  const idPrefix = useId();
  const sharedUsed = cargo.food + cargo.energy;
  const sharedOver = sharedUsed > capacity.shared_pool;
  const sharedPct = Math.min(100, Math.round((sharedUsed / capacity.shared_pool) * 100));

  function handleChange(key: keyof TradeCargo, raw: string) {
    const val = Math.max(0, parseInt(raw, 10) || 0);
    onChange({ ...cargo, [key]: val });
  }

  function getLimit(key: keyof TradeCargo): number {
    if (key === 'metal') return capacity.metal;
    if (key === 'mineral') return capacity.mineral;
    return capacity.shared_pool;
  }

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {CARGO_RESOURCES.map(({ key, label, colorClass }) => {
          const limit = getLimit(key);
          const pct = Math.min(100, Math.round((cargo[key] / limit) * 100));
          const over = cargo[key] > limit;
          const inputId = `${idPrefix}-${key}`;

          return (
            <div key={key} className="space-y-1">
              <div className="flex items-center gap-2">
                <label htmlFor={inputId} className={`w-16 text-xs font-semibold ${colorClass}`}>
                  {label}
                </label>
                <input
                  id={inputId}
                  type="number"
                  min={0}
                  max={limit}
                  step={1000}
                  value={cargo[key] || ''}
                  placeholder="0"
                  onChange={(e) => handleChange(key, e.target.value)}
                  onFocus={(e) => e.target.select()}
                  className={`field field-sm w-28 text-right font-mono ${over ? 'border-danger!' : ''}`}
                />
                <span className="text-xs text-ink-3">/ {limit.toLocaleString()}</span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded bg-filament">
                <div
                  className={`h-full rounded transition-all ${over ? 'bg-danger' : 'bg-oiii'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs text-ink-2">
        <span>Shared pool (food + energy)</span>
        <span className={`font-mono ${sharedOver ? 'font-semibold text-danger' : 'text-ink'}`}>
          {sharedUsed.toLocaleString()} / {capacity.shared_pool.toLocaleString()} ({sharedPct}%)
        </span>
      </div>
    </div>
  );
}
