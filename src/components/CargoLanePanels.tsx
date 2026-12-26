"use client";

import React from 'react';
import { ArrowDownLeft, ArrowUpRight, Package, Send, X } from 'lucide-react';
import { ItemIcon } from './ui/ItemIcon';
import { formatWithK } from './ui/resources';
import {
  TRANSPORT_SHIP_CAPACITIES,
  TRANSPORT_SHIP_IDS,
  type TransportShipId,
} from '../lib/constants/transport';
import type { PlanetTransferDisplay } from './PlanetDashboard';

export interface CargoCatalogPanelProps {
  ships: Record<string, number>;
  defs: Record<string, { name?: string }>;
  currentTurn: number;
  canTransport: boolean;
  onTransport: (shipId: TransportShipId) => void;
}

export interface CargoQueuePanelProps {
  transfers: PlanetTransferDisplay[];
  currentTurn: number;
  onTurnClick?: (turn: number) => void;
  onCancelTransfer: (transferId: string) => void;
}

function formatShipCapacitySummary(shipId: TransportShipId): string {
  const cap = TRANSPORT_SHIP_CAPACITIES[shipId];
  return `${formatWithK(cap.metal)} M · ${formatWithK(cap.mineral)} Min · ${formatWithK(cap.food)} F/E/Pop`;
}

function getTransferStatus(tr: PlanetTransferDisplay, currentTurn: number): 'completed' | 'active' | 'pending' {
  if (tr.arrivalTurn <= currentTurn) return 'completed';
  if (tr.departureTurn <= currentTurn) return 'active';
  return 'pending';
}

const STATUS_LABEL: Record<'completed' | 'active' | 'pending', string> = {
  completed: 'Arrived',
  active: 'In transit',
  pending: 'Scheduled',
};

/** Left workbench panel when the Cargo lane is selected: launch loaded or empty transport missions. */
export const CargoCatalogPanel = React.memo(function CargoCatalogPanel({
  ships,
  defs,
  currentTurn,
  canTransport,
  onTransport,
}: CargoCatalogPanelProps) {
  const totalAvailable = TRANSPORT_SHIP_IDS.reduce((sum, id) => sum + (ships[id] ?? 0), 0);

  return (
    <section className="panel flex flex-col overflow-hidden" aria-label="Transport ships">
      <header className="panel-head">
        <Package aria-hidden="true" className="h-4 w-4 text-ink-3" />
        <h2 className="panel-title">Transport ships</h2>
        <span className="ml-auto text-xs text-ink-3">At T{currentTurn}</span>
      </header>

      <div className="space-y-2 p-3">
        {!canTransport && (
          <div className="callout border-l-caution text-xs text-ink-2">
            Claim or invade another planet first to transfer cargo or relocate ships.
          </div>
        )}

        <ul className="divide-y divide-filament/60">
          {TRANSPORT_SHIP_IDS.map((shipId) => {
            const count = ships[shipId] ?? 0;
            const shipName = defs[shipId]?.name ?? shipId;
            const disabled = !canTransport || count < 1;

            return (
              <li key={shipId} className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1">
                <div className="flex min-w-0 items-center gap-2.5">
                  <ItemIcon itemId={shipId} size={22} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                      <span className="truncate">{shipName}</span>
                      <span className={count > 0 ? 'chip text-ink' : 'chip text-ink-3'}>×{count}</span>
                    </div>
                    <div className="truncate text-xs text-ink-3">
                      Cap/ship: {formatShipCapacitySummary(shipId)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onTransport(shipId)}
                  aria-label={`Send ${shipName}`}
                  title={
                    !canTransport
                      ? 'Need at least two planets to send a transport'
                      : count < 1
                        ? `No ${shipName} available on this planet at T${currentTurn}`
                        : `Load cargo or move ${shipName} empty to another planet`
                  }
                  className="btn btn-secondary btn-sm shrink-0"
                >
                  <Send aria-hidden="true" className="h-3.5! w-3.5!" />
                  Load / Move
                </button>
              </li>
            );
          })}
        </ul>

        {canTransport && totalAvailable === 0 && (
          <p className="pt-1 text-xs text-ink-3">
            No transport ships on this planet at T{currentTurn}. Build a Freighter, Merchant, or Trader — or move to a turn when one is docked here.
          </p>
        )}
      </div>
    </section>
  );
});

