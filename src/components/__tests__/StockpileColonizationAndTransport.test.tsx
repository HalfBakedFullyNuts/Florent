import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PlanetTabs } from '../PlanetTabs';
import { PlanetDashboard } from '../PlanetDashboard';
import { AddPlanetModal } from '../AddPlanetModal';
import { TransportModal } from '../TransportModal';
import { createInitialGameState } from '../../lib/game/gameState';
import type { PlanetSummary } from '../../lib/game/selectors';

const BASE_SUMMARY: PlanetSummary = {
  turn: 1,
  stocks: { metal: 30000, mineral: 20000, food: 1000, energy: 20000, research_points: 0 },
  abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
  outputsPerTurn: { metal: 1200, mineral: 800, food: 100, energy: 100, research_points: 0 },
  space: { groundUsed: 12, groundCap: 64, orbitalUsed: 0, orbitalCap: 40 },
  housing: { workerCap: 50000, soldierCap: 100000, scientistCap: 1000 },
  population: { workersTotal: 30000, workersIdle: 30000, workersBusy: 0, soldiers: 0, scientists: 100 },
  ships: { outpost_ship: 1, invasion_ship: 1, freighter: 1, scout: 1 },
  structures: { outpost: 1 },
  foodUpkeep: 30,
  growthHint: 'Workers growing',
  planetLimit: 6,
  completedResearch: [],
  workerGrowthDetail: null,
};

const DEFS = {
  outpost: { name: 'Outpost' },
  outpost_ship: { name: 'Outpost Ship' },
  invasion_ship: { name: 'Invasion Ship' },
  freighter: { name: 'Freighter' },
  merchant: { name: 'Merchant' },
  trader: { name: 'Trader' },
  scout: { name: 'Scout' },
};

describe('PlanetTabs stockpile-only entry point', () => {
  it('renders planet count indicator without an Add planet button', () => {
    const state = createInitialGameState();
    render(
      <PlanetTabs
        planets={state.planets}
        currentPlanetId="planet-1"
        onPlanetSwitch={vi.fn()}
        maxPlanets={6}
      />,
    );

    expect(screen.queryByRole('button', { name: /add planet/i })).not.toBeInTheDocument();
    expect(screen.getByText('Planets 1/6')).toBeInTheDocument();
  });
});

describe('PlanetDashboard Ships stockpile actions', () => {
  it('wires Outpost Ship, Invasion Ship (soldier-gated), and Freighter actions', () => {
    const onColonize = vi.fn();
    const onInvade = vi.fn();
    const onTransport = vi.fn();

    const { rerender } = render(
      <PlanetDashboard
        summary={BASE_SUMMARY}
        defs={DEFS}
        onColonize={onColonize}
        onInvade={onInvade}
        onTransport={onTransport}
        canTransport={false}
      />,
    );

    const outpostBtn = screen.getByRole('button', { name: /outpost ship: colonize/i });
    const invadeBtn = screen.getByRole('button', { name: /invasion ship: invade/i });
    const freighterBtn = screen.getByRole('button', { name: /freighter: load/i });

    expect(outpostBtn).toBeEnabled();
    expect(invadeBtn).toBeDisabled();
    expect(freighterBtn).toBeDisabled();

    fireEvent.click(outpostBtn);
    expect(onColonize).toHaveBeenCalledTimes(1);

    // Enable invasion once soldiers exist and transport once another planet exists
    rerender(
      <PlanetDashboard
        summary={{
          ...BASE_SUMMARY,
          population: { ...BASE_SUMMARY.population, soldiers: 500 },
        }}
        defs={DEFS}
        onColonize={onColonize}
        onInvade={onInvade}
        onTransport={onTransport}
        canTransport={true}
      />,
    );

    const enabledInvade = screen.getByRole('button', { name: /invasion ship: invade/i });
    const enabledFreighter = screen.getByRole('button', { name: /freighter: load/i });
    expect(enabledInvade).toBeEnabled();
    expect(enabledFreighter).toBeEnabled();

    fireEvent.click(enabledInvade);
    fireEvent.click(enabledFreighter);
    expect(onInvade).toHaveBeenCalledTimes(1);
    expect(onTransport).toHaveBeenCalledWith('freighter');
  });

  it('displays scheduled transfers and invokes cancel callback', () => {
    const onCancelTransfer = vi.fn();
    render(
      <PlanetDashboard
        summary={BASE_SUMMARY}
        defs={DEFS}
        transfers={[
          {
            id: 'tr_1',
            direction: 'out',
            peerName: 'P2 Colony',
            shipName: 'Freighter',
            shipCount: 1,
            departureTurn: 2,
            arrivalTurn: 8,
            cargoSummary: '5k W',
          },
        ]}
        onCancelTransfer={onCancelTransfer}
      />,
    );

    expect(screen.getByText(/P2 Colony/i)).toBeInTheDocument();
    expect(screen.getByText(/T2→T8/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /cancel transfer/i }));
    expect(onCancelTransfer).toHaveBeenCalledWith('tr_1');
  });
});

