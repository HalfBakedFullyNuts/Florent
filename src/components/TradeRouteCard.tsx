"use client";

import React from 'react';
import { ArrowRight, X } from 'lucide-react';
import {
  getTradeRouteStatus,
  type TradeCargo,
  type TradeRoute,
  type TradeRouteStatus,
} from '../lib/game/tradeRoutes';

interface TradeRouteCardProps {
  route: TradeRoute;
  viewTurn: number;
  sourceName: string;
  destName: string;
  onCancel: (routeId: string) => void;
  onTurnClick?: (turn: number) => void;
}

const SHIP_LABELS: Record<string, string> = {
  freighter: 'Freighter',
  merchant: 'Merchant',
  trader: 'Trader',
};

const STATUS_LABELS: Record<TradeRouteStatus, string> = {
  scheduled: 'Scheduled',
  in_transit: 'In transit',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

const STATUS_CLASSES: Record<TradeRouteStatus, string> = {
  scheduled: 'border-filament bg-veil text-ink-2',
  in_transit: 'border-oiii/50 bg-oiii/10 text-oiii',
  delivered: 'border-res-food/50 bg-res-food/10 text-res-food',
  cancelled: 'border-filament bg-void text-ink-3',
};

function formatCargo(cargo: TradeCargo): string {
  const parts: string[] = [];
  if (cargo.metal > 0) parts.push(`${cargo.metal.toLocaleString()} metal`);
  if (cargo.mineral > 0) parts.push(`${cargo.mineral.toLocaleString()} mineral`);
  if (cargo.food > 0) parts.push(`${cargo.food.toLocaleString()} food`);
  if (cargo.energy > 0) parts.push(`${cargo.energy.toLocaleString()} energy`);
  return parts.join(', ');
}

/** Single cargo ship trade route row with turn jumps and cancel action. */
export function TradeRouteCard({
  route,
  viewTurn,
  sourceName,
  destName,
  onCancel,
  onTurnClick,
}: TradeRouteCardProps) {
  const status = getTradeRouteStatus(route, viewTurn);
  const canCancel = status === 'scheduled';

  return (
    <div
      className={`well flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs ${
        route.cancelled ? 'opacity-60' : ''
      }`}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
          <span>{sourceName}</span>
          <ArrowRight className="h-3.5 w-3.5 text-ink-3" aria-hidden="true" />
          <span>{destName}</span>
          <span className="font-normal text-ink-2">· {SHIP_LABELS[route.shipId] ?? route.shipId}</span>
        </div>

        <div className="text-ink-2">{formatCargo(route.cargo)}</div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-ink-3">
          <button
            type="button"
            className="text-ink-2 hover:text-oiii hover:underline"
            onClick={() => onTurnClick?.(route.departureTurn)}
            title="Jump to departure turn"
          >
            T{route.departureTurn}
          </button>
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
          <button
            type="button"
            className="text-ink-2 hover:text-oiii hover:underline"
            onClick={() => onTurnClick?.(route.arrivalTurn)}
            title="Jump to arrival turn"
          >
            T{route.arrivalTurn}
          </button>
          <span>({route.travelTicks}t one-way)</span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span
          className={`rounded-ctl border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${STATUS_CLASSES[status]}`}
        >
          {STATUS_LABELS[status]}
        </span>
        {canCancel && (
          <button
            type="button"
            onClick={() => onCancel(route.id)}
            className="btn btn-danger btn-sm btn-icon"
            aria-label={`Cancel route from ${sourceName} to ${destName}`}
            title="Cancel route (before departure)"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
