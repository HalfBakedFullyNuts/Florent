"use client";

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Package, Plus } from 'lucide-react';
import type { CreateTradeRouteParams, GameState } from '../lib/game/gameState';
import { TradeRouteCard } from './TradeRouteCard';
import { TradeRouteForm } from './TradeRouteForm';

interface TradePanelProps {
  gameState: GameState;
  viewTurn: number;
  isOpen: boolean;
  onToggle: () => void;
  onCreateRoute: (params: CreateTradeRouteParams) => void;
  onCancelRoute: (routeId: string) => void;
  onTurnClick?: (turn: number) => void;
}

/** Collapsible inter-planetary cargo trade panel for the current planet. */
export function TradePanel({
  gameState,
  viewTurn,
  isOpen,
  onToggle,
  onCreateRoute,
  onCancelRoute,
  onTurnClick,
}: TradePanelProps) {
  const [showForm, setShowForm] = useState(false);

  const planets = Array.from(gameState.planets.values());
  const currentPlanetId = gameState.currentPlanetId;
  const relevantRoutes = gameState.tradeRoutes.filter(
    (route) => route.sourcePlanetId === currentPlanetId || route.destinationPlanetId === currentPlanetId,
  );
  const activeRoutes = relevantRoutes.filter((route) => !route.cancelled);
  const cancelledRoutes = relevantRoutes.filter((route) => route.cancelled);

  function getPlanetName(id: string): string {
    const idx = planets.findIndex((planet) => planet.id === id);
    const planet = planets[idx];
    return planet ? `P${idx + 1} ${planet.name}` : id;
  }

  function handleCreate(params: CreateTradeRouteParams) {
    onCreateRoute(params);
    setShowForm(false);
  }

  return (
    <section className="panel">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-semibold text-ink transition-colors hover:text-oiii"
      >
        <Package className="h-4 w-4 text-ink-3" aria-hidden="true" />
        <span>Trade Routes</span>
        {activeRoutes.length > 0 && (
          <span className="rounded-full border border-oiii/40 bg-oiii/10 px-2 py-0.5 font-mono text-xs text-oiii">
            {activeRoutes.length}
          </span>
        )}
        <span className="ml-auto text-ink-3" aria-hidden="true">
          {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>

      {isOpen && (
        <div className="space-y-3 border-t border-filament px-4 pb-4 pt-3">
          {planets.length < 2 ? (
            <p className="text-xs text-ink-3">
              Trade routes require at least 2 planets. Add a colony to send cargo between planets.
            </p>
          ) : (
            <>
              {activeRoutes.length > 0 && (
                <div className="space-y-2">
                  {activeRoutes.map((route) => (
                    <TradeRouteCard
                      key={route.id}
                      route={route}
                      viewTurn={viewTurn}
                      sourceName={getPlanetName(route.sourcePlanetId)}
                      destName={getPlanetName(route.destinationPlanetId)}
                      onCancel={onCancelRoute}
                      onTurnClick={onTurnClick}
                    />
                  ))}
                </div>
              )}

              {activeRoutes.length === 0 && !showForm && (
                <p className="text-xs text-ink-3">No cargo routes involving this planet yet.</p>
              )}

              {showForm ? (
                <TradeRouteForm
                  gameState={gameState}
                  viewTurn={viewTurn}
                  defaultSourcePlanetId={currentPlanetId}
                  onSubmit={handleCreate}
                  onCancel={() => setShowForm(false)}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setShowForm(true)}
                  className="btn btn-secondary btn-sm"
                >
                  <Plus aria-hidden="true" />
                  New trade route
                </button>
              )}

              {cancelledRoutes.length > 0 && (
                <details className="pt-1 text-xs text-ink-3">
                  <summary className="cursor-pointer hover:text-ink-2">
                    Cancelled routes ({cancelledRoutes.length})
                  </summary>
                  <div className="mt-2 space-y-2">
                    {cancelledRoutes.map((route) => (
                      <TradeRouteCard
                        key={route.id}
                        route={route}
                        viewTurn={viewTurn}
                        sourceName={getPlanetName(route.sourcePlanetId)}
                        destName={getPlanetName(route.destinationPlanetId)}
                        onCancel={onCancelRoute}
                        onTurnClick={onTurnClick}
                      />
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
