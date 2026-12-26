"use client";

import React from "react";

export interface WaitCodeModalProps {
  counts: { awoo: number; aroo: number };
  extendedViewUnlocked: boolean;
  extendedViewTurns: number;
  onChoose: (choice: "awoo" | "aroo") => void;
  onClose: () => void;
}

export function WaitCodeModal({
  counts,
  extendedViewUnlocked,
  extendedViewTurns,
  onChoose,
  onClose,
}: WaitCodeModalProps) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="wait-code-title">
      <div className="modal wait-code-shell max-w-md overflow-hidden p-6 text-center">
        <div className="wait-code-spark wait-code-spark-a" />
        <div className="wait-code-spark wait-code-spark-b" />
        <div className="wait-code-spark wait-code-spark-c" />

        <div className="relative z-10">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-panel border border-filament bg-veil font-display text-2xl font-extrabold text-halpha-soft">
            123
          </div>
          <h2 id="wait-code-title" className="modal-title mb-2 text-2xl">
            Signal found
          </h2>
          <p className="mx-auto mb-5 max-w-xs text-sm text-ink-2">
            Pick a response. The extended planning range is available after either signal is sent.
          </p>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onChoose("awoo")}
              className="wait-code-button rounded-panel border border-halpha/40 bg-halpha/10 px-4 py-4 text-lg font-bold text-ink transition-colors hover:bg-halpha/20"
            >
              <span>awoo!</span>
              <span className="mt-1 block text-sm text-halpha-soft">{counts.awoo}</span>
            </button>
            <button
              type="button"
              onClick={() => onChoose("aroo")}
              className="wait-code-button rounded-panel border border-oiii/40 bg-oiii/10 px-4 py-4 text-lg font-bold text-ink transition-colors hover:bg-oiii/20"
            >
              <span>aroo!</span>
              <span className="mt-1 block text-sm text-oiii">{counts.aroo}</span>
            </button>
          </div>

          {extendedViewUnlocked && (
            <div className="callout mt-5 border-l-res-food justify-center font-semibold">
              Planning range extended to T{extendedViewTurns}.
            </div>
          )}

          <button type="button" onClick={onClose} className="btn btn-ghost btn-sm mt-4">
            Continue planning
          </button>
        </div>
      </div>
    </div>
  );
}
