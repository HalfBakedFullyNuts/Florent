import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TradePanel } from '../TradePanel';
import { addPlanet, createInitialGameState, type PlanetConfig } from '../../lib/game/gameState';

function createTwoPlanetGameState() {
  const initial = createInitialGameState();
  const colony: PlanetConfig = {
    name: 'Colony One',
    startTurn: 10,
    abundance: { metal: 1, mineral: 1, food: 1, energy: 1, research_points: 1 },
    space: { groundCap: 60, orbitalCap: 40 },
  };
  return addPlanet(initial, colony);
}

describe('TradePanel', () => {
  it('lets the user input one-way travel ticks and submits a valid cargo route', () => {
    const gameState = createTwoPlanetGameState();
    const onCreateRoute = vi.fn();

    render(
      <TradePanel
        gameState={gameState}
        viewTurn={10}
        isOpen={true}
        onToggle={() => {}}
        onCreateRoute={onCreateRoute}
        onCancelRoute={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /new trade route/i }));

    const ticksInput = screen.getByLabelText(/travel time \(ticks, one way\)/i);
    fireEvent.change(ticksInput, { target: { value: '9' } });
    expect(screen.getByText('T19')).toBeInTheDocument();

    const metalInput = screen.getByLabelText(/^metal$/i);
    fireEvent.change(metalInput, { target: { value: '5000' } });

    const submitBtn = screen.getByRole('button', { name: /send cargo/i });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    expect(onCreateRoute).toHaveBeenCalledWith({
      shipId: 'freighter',
      sourcePlanetId: 'planet-1',
      destinationPlanetId: 'planet-2',
      departureTurn: 10,
      travelTicks: 9,
      cargo: { metal: 5000, mineral: 0, food: 0, energy: 0 },
    });
  });

  it('shows a validation warning when one-way travel ticks is below 1', () => {
    const gameState = createTwoPlanetGameState();

    render(
      <TradePanel
        gameState={gameState}
        viewTurn={10}
        isOpen={true}
        onToggle={() => {}}
        onCreateRoute={() => {}}
        onCancelRoute={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /new trade route/i }));
    fireEvent.change(screen.getByLabelText(/travel time \(ticks, one way\)/i), {
      target: { value: '0' },
    });
    fireEvent.change(screen.getByLabelText(/^metal$/i), {
      target: { value: '1000' },
    });

    expect(screen.getByText(/at least 1 tick/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send cargo/i })).toBeDisabled();
  });
});