describe('AddPlanetModal custom travel ticks and invasion mode', () => {
  it('defaults to 16 travel ticks (plain input only) and colonizes on T2 when set to 1 tick from T1', () => {
    const onAddPlanet = vi.fn();
    render(
      <AddPlanetModal
        isOpen={true}
        onClose={vi.fn()}
        onAddPlanet={onAddPlanet}
        currentTurn={1}
        expansionMethod="outpost"
        launchSource={{ planetIndex: 0, planetName: 'Homeworld', departureTurn: 1, availableSoldiers: 0 }}
      />,
    );

    // No legacy fixed travel buckets
    expect(screen.queryByText(/Same System/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Same Galaxy/i)).not.toBeInTheDocument();

    const ticksInput = screen.getByLabelText(/travel time \(ticks\)/i) as HTMLInputElement;
    expect(ticksInput.value).toBe('16');
    expect(screen.getByText(/Colonizes automatically on T17/i)).toBeInTheDocument();

    fireEvent.change(ticksInput, { target: { value: '1' } });
    expect(screen.getByText(/Colonizes automatically on T2/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /launch colonization/i }));
    expect(onAddPlanet).toHaveBeenCalledWith(
      expect.objectContaining({
        startTurn: 2,
        expansion: {
          method: 'outpost',
          travelTicks: 1,
          sourcePlanetIndex: 0,
          departureTurn: 1,
        },
      }),
    );
  });

  it('requires soldier cost and defaults starting workers to 0 in invasion mode', () => {
    const onAddPlanet = vi.fn();
    render(
      <AddPlanetModal
        isOpen={true}
        onClose={vi.fn()}
        onAddPlanet={onAddPlanet}
        currentTurn={5}
        expansionMethod="invasion"
        launchSource={{ planetIndex: 0, planetName: 'Homeworld', departureTurn: 5, availableSoldiers: 2500 }}
      />,
    );

    const ticksInput = screen.getByLabelText(/travel time \(ticks\)/i) as HTMLInputElement;
    const soldiersInput = screen.getByLabelText(/soldier cost/i) as HTMLInputElement;
    const workersInput = screen.getByLabelText(/starting pop/i) as HTMLInputElement;

    expect(workersInput.value).toBe('0');

    fireEvent.change(ticksInput, { target: { value: '4' } });
    fireEvent.change(soldiersInput, { target: { value: '800' } });
    expect(screen.getByText(/Captures automatically on T9/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /launch invasion/i }));
    expect(onAddPlanet).toHaveBeenCalledWith(
      expect.objectContaining({
        startTurn: 9,
        starting: expect.objectContaining({ workersTotal: 0 }),
        expansion: {
          method: 'invasion',
          travelTicks: 4,
          sourcePlanetIndex: 0,
          departureTurn: 5,
          soldierCost: 800,
        },
      }),
    );
  });
});

describe('TransportModal loading and unloading', () => {
  it('submits loaded cargo and blocks arrival before destination exists', () => {
    const onSubmit = vi.fn();
    render(
      <TransportModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        shipId="freighter"
        shipName="Freighter"
        source={{
          index: 0,
          name: 'Homeworld',
          departureTurn: 2,
          availableShips: 1,
          stocks: { metal: 30000, mineral: 20000, food: 1000, energy: 20000 },
          workersIdle: 25000,
          soldiers: 0,
          scientists: 100,
        }}
        destinations={[{ index: 1, label: 'P2', name: 'Invaded Colony', startTurn: 6 }]}
      />,
    );

    const ticksInput = screen.getByLabelText(/travel time \(ticks\)/i);
    const workersInput = screen.getByLabelText(/workers/i);
    const submitBtn = screen.getByRole('button', { name: /send transport/i });

    // Empty cargo -> disabled
    expect(submitBtn).toBeDisabled();

    fireEvent.change(workersInput, { target: { value: '5000' } });
    expect(submitBtn).toBeEnabled();

    // Travel time 2 from T2 -> T4 < destination T6 -> blocked!
    fireEvent.change(ticksInput, { target: { value: '2' } });
    expect(submitBtn).toBeDisabled();
    expect(screen.getByText(/starts on T6/i)).toBeInTheDocument();

    // Travel time 5 from T2 -> T7 >= T6 -> allowed!
    fireEvent.change(ticksInput, { target: { value: '5' } });
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);
    expect(onSubmit).toHaveBeenCalledWith({
      sourcePlanetIndex: 0,
      destPlanetIndex: 1,
      shipId: 'freighter',
      shipCount: 1,
      departureTurn: 2,
      travelTicks: 5,
      cargo: {
        metal: 0,
        mineral: 0,
        food: 0,
        energy: 0,
        workers: 5000,
        soldiers: 0,
        scientists: 0,
      },
    });
  });
});