/** Right workbench panel when the Cargo lane is selected: scheduled departures and arrivals for this planet. */
export const CargoQueuePanel = React.memo(function CargoQueuePanel({
  transfers,
  currentTurn,
  onTurnClick,
  onCancelTransfer,
}: CargoQueuePanelProps) {
  return (
    <section className="panel flex flex-col overflow-hidden" aria-label="Cargo actions">
      <header className="panel-head">
        <Package aria-hidden="true" className="h-4 w-4 text-ink-3" />
        <h2 className="panel-title">Cargo</h2>
        <span className="chip">{transfers.length}</span>
        <span className="ml-auto text-xs text-ink-3">Departures &amp; arrivals</span>
      </header>

      {transfers.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-ink-3">
          No cargo or ship moves scheduled for this planet yet. Pick a transport ship on the left to send cargo or relocate empty ships.
        </div>
      ) : (
        <ul className="scroll-nebula max-h-[34rem] divide-y divide-filament/60 overflow-y-auto">
          {transfers.map((tr) => {
            const status = getTransferStatus(tr, currentTurn);
            const rowBorder = tr.warning
              ? 'border-l-danger bg-danger/5'
              : status === 'active'
                ? 'border-l-halpha bg-halpha-deep'
                : 'border-l-transparent';

            return (
              <li
                key={tr.id}
                className={`flex items-start justify-between gap-3 border-l-2 px-3 py-2.5 text-sm ${rowBorder}`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        tr.direction === 'out' ? 'text-res-energy' : 'text-oiii'
                      }`}
                    >
                      {tr.direction === 'out' ? (
                        <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                      ) : (
                        <ArrowDownLeft aria-hidden="true" className="h-3.5 w-3.5" />
                      )}
                      {tr.direction === 'out' ? `To ${tr.peerName}` : `From ${tr.peerName}`}
                    </span>

                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
                      {tr.shipId && <ItemIcon itemId={tr.shipId} size={15} />}
                      {tr.shipCount}× {tr.shipName}
                    </span>

                    <span
                      className={`chip h-5 px-1.5 text-[11px] ${
                        status === 'active'
                          ? 'text-halpha-soft'
                          : status === 'completed'
                            ? 'text-ink-3'
                            : 'text-ink-2'
                      }`}
                    >
                      {STATUS_LABEL[status]}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-2">
                    <span className={status === 'completed' ? 'text-ink-3' : 'text-ink-2'}>
                      {tr.cargoSummary || 'Empty'}
                    </span>
                    <span aria-hidden="true" className="text-ink-3">·</span>
                    {onTurnClick ? (
                      <span className="inline-flex items-center gap-1 text-ink-3">
                        <button
                          type="button"
                          onClick={() => onTurnClick(tr.departureTurn)}
                          className="rounded-sm font-semibold text-halpha-soft hover:underline"
                          title={`Jump to departure turn T${tr.departureTurn}`}
                        >
                          T{tr.departureTurn}
                        </button>
                        <span aria-hidden="true">→</span>
                        <button
                          type="button"
                          onClick={() => onTurnClick(tr.arrivalTurn)}
                          className="rounded-sm font-semibold text-oiii hover:underline"
                          title={`Jump to arrival turn T${tr.arrivalTurn}`}
                        >
                          T{tr.arrivalTurn}
                        </button>
                      </span>
                    ) : (
                      <span className="text-ink-3">
                        T{tr.departureTurn}→T{tr.arrivalTurn}
                      </span>
                    )}
                  </div>
                  {tr.warning && (
                    <p className="text-xs font-semibold text-danger">{tr.warning}</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onCancelTransfer(tr.id)}
                  aria-label={`Cancel transfer ${tr.direction === 'out' ? 'to' : 'from'} ${tr.peerName}`}
                  title="Cancel this transport mission"
                  className="btn btn-ghost btn-sm btn-icon shrink-0 text-ink-3 hover:text-danger!"
                >
                  <X aria-hidden="true" className="h-3.5! w-3.5!" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
});
