"use client";

import React, { useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { LaneId } from '../lib/sim/engine/types';
import {
  WORKBENCH_TABS,
  WORKBENCH_TAB_CONFIG,
  type WorkbenchTab,
} from '../lib/constants/lanes';
import { LaneIcon } from './ui/LaneIcon';

export interface FirstEmptyTurns {
  building: number | null;
  ship: number | null;
  colonist: number | null;
}

/** Inclusive turn span a queue entry occupies in its lane; `label` names it in the hover card. */
export interface LaneSpan {
  start: number;
  end: number;
  label?: string;
}

/** Scheduled cargo load (departure) or unload (arrival) event for the viewed planet. */
export interface CargoTimelineEvent {
  id: string;
  kind: 'load' | 'unload';
  turn: number;
  departureTurn: number;
  arrivalTurn: number;
  peerName: string;
  shipLabel: string;
  cargoSummary: string;
  warning?: string;
}

interface SpectrumHover {
  turn: number;
  laneIndex: number;
}

export interface HorizontalTimelineProps {
  currentTurn: number;
  totalTurns: number;
  onTurnChange: (turn: number) => void;
  firstEmptyTurns?: FirstEmptyTurns;
  currentBuilds?: {
    building?: string | null;
    ship?: string | null;
    colonist?: string | null;
    research?: string | null;
  };
  laneSpans?: Partial<Record<LaneId, LaneSpan[]>>;
  /** Scheduled cargo load/unload events for the viewed planet. */
  cargoEvents?: CargoTimelineEvent[];
  isAutoJumpEnabled?: boolean;
  onAutoJumpToggle?: (v: boolean) => void;
  /** Plan problems to mark: a red band over their turns and a marker that jumps to the first turn. */
  problemMarkers?: ProblemMarker[];
}

export interface ProblemMarker {
  turn: number;
  endTurn?: number;
  label: string;
}

const ROW_HEIGHT = 20;
const THUMB_PX = 14;

/** Horizontal position of a turn along the range track, matching the native thumb mapping. */
function turnPosition(turn: number, totalTurns: number): string {
  const fraction = totalTurns > 1 ? (turn - 1) / (totalTurns - 1) : 0;
  return `calc(${THUMB_PX / 2}px + (100% - ${THUMB_PX}px) * ${fraction})`;
}

function spanWidth(span: LaneSpan, totalTurns: number): string {
  const fraction = totalTurns > 1 ? (span.end - span.start + 1) / (totalTurns - 1) : 1;
  return `max(2px, calc((100% - ${THUMB_PX}px) * ${fraction} - 1px))`;
}

/**
 * Turn deck — the planner's time axis. Turn controls on top; below, one track per lane draws
 * every queued item as a bar across turns 1..N so idle gaps are visible, with the H-alpha
 * cursor marking the viewed turn. A transparent native range input over the tracks keeps
 * click, drag and keyboard behaviour.
 */
function HorizontalTimelineInner({
  currentTurn,
  totalTurns,
  onTurnChange,
  firstEmptyTurns,
  currentBuilds,
  laneSpans,
  cargoEvents,
  isAutoJumpEnabled,
  onAutoJumpToggle,
  problemMarkers,
}: HorizontalTimelineProps) {
  // Local state keeps the slider from snapping back while dragging fast.
  const [localTurn, setLocalTurn] = useState(currentTurn);
  useEffect(() => {
    setLocalTurn(currentTurn);
  }, [currentTurn]);

  const goTo = (turn: number) => {
    const clamped = Math.min(totalTurns, Math.max(1, turn));
    setLocalTurn(clamped);
    onTurnChange(clamped);
  };

  const handleTurnInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value, 10);
    if (!isNaN(value) && value >= 1 && value <= totalTurns) {
      setLocalTurn(value);
      onTurnChange(value);
    }
  };

  return (
    <section aria-label="Turn navigation" className="panel px-3 py-3 md:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="eyebrow">Turn</span>
          <button type="button" onClick={() => goTo(localTurn - 1)} disabled={localTurn <= 1} className="btn btn-secondary btn-icon" aria-label="Previous turn">
            <ChevronLeft aria-hidden="true" />
          </button>
          <input
            type="number"
            value={localTurn}
            onChange={handleTurnInput}
            min={1}
            max={totalTurns}
            aria-label="Turn"
            className="field w-18 text-center text-lg font-bold text-halpha-soft [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
          <button type="button" onClick={() => goTo(localTurn + 1)} disabled={localTurn >= totalTurns} className="btn btn-secondary btn-icon" aria-label="Next turn">
            <ChevronRight aria-hidden="true" />
          </button>
          <span className="text-sm text-ink-3">of {totalTurns}</span>
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Jump to">
          <button type="button" onClick={() => goTo(1)} className="btn btn-ghost btn-sm">Start</button>
          <button type="button" onClick={() => goTo(Math.round(totalTurns / 2))} className="btn btn-ghost btn-sm">Mid</button>
          <button type="button" onClick={() => goTo(totalTurns)} className="btn btn-ghost btn-sm">End</button>
        </div>

        <label
          className="ml-auto flex cursor-pointer select-none items-center gap-2 text-sm text-ink-2"
          title="After you queue an item, move to the turn right after it completes"
        >
          <input
            type="checkbox"
            checked={isAutoJumpEnabled ?? true}
            onChange={(e) => onAutoJumpToggle?.(e.target.checked)}
            className="h-4 w-4 rounded-sm border-edge bg-void text-halpha checked:bg-current checked:border-transparent focus:ring-0 focus:ring-offset-0"
          />
          Advance after queuing
        </label>
      </div>

      <LaneSpectrum
        localTurn={localTurn}
        totalTurns={totalTurns}
        onSlide={goTo}
        laneSpans={laneSpans}
        cargoEvents={cargoEvents ?? []}
        currentBuilds={currentBuilds}
        firstEmptyTurns={firstEmptyTurns}
        problemMarkers={problemMarkers ?? []}
      />
    </section>
  );
}

