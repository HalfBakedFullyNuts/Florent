import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import {
  getMaxImmediateQueueQuantity,
  getMaxQueueableQuantity,
  TabbedItemGrid,
  type SmartQueueCheckShape,
} from '../LaneBoard/TabbedItemGrid';

describe('TabbedItemGrid queue helpers', () => {
  test('max immediate quantity ignores eventual soft-wait availability', () => {
    const canQueueItem = (_itemId: string, _quantity: number): SmartQueueCheckShape => ({
      allowed: false,
      canQueueEventually: true,
      reason: 'INSUFFICIENT_RESOURCES',
    });

    expect(getMaxImmediateQueueQuantity('soldier', canQueueItem)).toBe(0);
  });

  test('max immediate quantity returns the highest currently allowed quantity', () => {
    const canQueueItem = (_itemId: string, quantity: number): SmartQueueCheckShape => ({
      allowed: quantity <= 37,
      canQueueEventually: quantity <= 100,
      reason: quantity <= 37 ? undefined : 'HOUSING_MISSING',
    });

    expect(getMaxImmediateQueueQuantity('scientist', canQueueItem)).toBe(37);
  });

  test('handles a large max correctly (50000)', () => {
    const canQueueItem = (_itemId: string, qty: number): SmartQueueCheckShape => ({
      allowed: qty <= 50000,
      canQueueEventually: true,
      waitTurnsNeeded: 0,
    });
    expect(getMaxImmediateQueueQuantity('fighter', canQueueItem)).toBe(50000);
  });

  test('max queueable quantity follows eventual queueability like manual input', () => {
    const canQueueItem = (_itemId: string, quantity: number): SmartQueueCheckShape => ({
      allowed: quantity <= 37,
      canQueueEventually: quantity <= 100,
      reason: quantity <= 37 ? undefined : 'Waiting for resources',
    });

    expect(getMaxQueueableQuantity('scientist', canQueueItem)).toBe(100);
  });
});

describe('TabbedItemGrid batch controls', () => {
  const availableItems = {
    fighter: {
      id: 'fighter',
      name: 'Fighter',
      lane: 'ship',
      durationTurns: 4,
      costsPerUnit: {},
      upkeepPerUnit: {},
      prerequisites: [],
    },
  };

  test('step buttons update the quantity submitted by add', () => {
    const onQueueItem = vi.fn();
    render(
      <TabbedItemGrid
        availableItems={availableItems}
        onQueueItem={onQueueItem}
        canQueueItem={() => ({ allowed: true, canQueueEventually: true })}
        activeTab="ship"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Increase quantity by 10' }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase quantity by 100' }));
    fireEvent.click(screen.getByRole('button', { name: 'Queue Fighter' }));

    expect(onQueueItem).toHaveBeenCalledWith('fighter', 111);
  });

  test('max button uses eventual queueability instead of immediate-only allowed quantity', () => {
    const onQueueItem = vi.fn();
    render(
      <TabbedItemGrid
        availableItems={availableItems}
        onQueueItem={onQueueItem}
        canQueueItem={(_itemId, quantity) => ({
          allowed: quantity <= 5,
          canQueueEventually: quantity <= 100,
        })}
        activeTab="ship"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Queue maximum Fighter' }));

    // The ∞ button routes through getMaxQueueableQuantity: the eventual cap (100)
    // is used, not the immediate-allowed cap (5) and not a blind 99999.
    expect(onQueueItem).toHaveBeenCalledWith('fighter', 100);
  });

  test('dynamically scales costs in the hovered unit row as batch quantity increases and reverts on leave', () => {
    const pricedItems = {
      fighter: {
        id: 'fighter',
        name: 'Fighter',
        lane: 'ship',
        durationTurns: 4,
        costsPerUnit: { metal: 1500, mineral: 350, workers: 500 },
        upkeepPerUnit: {},
        prerequisites: [],
      },
      bomber: {
        id: 'bomber',
        name: 'Bomber',
        lane: 'ship',
        durationTurns: 6,
        costsPerUnit: { metal: 2000, mineral: 1000, workers: 1000 },
        upkeepPerUnit: {},
        prerequisites: [],
      },
    };

    render(
      <TabbedItemGrid
        availableItems={pricedItems}
        onQueueItem={vi.fn()}
        canQueueItem={() => ({ allowed: true, canQueueEventually: true })}
        activeTab="ship"
      />
    );

    const rows = screen.getAllByRole('listitem');
    const fighterRow = rows.find((r) => r.textContent?.includes('Fighter'))!;
    const bomberRow = rows.find((r) => r.textContent?.includes('Bomber'))!;

    // Base state: 1x per-unit costs
    expect(fighterRow.textContent).toContain('1.500');
    expect(fighterRow.textContent).toContain('350');
    expect(fighterRow.textContent).toContain('500');

    // Hover Fighter row and increase batch: 1 -> 11 -> 111
    fireEvent.mouseEnter(fighterRow);
    const inc10 = fighterRow.querySelector('button[aria-label="Increase quantity by 10"]')!;
    const inc100 = fighterRow.querySelector('button[aria-label="Increase quantity by 100"]')!;
    fireEvent.click(inc10);
    expect(fighterRow.textContent).toContain('×11');
    expect(fighterRow.textContent).toContain('16.500');
    expect(fighterRow.textContent).toContain('3.850');
    expect(fighterRow.textContent).toContain('5.500');

    fireEvent.click(inc100);
    expect(fighterRow.textContent).toContain('×111');
    expect(fighterRow.textContent).toContain('166.500');
    expect(fighterRow.textContent).toContain('38.850');
    expect(fighterRow.textContent).toContain('55.500');

    // Sibling Bomber row stays untouched at 1x unit cost
    expect(bomberRow.textContent).toContain('2.000');
    expect(bomberRow.textContent).not.toContain('×');

    // Large batches compact cleanly to M without overflowing narrow columns
    const qtyInput = fighterRow.querySelector('input[aria-label="Quantity of Fighter"]')!;
    fireEvent.change(qtyInput, { target: { value: '2000' } });
    expect(fighterRow.textContent).toContain('×2.000');
    expect(fighterRow.textContent).toContain('3M');

    // Leaving the row restores 1x unit costs
    fireEvent.mouseLeave(fighterRow);
    expect(fighterRow.textContent).not.toContain('×2.000');
    expect(fighterRow.textContent).toContain('1.500');
  });
});

