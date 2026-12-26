"use client";

import React from "react";
import { Link2, Save, Upload } from "lucide-react";
import { BuildListSelector } from "./BuildListSelector";

const INFINITE_CONFLICT_URL = "https://www.infiniteconflict.com/";

export interface PlannerHeaderProps {
  shareListName: string;
  shareAuthor: string;
  onShareListNameChange: (value: string) => void;
  onShareAuthorChange: (value: string) => void;
  onCopyShareLink: () => void;
  onOpenSaves: () => void;
  onOpenExport: () => void;
  onRestoreSave: (encoded: string, label: string, options?: { shared?: boolean }) => void;
}

export function PlannerHeader({
  shareListName,
  shareAuthor,
  onShareListNameChange,
  onShareAuthorChange,
  onCopyShareLink,
  onOpenSaves,
  onOpenExport,
  onRestoreSave,
}: PlannerHeaderProps) {
  return (
    <header className="border-b border-filament/70">
      <div className="mx-auto flex max-w-[1800px] flex-wrap items-center gap-x-6 gap-y-3 px-4 pt-4 md:px-6">
        <h1 className="flex items-center gap-2.5 font-display text-lg font-extrabold uppercase tracking-[0.08em] text-ink md:text-xl">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rotate-45 bg-halpha shadow-[0_0_12px_rgba(242,80,140,0.8)]"
          />
          <a
            href={INFINITE_CONFLICT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-sm hover:text-halpha-soft"
          >
            Infinite Conflict Simulator
          </a>
        </h1>
        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <button
            type="button"
            onClick={onCopyShareLink}
            className="btn btn-primary flex-1 sm:flex-none"
            title="Copy a share link that opens this build list"
          >
            <Link2 aria-hidden="true" />
            Copy share link
          </button>
          <button
            type="button"
            onClick={onOpenSaves}
            className="btn btn-secondary flex-1 sm:flex-none"
            title="Save, load, and import plans (stored on this device)"
          >
            <Save aria-hidden="true" />
            Saves
          </button>
          <button
            type="button"
            onClick={onOpenExport}
            className="btn btn-secondary flex-1 sm:flex-none"
            title="Export build list"
          >
            <Upload aria-hidden="true" />
            Export
          </button>
        </div>
      </div>

      <div className="mx-auto grid max-w-[1800px] gap-3 px-4 py-3 md:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-end">
        <BuildListSelector onRestore={onRestoreSave} />
        <div className="grid grid-cols-2 gap-2">
          <label className="block min-w-0">
            <span className="eyebrow mb-1 block">List name</span>
            <input
              type="text"
              value={shareListName}
              onChange={(e) => onShareListNameChange(e.target.value)}
              placeholder="Build list"
              className="field"
            />
          </label>
          <label className="block min-w-0">
            <span className="eyebrow mb-1 block">Author</span>
            <input
              type="text"
              value={shareAuthor}
              onChange={(e) => onShareAuthorChange(e.target.value)}
              placeholder="Commander"
              className="field"
            />
          </label>
        </div>
      </div>
    </header>
  );
}
