"use client";

import React from 'react';
import { Building2, FlaskConical, Package, Rocket, Users, type LucideProps } from 'lucide-react';
import type { WorkbenchTab } from '../../lib/constants/lanes';

const LANE_ICONS: Record<WorkbenchTab, React.ComponentType<LucideProps>> = {
  building: Building2,
  ship: Rocket,
  colonist: Users,
  research: FlaskConical,
  cargo: Package,
};

interface LaneIconProps {
  laneId: WorkbenchTab;
  size?: number;
  className?: string;
}

/** One line-icon per production lane; decorative — pair it with the lane's text label. */
export function LaneIcon({ laneId, size = 16, className = '' }: LaneIconProps) {
  const Icon = LANE_ICONS[laneId];
  return <Icon width={size} height={size} className={className} aria-hidden="true" />;
}