interface LaneSpectrumProps {
  localTurn: number;
  totalTurns: number;
  onSlide: (turn: number) => void;
  laneSpans?: HorizontalTimelineProps['laneSpans'];
  cargoEvents: CargoTimelineEvent[];
  currentBuilds?: HorizontalTimelineProps['currentBuilds'];
  firstEmptyTurns?: FirstEmptyTurns;
  problemMarkers: ProblemMarker[];
}

function markerTurns(marker: ProblemMarker): string {
  return marker.endTurn !== undefined && marker.endTurn !== marker.turn ? `T${marker.turn}–T${marker.endTurn}` : `T${marker.turn}`;
}

function describeCargoAtTurn(events: CargoTimelineEvent[], turn: number): string | null {
  const loads = events.filter((e) => e.kind === 'load' && e.turn === turn);
  const unloads = events.filter((e) => e.kind === 'unload' && e.turn === turn);
  if (loads.length > 0 && unloads.length > 0) {
    return `Load & Unload (${loads.length + unloads.length})`;
  }
  if (loads.length === 1) return `Load → ${loads[0].peerName}`;
  if (loads.length > 1) return `Load ×${loads.length}`;
  if (unloads.length === 1) return `Unload ← ${unloads[0].peerName}`;
  if (unloads.length > 1) return `Unload ×${unloads.length}`;
  const inTransit = events.filter((e) => e.departureTurn < turn && turn < e.arrivalTurn);
  if (inTransit.length > 0) return inTransit.length === 1 ? 'In transit' : `In transit (${inTransit.length})`;
  return null;
}

function getNextCargoTurn(events: CargoTimelineEvent[], localTurn: number): number | null {
  if (events.length === 0) return null;
  const turns = Array.from(new Set(events.map((e) => e.turn))).sort((a, b) => a - b);
  return turns.find((t) => t > localTurn) ?? turns.find((t) => t >= localTurn) ?? turns[0] ?? null;
}

