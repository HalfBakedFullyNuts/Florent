"use client";

import React, { useId, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import type { CreateTradeRouteParams, GameState } from '../lib/game/gameState';
import { validateTradeRoute } from '../lib/game/gameState';
import {
  computeArrivalTurn,
  DEFAULT_TRADE_TRAVEL_TICKS,
  getCargoCapacity,
  getDefaultTravelTicksForPair,
  MIN_TRADE_TRAVEL_TICKS,
  TIMELINE_LENGTH,
  type TradeCargo,
} from '../lib/game/tradeRoutes';
import { CargoEditor } from './CargoEditor';

interface TradeRouteFormProps {
  gameState: GameState;
  viewTurn: number;
  defaultSourcePlanetId: string;
  onSubmit: (params: CreateTradeRouteParams) => void;
  onCancel: () => void;
}

const SHIP_OPTIONS = [
  { id: 'freighter', label: 'Freighter', summary: '120k / 80k / 40k' },
  { id: 'merchant', label: 'Merchant', summary: '240k / 160k / 80k' },
  { id: 'trader', label: 'Trader', summary: '480k / 320k / 160k' },
] as const;

const EMPTY_CARGO: TradeCargo = { metal: 0, mineral: 0, food: 0, energy: 0 };

/** Inline form to schedule a cargo transfer using one-way travel ticks. */
export function TradeRouteForm({
  gameState,
  viewTurn,
  defaultSourcePlanetId,
  onSubmit,
  onCancel,
}: TradeRouteFormProps) {
  const idPrefix = useId();
  const planetIds = Array.from(gameState.planets.keys());
  const planets = Array.from(gameState.planets.values());

  const initialDestId = planetIds.find((id) => id !== defaultSourcePlanetId) ?? planetIds[0] ?? '';

  const [shipId, setShipId] = useState<string>('freighter');
  const [sourcePlanetId, setSourcePlanetId] = useState<string>(defaultSourcePlanetId);
  const [destPlanetId, setDestPlanetId] = useState<string>(initialDestId);
  const [departureTurn, setDepartureTurn] = useState<number>(Math.max(1, viewTurn));
  const [travelTicks, setTravelTicks] = useState<number>(() =>
    getDefaultTravelTicksForPair(gameState.tradeRoutes, defaultSourcePlanetId, initialDestId),
  );
  const [cargo, setCargo] = useState<TradeCargo>({ ...EMPTY_CARGO });

  const capacity = getCargoCapacity(shipId) ?? { metal: 120000, mineral: 80000, shared_pool: 40000 };
  const validTicks = Number.isInteger(travelTicks) && travelTicks >= MIN_TRADE_TRAVEL_TICKS;
  const arrivalTurn = validTicks ? computeArrivalTurn(departureTurn, travelTicks) : null;

  const destPlanet = gameState.planets.get(destPlanetId);
  const destMaxTurn = destPlanet
    ? destPlanet.startTurn + (destPlanet.timeline?.getTotalTurns() ?? TIMELINE_LENGTH) - 1
    : TIMELINE_LENGTH;

  const params: CreateTradeRouteParams = useMemo(
    () => ({
      shipId,
      sourcePlanetId,
      destinationPlanetId: destPlanetId,
      departureTurn,
      travelTicks,
      cargo,
    }),
    [shipId, sourcePlanetId, destPlanetId, departureTurn, travelTicks, cargo],
  );

  const validation = useMemo(() => validateTradeRoute(gameState, params), [gameState, params]);

  function getPlanetLabel(id: string): string {
    const idx = planets.findIndex((planet) => planet.id === id);
    const planet = planets[idx];
    return planet ? `P${idx + 1} — ${planet.name}` : id;
  }

  function handlePairChange(nextSource: string, nextDest: string) {
    setSourcePlanetId(nextSource);
    setDestPlanetId(nextDest);
    const remembered = getDefaultTravelTicksForPair(
      gameState.tradeRoutes,
      nextSource,
      nextDest,
      travelTicks || DEFAULT_TRADE_TRAVEL_TICKS,
    );
    setTravelTicks(remembered);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (validation.valid) onSubmit(params);
  }

  return (
    <form onSubmit={handleSubmit} className="well space-y-4 p-4">
      <div className="panel-title">New trade route</div>

      <div className="space-y-1.5">
        <span className="eyebrow block">Cargo ship</span>
        <div className="grid gap-2 sm:grid-cols-3">
          {SHIP_OPTIONS.map((option) => {
            const selected = shipId === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setShipId(option.id)}
                className={`rounded-ctl border bg-veil px-3 py-2 text-left transition-colors ${
                  selected ? 'border-oiii' : 'border-filament hover:border-edge'
                }`}
              >
                <span className="block text-sm font-semibold text-ink">{option.label}</span>
                <span className="block text-xs text-ink-3">{option.summary}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid items-end gap-2 sm:grid-cols-[1fr_auto_1fr]">
        <div>
          <label htmlFor={`${idPrefix}-source`} className="eyebrow mb-1 block">
            From planet
          </label>
          <select
            id={`${idPrefix}-source`}
            value={sourcePlanetId}
            onChange={(e) => handlePairChange(e.target.value, destPlanetId)}
            className="field field-sm"
          >
            {planetIds.map((id) => (
              <option key={id} value={id}>
                {getPlanetLabel(id)}
              </option>
            ))}
          </select>
        </div>
        <ArrowRight className="mx-auto hidden h-4 w-4 text-ink-3 sm:mb-1.5 sm:block" aria-hidden="true" />
        <div>
          <label htmlFor={`${idPrefix}-dest`} className="eyebrow mb-1 block">
            To planet
          </label>
          <select
            id={`${idPrefix}-dest`}
            value={destPlanetId}
            onChange={(e) => handlePairChange(sourcePlanetId, e.target.value)}
            className="field field-sm"
          >
            {planetIds.map((id) => (
              <option key={id} value={id}>
                {getPlanetLabel(id)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={`${idPrefix}-departure`} className="eyebrow mb-1 block">
            Departure turn
          </label>
          <input
            id={`${idPrefix}-departure`}
            type="number"
            min={1}
            value={departureTurn}
            onChange={(e) => setDepartureTurn(Math.max(1, parseInt(e.target.value, 10) || 1))}
            onFocus={(e) => e.target.select()}
            className="field field-sm font-mono"
          />
        </div>

        <div>
          <label htmlFor={`${idPrefix}-ticks`} className="eyebrow mb-1 block">
            Travel time (ticks, one way)
          </label>
          <input
            id={`${idPrefix}-ticks`}
            type="number"
            min={MIN_TRADE_TRAVEL_TICKS}
            value={Number.isNaN(travelTicks) ? '' : travelTicks}
            onChange={(e) => {
              const parsed = parseInt(e.target.value, 10);
              setTravelTicks(Number.isNaN(parsed) ? 0 : parsed);
            }}
            onFocus={(e) => e.target.select()}
            className="field field-sm font-mono"
          />
        </div>

        <div className="flex flex-col justify-end">
          <span className="eyebrow mb-1 block">Arrival</span>
          <div
            className={`flex h-7 items-center font-mono text-sm font-semibold ${
              arrivalTurn === null || arrivalTurn > destMaxTurn ? 'text-danger' : 'text-ink'
            }`}
          >
            {arrivalTurn === null ? '—' : `T${arrivalTurn}`}
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="eyebrow block">Cargo</span>
        <CargoEditor cargo={cargo} capacity={capacity} onChange={setCargo} />
      </div>

      {!validation.valid && validation.errors.length > 0 && (
        <div className="callout border-l-caution flex-col items-start gap-1 text-xs">
          {validation.errors.map((err, idx) => (
            <div key={idx} className="flex items-center gap-1.5 text-caution">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{err}</span>
            </div>
          ))}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="btn btn-secondary btn-sm">
          Cancel
        </button>
        <button type="submit" disabled={!validation.valid} className="btn btn-primary btn-sm">
          Send cargo
        </button>
      </div>
    </form>
  );
}
