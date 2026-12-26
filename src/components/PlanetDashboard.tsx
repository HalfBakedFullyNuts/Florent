"use client";

import React, { useMemo } from 'react';
import { AlertTriangle, ArrowRight, ExternalLink, Hammer, Package, Rocket, Swords, X } from 'lucide-react';
import type { PlanetSummary as PlanetSummaryType } from '../lib/game/selectors';
import { ManualLink } from '@/components/ui/ManualLink';
import { MANUAL_LINKS } from '../lib/constants/manualLinks';
import { ItemIcon } from '@/components/ui/ItemIcon';
import { RESOURCE_META, formatSigned, formatThousands, formatWithK } from '@/components/ui/resources';
import { STARTING_PLANET_LIMIT, STARTING_QUEUE_LENGTH } from '../lib/sim/rules/constants';
import { isTransportShipId, type TransportShipId } from '../lib/constants/transport';

export interface PlanetTransferDisplay {
  id: string;
  direction: 'out' | 'in';
  peerName: string;
  shipId?: TransportShipId;
  shipName: string;
  shipCount: number;
  departureTurn: number;
  arrivalTurn: number;
  cargoSummary: string;
  warning?: string;
}

export interface PlanetDashboardProps {
  summary: PlanetSummaryType;
  defs: Record<string, any>;
  turnsToHousingCap?: number | null;
  /** True when a building activated this turn using projected production to cover costs */
  stocksEstimated?: boolean;
  /** Called when the player clicks a building name to schedule demolition. */
  onDemolish?: (structureId: string) => void;
  /** Set of structure IDs that are safe to schedule for demolition right now. */
  demolishableIds?: ReadonlySet<string>;
  /** Stockpile-driven expansion & transport actions from the Ships panel. */
  onColonize?: () => void;
  onInvade?: () => void;
  onTransport?: (shipId: TransportShipId) => void;
  /** Non-null when planet limit blocks claiming another planet. */
  addPlanetBlockReason?: string | null;
  /** True when at least one other planet exists to receive cargo. */
  canTransport?: boolean;
  /** Transfers departing from or arriving at the currently viewed planet. */
  transfers?: PlanetTransferDisplay[];
  onCancelTransfer?: (transferId: string) => void;
  /** Jumps the timeline when a user clicks a turn badge in fleet transfers. */
  onTurnClick?: (turn: number) => void;
  /** Opens the Cargo workbench tab to manage all scheduled transfers. */
  onOpenCargo?: () => void;
}

const SHIP_SORT_ORDER: Record<string, number> = {
  outpost_ship: 0,
  invasion_ship: 1,
  freighter: 2,
  merchant: 3,
  trader: 4,
  scout: 5,
  fighter: 6,
  bomber: 7,
  frigate: 8,
  destroyer: 9,
  cruiser: 10,
  battleship: 11,
};

const STOCK_RESOURCES = ['metal', 'mineral', 'food', 'energy', 'research_points'] as const;