/** Three aligned columns: lane + item in progress | spectrum tracks | first free / next event turn. */
function LaneSpectrum({ localTurn, totalTurns, onSlide, laneSpans, cargoEvents, currentBuilds, firstEmptyTurns, problemMarkers }: LaneSpectrumProps) {
  const ticks = Array.from(new Set([1, 50, 100, 150, 200, totalTurns].filter((t) => t <= totalTurns))).sort((a, b) => a - b);
  const [hover, setHover] = useState<SpectrumHover | null>(null);
  const hoveredTurn = hover?.turn ?? null;
  const cargoStatus = describeCargoAtTurn(cargoEvents, localTurn);
  const nextCargoTurn = getNextCargoTurn(cargoEvents, localTurn);

  // The range input covers all tracks, so the pointer position decides which lane and turn are hovered.
  const handleHover = (e: React.MouseEvent<HTMLInputElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const fraction = (e.clientX - rect.left - THUMB_PX / 2) / (rect.width - THUMB_PX);
    const turn = Math.min(totalTurns, Math.max(1, Math.round(fraction * (totalTurns - 1) + 1)));
    const laneIndex = Math.min(WORKBENCH_TABS.length - 1, Math.max(0, Math.floor((e.clientY - rect.top) / ROW_HEIGHT)));
    setHover((prev) => (prev?.turn === turn && prev.laneIndex === laneIndex ? prev : { turn, laneIndex }));
  };

  return (
    <div className="mt-3 grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_3.25rem] gap-x-3 md:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_4rem]">
      <div className="eyebrow h-[18px]">In progress</div>
      <div className="relative h-[18px]">
        {ticks.map((turn) => (
          <span key={turn} aria-hidden="true" className={`absolute -translate-x-1/2 text-[11px] leading-[18px] text-ink-3 ${turn === 50 || turn === 150 ? 'max-sm:hidden' : ''}`} style={{ left: turnPosition(turn, totalTurns) }}>
            {turn}
          </span>
        ))}
        {hoveredTurn !== null && hoveredTurn !== localTurn && (
          <span aria-hidden="true" className="absolute z-10 -translate-x-1/2 rounded-sm bg-veil-hi px-1 text-[11px] font-semibold leading-[18px] text-ink" style={{ left: turnPosition(hoveredTurn, totalTurns) }}>
            T{hoveredTurn}
          </span>
        )}
        <span aria-hidden="true" className="absolute z-20 -translate-x-1/2 rounded-sm bg-halpha px-1 text-[11px] font-bold leading-[18px] text-void" style={{ left: turnPosition(localTurn, totalTurns) }}>
          T{localTurn}
        </span>
        {problemMarkers.map((marker) => (
          <button
            key={`${marker.turn}:${marker.label}`}
            type="button"
            onClick={() => onSlide(marker.turn)}
            aria-label={`Problem at ${markerTurns(marker)}: ${marker.label}`}
            title={`${markerTurns(marker)}: ${marker.label}`}
            className="pointer-events-auto absolute top-0 z-30 h-[18px] w-3 -translate-x-1/2 rounded-sm bg-danger text-[10px] font-bold leading-[18px] text-void hover:brightness-110"
            style={{ left: turnPosition(marker.turn, totalTurns) }}
          >
            !
          </button>
        ))}
      </div>
      <div className="eyebrow h-[18px] text-right">Free</div>

      <ul className="flex min-w-0 flex-col">
        {WORKBENCH_TABS.map((tabId, index) => (
          <LaneLabel
            key={tabId}
            laneId={tabId}
            current={tabId === 'cargo' ? cargoStatus : (currentBuilds?.[tabId] ?? null)}
            isHovered={hover?.laneIndex === index}
          />
        ))}
      </ul>

      <div className="relative" style={{ height: ROW_HEIGHT * WORKBENCH_TABS.length }}>
        {ticks.map((turn) => (
          <span key={turn} aria-hidden="true" className="absolute inset-y-0 w-px bg-filament/70" style={{ left: turnPosition(turn, totalTurns) }} />
        ))}
        {problemMarkers.map((marker) => (
          <span
            key={`band:${marker.turn}:${marker.label}`}
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 min-w-0.5 bg-danger/25 shadow-[inset_1px_0_0_#FF7A7A]"
            style={{ left: turnPosition(marker.turn, totalTurns), width: spanWidth({ start: marker.turn, end: marker.endTurn ?? marker.turn }, totalTurns) }}
          />
        ))}
        {hover && (
          <span aria-hidden="true" className="absolute inset-x-0 rounded-[4px] bg-oiii/10" style={{ top: hover.laneIndex * ROW_HEIGHT, height: ROW_HEIGHT }} />
        )}
        {WORKBENCH_TABS.map((tabId, index) =>
          tabId === 'cargo' ? (
            <CargoTrack
              key="cargo"
              index={index}
              events={cargoEvents}
              localTurn={localTurn}
              totalTurns={totalTurns}
              hoveredTurn={hover?.laneIndex === index ? hover.turn : null}
            />
          ) : (
            <LaneTrack
              key={tabId}
              index={index}
              spans={laneSpans?.[tabId] ?? []}
              localTurn={localTurn}
              totalTurns={totalTurns}
              hoveredTurn={hover?.laneIndex === index ? hover.turn : null}
            />
          ),
        )}
        {hover && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-10 w-px -translate-x-1/2 bg-oiii/80" style={{ left: turnPosition(hover.turn, totalTurns) }} />
        )}
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-halpha shadow-[0_0_8px_rgba(242,80,140,0.7)]" style={{ left: turnPosition(localTurn, totalTurns) }} />
        {hover && <SpectrumHoverCard hover={hover} laneSpans={laneSpans} cargoEvents={cargoEvents} totalTurns={totalTurns} />}
        <input
          type="range"
          min={1}
          max={totalTurns}
          step={1}
          value={localTurn}
          onChange={(e) => onSlide(parseInt(e.target.value, 10))}
          onMouseMove={handleHover}
          onMouseLeave={() => setHover(null)}
          aria-label="Turn slider"
          aria-valuetext={`Turn ${localTurn} of ${totalTurns}`}
          className="turn-range absolute inset-0 z-20 rounded-[4px]"
        />
      </div>

      <div className="flex flex-col">
        {WORKBENCH_TABS.map((tabId) => (
          <FreeTurnCell
            key={tabId}
            laneId={tabId}
            turn={
              tabId === 'cargo'
                ? nextCargoTurn
                : tabId === 'research'
                  ? null
                  : (firstEmptyTurns?.[tabId] ?? null)
            }
            localTurn={localTurn}
            onJump={onSlide}
          />
        ))}
      </div>
    </div>
  );
}

