import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Home from '../page';

describe('Home page', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders without crashing', () => {
    const { container } = render(<Home />);
    expect(container).toBeTruthy();
  });

  it('shows header title', () => {
    const { getByText } = render(<Home />);
    expect(getByText(/Infinite Conflict Simulator/i)).toBeInTheDocument();
  });

  it('does not show resource display in header (Ticket 21)', () => {
    const { queryByText } = render(<Home />);
    // Header should NOT contain resource displays like "Metal: 30.000"
    expect(queryByText(/Metal:/i)).not.toBeInTheDocument();
    expect(queryByText(/Mineral:/i)).not.toBeInTheDocument();
    expect(queryByText(/Food:/i)).not.toBeInTheDocument();
    // Note: Energy appears in "Energy" resource label in PlanetSummary, so skip that check
  });

  it('shows clean header with title and turn controls (Ticket 21)', () => {
    const { getByText, getByLabelText, container } = render(<Home />);
    // Header should contain title
    expect(getByText(/Infinite Conflict Simulator/i)).toBeInTheDocument();
    // Turn controls should be present via TurnSlider
    expect(getByLabelText(/Turn slider/i)).toBeInTheDocument();
    // Verify header structure
    const header = container.querySelector('header');
    expect(header).toBeInTheDocument();
  });

  it('shows structures lane', () => {
    const { getAllByText } = render(<Home />);
    const structuresElements = getAllByText(/Structures/i);
    expect(structuresElements.length).toBeGreaterThan(0);
  });

  it('shows ships lane', () => {
    const { getAllByText } = render(<Home />);
    const shipsElements = getAllByText(/Ships/i);
    expect(shipsElements.length).toBeGreaterThan(0);
  });

  it('shows planet dashboard section', () => {
    const { getByText } = render(<Home />);
    expect(getByText(/^Resources$/i)).toBeInTheDocument();
  });

  it('shows turn navigation controls', () => {
    const { getByLabelText } = render(<Home />);
    expect(getByLabelText(/Turn slider/i)).toBeInTheDocument();
  });

  it('shows turn slider controls', () => {
    const { getByLabelText } = render(<Home />);
    expect(getByLabelText(/Turn slider/i)).toBeInTheDocument();
  });

  it('displays a score value on the page', () => {
    render(<Home />);
    expect(screen.getByText(/^Score$/)).toBeInTheDocument();
  });

  it('reveals the extended turn modal after the wait code sequence', async () => {
    render(<Home />);

    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('5'), { target: { value: '99' } });
      fireEvent.click(screen.getByRole('button', { name: /inject wait/i }));
    });

    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('5'), { target: { value: '67' } });
      fireEvent.click(screen.getByRole('button', { name: /inject wait/i }));
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Turn$/i), { target: { value: '123' } });
    });

    expect(screen.getByRole('dialog', { name: /signal found/i })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /awoo!/i }));
    });

    expect(screen.getByText(/Planning range extended to T400/i)).toBeInTheDocument();
  });

  it('ignores wait-code progress saved before the T400 change (no dialog on T123 alone)', async () => {
    localStorage.setItem('ic_wait_code_stage', '2');
    render(<Home />);

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Turn$/i), { target: { value: '123' } });
    });

    expect(screen.queryByRole('dialog', { name: /signal found/i })).not.toBeInTheDocument();
    localStorage.removeItem('ic_wait_code_stage');
  });

  it('clears the wait-code progress once the dialog has opened', async () => {
    render(<Home />);
    for (const turns of ['99', '67']) {
      await act(async () => {
        fireEvent.change(screen.getByDisplayValue('5'), { target: { value: turns } });
        fireEvent.click(screen.getByRole('button', { name: /inject wait/i }));
      });
    }
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Turn$/i), { target: { value: '123' } });
    });
    expect(screen.getByRole('dialog', { name: /signal found/i })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /continue planning/i }));
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Turn$/i), { target: { value: '122' } });
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Turn$/i), { target: { value: '123' } });
    });
    expect(screen.queryByRole('dialog', { name: /signal found/i })).not.toBeInTheDocument();
  });

  it('starts at 200 turns even when a browser kept the old T300 unlock', () => {
    localStorage.setItem('ic_extended_view', 'true');
    render(<Home />);

    expect(screen.getByText('of 200')).toBeInTheDocument();
    localStorage.removeItem('ic_extended_view');
  });

  it('does NOT show the wait code modal for wrong sequence (50 then 67)', async () => {
    render(<Home />);

    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('5'), { target: { value: '50' } });
      fireEvent.click(screen.getByRole('button', { name: /inject wait/i }));
    });

    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('5'), { target: { value: '67' } });
      fireEvent.click(screen.getByRole('button', { name: /inject wait/i }));
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Turn$/i), { target: { value: '123' } });
    });

    expect(screen.queryByRole('dialog', { name: /signal found/i })).not.toBeInTheDocument();
  });

  it('increments the awoo counter to 1 after clicking awoo', async () => {
    render(<Home />);

    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('5'), { target: { value: '99' } });
      fireEvent.click(screen.getByRole('button', { name: /inject wait/i }));
    });

    await act(async () => {
      fireEvent.change(screen.getByDisplayValue('5'), { target: { value: '67' } });
      fireEvent.click(screen.getByRole('button', { name: /inject wait/i }));
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Turn$/i), { target: { value: '123' } });
    });

    expect(screen.getByRole('dialog', { name: /signal found/i })).toBeInTheDocument();

    // The awoo button counter should show "0" before clicking
    const awooButton = screen.getByRole('button', { name: /awoo!/i });
    expect(awooButton).toHaveTextContent('0');

    await act(async () => {
      fireEvent.click(awooButton);
    });

    // After clicking, counter should show "1"
    expect(awooButton).toHaveTextContent('1');
  });

  it('keeps the viewed turn unchanged when switching between planets', async () => {
    render(<Home />);

    // Colonize P2 from Outpost Ship on T1 (16 ticks default -> P2 starts on T17)
    fireEvent.click(screen.getByRole('button', { name: /outpost ship: colonize/i }));
    fireEvent.click(screen.getByRole('button', { name: /launch colonization/i }));

    // New planet starts on T17; advance viewed turn to T25
    const turnInput = screen.getByLabelText(/^Turn$/i) as HTMLInputElement;
    expect(turnInput.value).toBe('17');

    fireEvent.change(turnInput, { target: { value: '25' } });
    expect(turnInput.value).toBe('25');

    // Switch back to Homeworld (P1) — viewed turn must stay T25, not reset to T1
    fireEvent.click(screen.getByRole('button', { name: /Switch to P1/i }));
    expect((screen.getByLabelText(/^Turn$/i) as HTMLInputElement).value).toBe('25');

    // Switch back to P2 — viewed turn must still be T25
    fireEvent.click(screen.getByRole('button', { name: /Switch to P2/i }));
    expect((screen.getByLabelText(/^Turn$/i) as HTMLInputElement).value).toBe('25');
  });
});
