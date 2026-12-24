"use client";

import React from 'react';
import { WORKBENCH_TABS, WORKBENCH_TAB_CONFIG, type WorkbenchTab } from '../lib/constants/lanes';
import { LaneIcon } from './ui/LaneIcon';

interface LaneTabsProps {
  activeTab: WorkbenchTab;
  onTabChange: (lane: WorkbenchTab) => void;
  /** Optional per-lane count shown after the label (e.g. unfinished queue entries). */
  counts?: Partial<Record<WorkbenchTab, number>>;
  className?: string;
}

/** The single lane switcher shared by the catalog and the queue (they always show the same lane). */
function LaneTabsInner({ activeTab, onTabChange, counts, className = '' }: LaneTabsProps) {
  return (
    <div className={`seg grid grid-cols-3 sm:inline-flex ${className}`} role="group" aria-label="Lane">
      {WORKBENCH_TABS.map((laneId) => {
        const count = counts?.[laneId] ?? 0;
        return (
          <button
            key={laneId}
            type="button"
            onClick={() => onTabChange(laneId)}
            aria-pressed={activeTab === laneId}
            className="seg-item px-1 text-[13px] sm:px-3.5 sm:text-sm"
          >
            <LaneIcon laneId={laneId} className="max-sm:hidden" />
            <span>{WORKBENCH_TAB_CONFIG[laneId].title}</span>
            {count > 0 && <span className="text-xs font-semibold text-ink-3">{count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export const LaneTabs = React.memo(LaneTabsInner);