/** Names what the hovered lane is doing at the hovered turn, e.g. "Metal Mine · T21–T24" or "Load → P2 · T5". */
function SpectrumHoverCard({
  hover,
  laneSpans,
  cargoEvents,
  totalTurns,
}: {
  hover: SpectrumHover;
  laneSpans?: HorizontalTimelineProps['laneSpans'];
  cargoEvents: CargoTimelineEvent[];
  totalTurns: number;
}) {
  const tabId = WORKBENCH_TABS[hover.laneIndex];
  const above = hover.laneIndex >= 2;
  const cardStyle = {
    left: turnPosition(hover.turn, totalTurns),
    top: above ? hover.laneIndex * ROW_HEIGHT - 34 : (hover.laneIndex + 1) * ROW_HEIGHT + 4,
  };

  if (tabId === 'cargo') {
    const atTurn = cargoEvents.filter((e) => e.turn === hover.turn);
    const inTransit = cargoEvents.filter((e) => e.departureTurn < hover.turn && hover.turn < e.arrivalTurn);
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-ctl border border-oiii/60 bg-veil-hi px-2.5 py-1.5 text-[13px] shadow-[0_8px_24px_rgba(0,0,0,0.6)]"
        style={cardStyle}
      >
        <LaneIcon laneId="cargo" size={14} className="text-oiii" />
        {atTurn.length > 0 ? (
          <span className="flex items-center gap-2">
            {atTurn.slice(0, 2).map((ev) => (
              <span key={`${ev.id}:${ev.kind}`} className="inline-flex items-center gap-1">
                <span className={ev.kind === 'load' ? 'font-bold text-res-energy' : 'font-bold text-oiii'}>
                  {ev.kind === 'load' ? 'Load' : 'Unload'}
                </span>
                <span className="font-semibold text-ink">
                  {ev.kind === 'load' ? `→ ${ev.peerName}` : `← ${ev.peerName}`}
                </span>
                <span className="text-ink-2">
                  · {ev.shipLabel} ({ev.cargoSummary})
                </span>
              </span>
            ))}
            {atTurn.length > 2 && <span className="text-ink-3">+{atTurn.length - 2} more</span>}
            <span className="font-semibold text-ink-2">T{hover.turn}</span>
          </span>
        ) : inTransit.length > 0 ? (
          <>
            <span className="font-semibold text-ink">
              In transit {inTransit[0].kind === 'load' ? `→ ${inTransit[0].peerName}` : `← ${inTransit[0].peerName}`}
            </span>
            <span className="font-semibold text-ink-2">
              T{inTransit[0].departureTurn}–T{inTransit[0].arrivalTurn}
            </span>
          </>
        ) : (
          <span className="font-semibold text-ink-2">Cargo idle · T{hover.turn}</span>
        )}
      </div>
    );
  }

  const span = (laneSpans?.[tabId] ?? []).find((s) => s.start <= hover.turn && hover.turn <= s.end);
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-ctl border border-oiii/60 bg-veil-hi px-2.5 py-1.5 text-[13px] shadow-[0_8px_24px_rgba(0,0,0,0.6)]"
      style={cardStyle}
    >
      <LaneIcon laneId={tabId} size={14} className="text-oiii" />
      {span ? (
        <>
          <span className="font-semibold text-ink">{span.label ?? WORKBENCH_TAB_CONFIG[tabId].title}</span>
          <span className="font-semibold text-ink-2">T{span.start}–T{span.end}</span>
        </>
      ) : (
        <span className="font-semibold text-ink-2">{WORKBENCH_TAB_CONFIG[tabId].title} idle · T{hover.turn}</span>
      )}
    </div>
  );
}