describe('TabbedItemGrid column alignment', () => {
  // A queueable row (wide batch controls) next to a locked row (narrow chip) used to give each
  // row its own auto-sized Quantity column, shifting every cost column. Rows must share one grid.
  const items = {
    scientist: { id: 'scientist', name: 'Scientist', lane: 'colonist', durationTurns: 8, costsPerUnit: { metal: 5, mineral: 20 }, upkeepPerUnit: {}, prerequisites: [] },
    soldier: { id: 'soldier', name: 'Soldier', lane: 'colonist', durationTurns: 4, costsPerUnit: { metal: 12, mineral: 8 }, upkeepPerUnit: {}, prerequisites: [] },
  };

  test('header and rows are subgrids of one shared column template', () => {
    render(
      <TabbedItemGrid
        availableItems={items}
        onQueueItem={vi.fn()}
        canQueueItem={(itemId) => ({ allowed: itemId === 'scientist', canQueueEventually: itemId === 'scientist', reason: 'REQ_MISSING' })}
        activeTab="colonist"
      />
    );

    const list = screen.getByRole('list', { name: 'Colonists catalog' });
    expect(list.style.gridTemplateColumns).not.toBe('');
    const tracks = [...list.children] as HTMLElement[];
    expect(tracks).toHaveLength(3); // header + 2 rows
    for (const track of tracks) {
      expect(track.style.gridTemplateColumns).toBe('');
      expect(track.className).toContain('md:grid-cols-subgrid');
      expect(track.className).toContain('md:col-span-full');
    }
  });

  test('orders deep research prerequisite chains beyond 20 steps without collapsing', () => {
    const chain: Record<string, any> = {};
    for (let i = 1; i <= 30; i++) {
      chain[`step_${i}`] = {
        id: `step_${i}`,
        name: `Step ${i}`,
        lane: 'research',
        durationTurns: 14,
        costsPerUnit: { research_points: 1000 },
        upkeepPerUnit: {},
        prerequisites: i === 1 ? [] : [`step_${i - 1}`],
      };
    }

    render(
      <TabbedItemGrid
        availableItems={chain}
        onQueueItem={vi.fn()}
        canQueueItem={() => ({ allowed: false, canQueueEventually: false })}
        activeTab="research"
      />
    );

    const names = screen.getAllByRole('listitem').map((row) => row.textContent ?? '');
    expect(names[0]).toContain('Step 1');
    expect(names[24]).toContain('Step 25');
    expect(names[29]).toContain('Step 30');
  });
});