function titleCaseId(id: string): string {
  return id.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function signedOrBlank(value: number): string {
  return value !== 0 ? formatSigned(value) : '';
}

interface DashPanelProps {
  title: string;
  href: string;
  manualLabel: string;
  extra?: React.ReactNode;
  meta?: React.ReactNode;
  children: React.ReactNode;
}

/** One economy panel: linked title (opens the IC manual), optional meta on the right, body. */
function DashPanel({ title, href, manualLabel, extra, meta, children }: DashPanelProps) {
  return (
    <section className="panel flex min-w-0 flex-col">
      <header className="panel-head">
        <h2 className="panel-title">
          <a href={href} target="_blank" rel="noopener noreferrer" aria-label={manualLabel} className="group inline-flex items-center gap-1.5 hover:text-ink">
            {title}
            <ExternalLink aria-hidden="true" className="h-3 w-3 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
          </a>
        </h2>
        {extra}
        {meta && <div className="ml-auto text-xs font-semibold text-ink-3">{meta}</div>}
      </header>
      <div className="flex flex-1 flex-col px-4 pb-3 pt-2">{children}</div>
    </section>
  );
}

interface ShipActionConfig {
  label: string;
  title: string;
  disabled: boolean;
  accentClass: string;
  icon: React.ReactNode;
  onClick: () => void;
}

function getShipAction(
  shipId: string,
  soldiers: number,
  props: Pick<
    PlanetDashboardProps,
    'onColonize' | 'onInvade' | 'onTransport' | 'addPlanetBlockReason' | 'canTransport'
  >,
): ShipActionConfig | null {
  if (shipId === 'outpost_ship' && props.onColonize) {
    const blocked = Boolean(props.addPlanetBlockReason);
    return {
      label: 'Colonize',
      title: props.addPlanetBlockReason ?? 'Colonize a new planet from this turn',
      disabled: blocked,
      accentClass: 'text-oiii',
      icon: <Rocket aria-hidden="true" className="h-3 w-3" />,
      onClick: props.onColonize,
    };
  }
  if (shipId === 'invasion_ship' && props.onInvade) {
    const noSoldiers = soldiers < 1;
    const blocked = noSoldiers || Boolean(props.addPlanetBlockReason);
    const title = noSoldiers
      ? 'Need at least 1 soldier on this planet to invade'
      : props.addPlanetBlockReason ?? 'Invade a planet from this turn';
    return {
      label: 'Invade',
      title,
      disabled: blocked,
      accentClass: 'text-halpha-soft',
      icon: <Swords aria-hidden="true" className="h-3 w-3" />,
      onClick: props.onInvade,
    };
  }
  if (isTransportShipId(shipId) && props.onTransport) {
    const blocked = !props.canTransport;
    return {
      label: 'Load',
      title: blocked ? 'Claim another planet before transferring cargo' : 'Load cargo and colonists to send to another planet',
      disabled: blocked,
      accentClass: 'text-res-energy',
      icon: <Package aria-hidden="true" className="h-3 w-3" />,
      onClick: () => props.onTransport?.(shipId),
    };
  }
  return null;
}

export const PlanetDashboard = React.memo(function PlanetDashboard({
  summary,
  defs,
  turnsToHousingCap,
  stocksEstimated,
  onDemolish,
  demolishableIds,
  onColonize,
  onInvade,
  onTransport,
  addPlanetBlockReason,
  canTransport,
  transfers,
  onCancelTransfer,
  onTurnClick,
  onOpenCargo,
}: PlanetDashboardProps) {
  const shipsList = useMemo(() => {
    return Object.entries(summary.ships)
      .map(([shipId, count]) => ({ id: shipId, name: defs[shipId]?.name || titleCaseId(shipId), count }))
      .sort((a, b) => {
        const pa = SHIP_SORT_ORDER[a.id] ?? 99;
        const pb = SHIP_SORT_ORDER[b.id] ?? 99;
        if (pa !== pb) return pa - pb;
        return a.name.localeCompare(b.name);
      });
  }, [summary.ships, defs]);

  const structuresList = useMemo(
    () => buildStructureRows(summary, defs),
    [summary, defs],
  );

  const groundFree = Math.max(0, summary.space.groundCap - summary.space.groundUsed);
  const orbitalFree = Math.max(0, summary.space.orbitalCap - summary.space.orbitalUsed);

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.85fr)_minmax(0,1.5fr)]">
      <DashPanel title="Resources" href={MANUAL_LINKS.resources} manualLabel="IC manual: resources">
        <ResourcesTable summary={summary} stocksEstimated={stocksEstimated} />
      </DashPanel>

      <DashPanel title="Population" href={MANUAL_LINKS.colonists} manualLabel="IC manual: colonists">
        <PopulationTable summary={summary} turnsToHousingCap={turnsToHousingCap} />
      </DashPanel>

      <DashPanel
        title="Ships"
        href={MANUAL_LINKS.ships}
        manualLabel="IC manual: ships"
        extra={<ManualLink topic="travelTimes" label="IC manual: travel times" />}
      >
        {shipsList.length > 0 ? (
          <ul
            className={`scroll-nebula -mr-2 flex flex-col overflow-y-auto pr-2 ${
              transfers && transfers.length > 0 ? 'max-h-[144px]' : 'max-h-[232px]'
            }`}
          >
            {shipsList.map((ship) => {
              const action = getShipAction(ship.id, summary.population.soldiers, {
                onColonize,
                onInvade,
                onTransport,
                addPlanetBlockReason,
                canTransport,
              });
              return (
                <li key={ship.id} className="flex h-8 shrink-0 items-center justify-between border-b border-filament/60 text-sm font-semibold last:border-0">
                  {action ? (
                    <button
                      type="button"
                      onClick={action.onClick}
                      disabled={action.disabled}
                      title={action.title}
                      aria-label={`${ship.name}: ${action.label}`}
                      className="-mx-1.5 flex h-8 w-[calc(100%+0.75rem)] items-center justify-between gap-2 rounded-ctl px-1.5 text-left transition-colors hover:bg-veil disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <span className="flex min-w-0 items-center gap-2 text-ink">
                        <ItemIcon itemId={ship.id} size={18} />
                        <span className="truncate">{ship.name}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span className={`inline-flex items-center gap-1 rounded-sm border border-filament bg-void/70 px-1.5 py-0.5 text-[11px] font-semibold ${action.accentClass}`}>
                          {action.icon}
                          {action.label}
                        </span>
                        <span className="text-ink-2">×{ship.count}</span>
                      </span>
                    </button>
                  ) : (
                    <>
                      <span className="flex min-w-0 items-center gap-2 text-ink">
                        <ItemIcon itemId={ship.id} size={18} />
                        <span className="truncate">{ship.name}</span>
                      </span>
                      <span className="text-ink-2">×{ship.count}</span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-4 text-center text-sm text-ink-3">No ships</p>
        )}
        {transfers && transfers.length > 0 && (
          <TransfersCompactSection
            transfers={transfers}
            currentTurn={summary.turn}
            onTurnClick={onTurnClick}
            onCancelTransfer={onCancelTransfer}
            onOpenCargo={onOpenCargo}
          />
        )}
        <div className="mt-auto flex items-center justify-between border-t border-filament pt-2 text-sm font-semibold">
          <span className="text-ink-2">Planet limit</span>
          <span className="font-semibold text-ink">{summary.planetLimit || STARTING_PLANET_LIMIT}</span>
        </div>
        <div className="flex items-center justify-between pt-1 text-sm font-semibold">
          <span className="text-ink-2">Queue length</span>
          <span className="font-semibold text-ink">{summary.queueLength || STARTING_QUEUE_LENGTH}</span>
        </div>
      </DashPanel>

      <DashPanel
        title="Buildings"
        href={MANUAL_LINKS.structures}
        manualLabel="IC manual: structures"
        meta={<><span className={RESOURCE_META.space.text}>{groundFree} GS</span>{' · '}<span className={RESOURCE_META.space_orbital.text}>{orbitalFree} OS</span>{' free'}</>}
      >
        {structuresList.length > 0 ? (
          <BuildingsTable rows={structuresList} defs={defs} onDemolish={onDemolish} demolishableIds={demolishableIds} />
        ) : (
          <p className="py-4 text-center text-sm text-ink-3">No buildings</p>
        )}
      </DashPanel>
    </div>
  );
});

function TransfersCompactSection({
  transfers,
  currentTurn,
  onTurnClick,
  onCancelTransfer,
  onOpenCargo,
}: {
  transfers: PlanetTransferDisplay[];
  currentTurn: number;
  onTurnClick?: (turn: number) => void;
  onCancelTransfer?: (transferId: string) => void;
  onOpenCargo?: () => void;
}) {
  const activeCount = transfers.filter(
    (tr) => tr.departureTurn <= currentTurn && currentTurn < tr.arrivalTurn,
  ).length;
  const warningCount = transfers.filter((tr) => Boolean(tr.warning)).length;

  // Surface in-transit and upcoming transfers ahead of already-arrived history so the
  // bounded preview always shows what matters at the viewed turn.
  const ordered = useMemo(() => {
    const rank = (tr: PlanetTransferDisplay) => {
      if (tr.warning) return 0;
      if (tr.departureTurn <= currentTurn && currentTurn < tr.arrivalTurn) return 1;
      if (tr.departureTurn > currentTurn) return 2;
      return 3;
    };
    return [...transfers].sort(
      (a, b) => rank(a) - rank(b) || a.departureTurn - b.departureTurn,
    );
  }, [transfers, currentTurn]);

  return (
    <div className="mt-2 border-t border-filament pt-2">
      <div className="mb-1.5 flex items-center gap-1.5">
        <span className="eyebrow">Transfers</span>
        <span className="chip h-4 px-1.5 text-[11px]">{transfers.length}</span>
        {activeCount > 0 && (
          <span className="chip h-4 border-oiii/40 px-1.5 text-[11px] text-oiii">
            {activeCount} in transit
          </span>
        )}
        {warningCount > 0 && (
          <span className="chip h-4 border-danger/50 px-1.5 text-[11px] text-danger">
            {warningCount} warning{warningCount === 1 ? '' : 's'}
          </span>
        )}
        {onOpenCargo && (
          <button
            type="button"
            onClick={onOpenCargo}
            className="ml-auto inline-flex items-center gap-0.5 rounded-sm text-[11px] font-semibold text-oiii hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-oiii"
            title="Open the Cargo tab to view and manage all transfers"
          >
            Open Cargo
            <ArrowRight aria-hidden="true" className="h-3 w-3" />
          </button>
        )}
      </div>

      <ul
        aria-label="Scheduled transfers"
        className="scroll-nebula -mr-2 max-h-[104px] space-y-1 overflow-y-auto pr-2 text-xs"
      >
        {ordered.map((tr) => {
          const isInTransit = tr.departureTurn <= currentTurn && currentTurn < tr.arrivalTurn;
          const isArrived = tr.arrivalTurn <= currentTurn;
          const rowTone = tr.warning
            ? 'border-l-2 border-l-danger bg-danger/10'
            : isInTransit
              ? 'border-l-2 border-l-oiii bg-oiii/10'
              : isArrived
                ? 'bg-void/50 opacity-70'
                : 'bg-void/70';

          return (
            <li
              key={tr.id}
              className={`flex items-start justify-between gap-1.5 rounded-ctl px-2 py-1 ${rowTone}`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1 truncate font-semibold text-ink">
                  <span className="truncate">
                    {tr.direction === 'out' ? `→ ${tr.peerName}` : `← ${tr.peerName}`}
                  </span>
                  {onTurnClick ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-ink-3">
                      <button
                        type="button"
                        onClick={() => onTurnClick(tr.departureTurn)}
                        title={`Jump to departure turn T${tr.departureTurn}`}
                        className="rounded-sm font-semibold text-halpha-soft hover:underline"
                      >
                        T{tr.departureTurn}
                      </button>
                      <span aria-hidden="true">→</span>
                      <button
                        type="button"
                        onClick={() => onTurnClick(tr.arrivalTurn)}
                        title={`Jump to arrival turn T${tr.arrivalTurn}`}
                        className="rounded-sm font-semibold text-oiii hover:underline"
                      >
                        T{tr.arrivalTurn}
                      </button>
                    </span>
                  ) : (
                    <span className="shrink-0 text-ink-3">
                      T{tr.departureTurn}→T{tr.arrivalTurn}
                    </span>
                  )}
                </div>
                <div className="truncate text-ink-2">
                  {tr.shipCount}× {tr.shipName} · {tr.cargoSummary}
                </div>
                {tr.warning && (
                  <div className="mt-0.5 text-[11px] font-semibold text-danger">
                    {tr.warning}
                  </div>
                )}
              </div>
              {onCancelTransfer && (
                <button
                  type="button"
                  onClick={() => onCancelTransfer(tr.id)}
                  aria-label={`Cancel transfer to ${tr.peerName}`}
                  title="Cancel scheduled transfer"
                  className="btn btn-ghost btn-sm btn-icon h-6! w-6! shrink-0 text-ink-3 hover:text-danger!"
                >
                  <X aria-hidden="true" className="h-3! w-3!" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ResourcesTable({ summary, stocksEstimated }: { summary: PlanetSummaryType; stocksEstimated?: boolean }) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th className="text-left">Resource</th>
          <th className="text-right">Stock</th>
          <th className="text-right">Abund.</th>
          <th className="text-right">Per turn</th>
        </tr>
      </thead>
      <tbody>
        {STOCK_RESOURCES.map((id) => {
          const meta = RESOURCE_META[id];
          const output = summary.outputsPerTurn[id] ?? 0;
          return (
            <tr key={id}>
              <td className={`font-semibold ${meta.text}`}>{meta.label}</td>
              <td
                className={`text-right ${stocksEstimated ? 'cursor-help italic text-ink-2' : 'text-ink'}`}
                title={stocksEstimated ? 'A building started this turn using this turn\'s production to cover its cost. Stocks settle within the same turn.' : undefined}
              >
                {formatThousands(summary.stocks[id] ?? 0)}
              </td>
              <td className="text-right text-ink-3">{`${((summary.abundance[id] ?? 1) * 100).toFixed(0)}%`}</td>
              <td className={`text-right font-semibold ${output < 0 ? 'text-danger' : meta.text}`}>{formatSigned(output)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function PopulationTable({ summary, turnsToHousingCap }: { summary: PlanetSummaryType; turnsToHousingCap?: number | null }) {
  const plural = (n: number) => (n !== 1 ? 's' : '');
  return (
    <>
      <table className="data-table">
        <thead>
          <tr>
            <th className="text-left">Type</th>
            <th className="text-right">Count</th>
            <th className="text-right">Cap</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <WorkerGrowthTip summary={summary} turnsToHousingCap={turnsToHousingCap} />
            </td>
            <td className="text-right text-ink">{formatThousands(summary.population.workersTotal)}</td>
            <td className="text-right text-ink-3">{formatWithK(summary.housing.workerCap)}</td>
          </tr>
          <tr>
            <td className={`font-semibold ${RESOURCE_META.soldiers.text}`}>Soldiers</td>
            <td className="text-right text-ink">{formatThousands(summary.population.soldiers)}</td>
            <td className="text-right text-ink-3">{formatWithK(summary.housing.soldierCap)}</td>
          </tr>
          <tr>
            <td className={`font-semibold ${RESOURCE_META.scientists.text}`}>Scientists</td>
            <td className="text-right text-ink">{formatThousands(summary.population.scientists)}</td>
            <td className="text-right text-ink-3">{formatWithK(summary.housing.scientistCap)}</td>
          </tr>
        </tbody>
      </table>
      <div className="mt-auto space-y-1 border-t border-filament pt-2 text-sm font-semibold">
        <div className="flex justify-between text-ink-2">
          <span>Busy {formatThousands(summary.population.workersBusy)}</span>
          <span>Idle {formatThousands(summary.population.workersIdle)}</span>
        </div>
        <div className="text-res-food">{summary.growthHint}</div>
        {turnsToHousingCap != null && turnsToHousingCap <= 6 && (
          <div className="flex items-center gap-1.5 font-semibold text-caution">
            <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
            Workers reach housing cap in {turnsToHousingCap} turn{plural(turnsToHousingCap)}
          </div>
        )}
      </div>
    </>
  );
}

function WorkerGrowthTip({ summary, turnsToHousingCap }: { summary: PlanetSummaryType; turnsToHousingCap?: number | null }) {
  const detail = summary.workerGrowthDetail;
  return (
    <div className="group relative inline-block">
      <button
        type="button"
        className={`cursor-help rounded-sm font-semibold underline decoration-dotted underline-offset-2 ${RESOURCE_META.workers.text}`}
        aria-label="Worker growth details"
      >
        Workers
      </button>
      <div role="tooltip" className="pointer-events-none absolute bottom-full left-0 z-50 mb-1 hidden w-56 rounded-ctl border border-filament bg-veil-hi p-2.5 text-xs shadow-xl group-focus-within:block group-hover:block">
        {detail ? (
          <div className="space-y-1">
            <div className="font-semibold text-ink">Growth rate: {detail.ratePercent}%/turn</div>
            {detail.turnsToDouble !== null && <div className="text-ink-2">Doubles in ~{detail.turnsToDouble} turns</div>}
            {turnsToHousingCap != null && (
              <div className="text-caution">Housing cap in {turnsToHousingCap} turn{turnsToHousingCap !== 1 ? 's' : ''}</div>
            )}
          </div>
        ) : (
          <div className="text-ink-2">No growth (need food &gt; 0)</div>
        )}
      </div>
    </div>
  );
}

interface StructureRow {
  id: string;
  name: string;
  count: number;
  tier: number;
  durationTurns: number;
  metalNet: number;
  mineralNet: number;
  foodNet: number;
  energyNet: number;
  space: number;
  isOrbital: boolean;
}

/** Net per-turn effect of every completed structure, abundance-scaled, sorted by tier then build time. */
function buildStructureRows(summary: PlanetSummaryType, defs: Record<string, any>): StructureRow[] {
  const rows = Object.entries(summary.structures).map(([structureId, count]) => {
    const def = defs[structureId];
    const scale = (resourceId: 'metal' | 'mineral' | 'food' | 'energy', production: number) =>
      def?.isAbundanceScaled ? production * summary.abundance[resourceId] : production;
    const net = (resourceId: 'metal' | 'mineral' | 'food' | 'energy') =>
      (scale(resourceId, def?.effectsOnComplete?.[`production_${resourceId}`] || 0) - (def?.upkeepPerUnit?.[resourceId] || 0)) * count;
    const isOrbital = (def?.costsPerUnit?.space_orbital || 0) > 0;
    return {
      id: structureId,
      name: def?.name || titleCaseId(structureId),
      count,
      tier: def?.tier || 0,
      durationTurns: def?.durationTurns || 0,
      metalNet: net('metal'),
      mineralNet: net('mineral'),
      foodNet: net('food'),
      energyNet: net('energy'),
      space: (isOrbital ? def?.costsPerUnit?.space_orbital || 0 : def?.costsPerUnit?.space || 0) * count,
      isOrbital,
    };
  });
  return rows.sort((a, b) => a.tier - b.tier || a.durationTurns - b.durationTurns || a.name.localeCompare(b.name));
}

interface BuildingsTableProps {
  rows: StructureRow[];
  defs: Record<string, any>;
  onDemolish?: (structureId: string) => void;
  demolishableIds?: ReadonlySet<string>;
}

function BuildingsTable({ rows, defs, onDemolish, demolishableIds }: BuildingsTableProps) {
  const netColumns = [
    { key: 'metalNet', meta: RESOURCE_META.metal },
    { key: 'mineralNet', meta: RESOURCE_META.mineral },
    { key: 'foodNet', meta: RESOURCE_META.food },
    { key: 'energyNet', meta: RESOURCE_META.energy },
  ] as const;

  return (
    <div className="scroll-nebula -mr-2 max-h-[232px] overflow-auto pr-2">
      <table className="data-table min-w-104">
        <thead className="sticky top-0 z-10 bg-dust">
          <tr>
            <th className="text-left">Building</th>
            <th className="w-9 text-right">Qty</th>
            <th className="w-9 text-right" title="Space used (ground or orbital)">Sp</th>
            {netColumns.map((col) => (
              <th key={col.key} className={`w-12 text-right ${col.meta.text}`} title={`${col.meta.label} per turn`}>{col.meta.short}</th>
            ))}
            {onDemolish && <th className="w-7"><span className="sr-only">Demolish</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="min-w-34 max-w-0">
                <span className="flex min-w-0 items-center gap-1.5 text-ink" title={row.name}>
                  <ItemIcon itemId={row.id} size={16} />
                  <span className="truncate">{row.name}</span>
                </span>
              </td>
              <td className="text-right text-ink-2">×{row.count}</td>
              <td className={`text-right ${row.isOrbital ? RESOURCE_META.space_orbital.text : RESOURCE_META.space.text}`}>{row.space > 0 ? row.space : ''}</td>
              {netColumns.map((col) => (
                <td key={col.key} className={`text-right ${row[col.key] < 0 ? 'text-ink-3' : col.meta.text}`}>{signedOrBlank(row[col.key])}</td>
              ))}
              {onDemolish && (
                <td className="text-right">
                  <DemolishButton row={row} defs={defs} onDemolish={onDemolish} demolishable={demolishableIds?.has(row.id) ?? false} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DemolishButton({ row, defs, onDemolish, demolishable }: { row: StructureRow; defs: Record<string, any>; onDemolish: (id: string) => void; demolishable: boolean }) {
  const turns = Math.max(1, Math.ceil((defs[row.id]?.durationTurns ?? 1) / 2));
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); if (demolishable) onDemolish(row.id); }}
      title={demolishable ? `Demolish ${row.name} (${turns}T) — click to queue` : `Cannot demolish: another completed building requires ${row.name}`}
      aria-label={`Demolish ${row.name}`}
      disabled={!demolishable}
      className="btn btn-ghost btn-sm btn-icon text-ink-3 hover:text-danger! disabled:opacity-30"
    >
      <Hammer aria-hidden="true" className="h-3.5! w-3.5!" />
    </button>
  );
}