function LaneLabel({ laneId, current, isHovered }: { laneId: WorkbenchTab; current: string | null; isHovered: boolean }) {
  const title = WORKBENCH_TAB_CONFIG[laneId].title;
  const iconTone = isHovered ? 'text-oiii' : current ? 'text-ink-2' : 'text-ink-3';
  return (
    <li
      className="flex min-w-0 items-center gap-2 text-[13px] font-semibold"
      style={{ height: ROW_HEIGHT }}
      title={`${title}: ${current ?? 'idle'}`}
    >
      <LaneIcon laneId={laneId} size={14} className={`shrink-0 ${iconTone}`} />
      <span className="sr-only">{title}:</span>
      <span className={`truncate ${current ? 'text-ink' : 'text-ink-3'}`}>{current ?? 'Idle'}</span>
    </li>
  );
}

interface CargoTrackProps {
  index: number;
  events: CargoTimelineEvent[];
  localTurn: number;
  totalTurns: number;
  hoveredTurn: number | null;
}

/** Draws subtle transit bars plus distinct Load (blue) and Unload (teal) markers on the Cargo track. */
function CargoTrack({ index, events, localTurn, totalTurns, hoveredTurn }: CargoTrackProps) {
  return (
    <div
      aria-hidden="true"
      className="absolute inset-x-0 h-2 rounded-[2px] bg-filament/35"
      style={{ top: index * ROW_HEIGHT + (ROW_HEIGHT - 8) / 2 }}
    >
      {/* Transit bars */}
      {events
        .filter((ev) => ev.departureTurn <= totalTurns)
        .map((ev) => {
          const start = ev.departureTurn;
          const end = Math.min(ev.arrivalTurn, totalTurns);
          const isCurrent = start <= localTurn && localTurn <= end;
          const isHovered = hoveredTurn !== null && start <= hoveredTurn && hoveredTurn <= end;
          const tone = isHovered
            ? 'bg-oiii/55'
            : isCurrent
              ? 'bg-halpha/45'
              : ev.kind === 'load'
                ? 'bg-res-energy/30'
                : 'bg-oiii/30';
          return (
            <span
              key={`transit:${ev.id}:${ev.kind}`}
              className={`absolute inset-y-0 rounded-[2px] ${tone}`}
              style={{ left: turnPosition(start, totalTurns), width: spanWidth({ start, end }, totalTurns) }}
            />
          );
        })}

      {/* Distinct Load (departure) and Unload (arrival) turn markers */}
      {events
        .filter((ev) => ev.turn >= 1 && ev.turn <= totalTurns)
        .map((ev) => {
          const isActive = ev.turn === localTurn || ev.turn === hoveredTurn;
          const markerTone = ev.warning
            ? 'bg-danger'
            : ev.kind === 'load'
              ? 'bg-res-energy'
              : 'bg-oiii';
          return (
            <span
              key={`mark:${ev.id}:${ev.kind}`}
              data-cargo-marker={ev.kind}
              className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[2px] ${markerTone} ${
                isActive ? 'h-3.5 w-2 ring-1 ring-ink' : 'h-3 w-1.5'
              }`}
              style={{ left: turnPosition(ev.turn, totalTurns) }}
            />
          );
        })}
    </div>
  );
}

interface LaneTrackProps {
  index: number;
  spans: LaneSpan[];
  localTurn: number;
  totalTurns: number;
  /** Turn under the pointer when this lane is hovered; the bar covering it lights up in O-III. */
  hoveredTurn: number | null;
}

function LaneTrack({ index, spans, localTurn, totalTurns, hoveredTurn }: LaneTrackProps) {
  return (
    <div aria-hidden="true" className="absolute inset-x-0 h-2 overflow-hidden rounded-[2px] bg-filament/35" style={{ top: index * ROW_HEIGHT + (ROW_HEIGHT - 8) / 2 }}>
      {spans.filter((span) => span.start <= totalTurns).map((raw) => {
        const span = { start: raw.start, end: Math.min(raw.end, totalTurns) };
        const isCurrent = span.start <= localTurn && localTurn <= span.end;
        const isPast = span.end < localTurn;
        const isHovered = hoveredTurn !== null && span.start <= hoveredTurn && hoveredTurn <= span.end;
        const tone = isHovered ? 'bg-oiii' : isCurrent ? 'bg-halpha' : isPast ? 'bg-ink-3/45' : 'bg-ink-2/70';
        return (
          <span
            key={`${raw.start}-${raw.end}`}
            className={`absolute inset-y-0 rounded-[2px] ${tone}`}
            style={{ left: turnPosition(span.start, totalTurns), width: spanWidth(span, totalTurns) }}
          />
        );
      })}
    </div>
  );
}

function FreeTurnCell({ laneId, turn, localTurn, onJump }: { laneId: WorkbenchTab; turn: number | null; localTurn: number; onJump: (t: number) => void }) {
  if (turn === null) {
    return <span className="flex items-center justify-end text-[13px] text-ink-3" style={{ height: ROW_HEIGHT }} aria-hidden="true">—</span>;
  }
  const isHere = turn === localTurn;
  const title =
    laneId === 'cargo'
      ? `Jump to next cargo load/unload turn (T${turn})`
      : `First turn where the ${WORKBENCH_TAB_CONFIG[laneId].title} lane is empty (T${turn})`;
  const ariaLabel =
    laneId === 'cargo'
      ? `Jump to next cargo event turn, T${turn}`
      : `Jump to first free ${WORKBENCH_TAB_CONFIG[laneId].title} turn, T${turn}`;
  return (
    <button
      type="button"
      onClick={() => onJump(turn)}
      aria-pressed={isHere}
      title={title}
      aria-label={ariaLabel}
      className={`flex items-center justify-end rounded-[4px] px-1 text-[13px] font-semibold transition-colors hover:bg-veil ${isHere ? 'text-oiii' : 'text-ink-2 hover:text-ink'}`}
      style={{ height: ROW_HEIGHT }}
    >
      T{turn}
    </button>
  );
}

export const HorizontalTimeline = React.memo(HorizontalTimelineInner);
