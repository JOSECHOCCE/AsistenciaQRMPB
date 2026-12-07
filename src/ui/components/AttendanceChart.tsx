'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { DayTrendPoint } from '@/ui/lib/workspace-api';
import { soundFX } from '@/ui/lib/sound';

interface AttendanceChartProps {
  points: DayTrendPoint[];
  activeDay: string;
  onSelectDay?: (dayIso: string) => void;
  loading?: boolean;
}

export function AttendanceChart({
  points,
  activeDay,
  onSelectDay,
  loading = false,
}: AttendanceChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (loading) {
    return (
      <div className="flex h-[210px] items-end gap-4 pt-6">
        {[68, 84, 79, 91, 88, 94].map((h, i) => (
          <div key={i} className="flex flex-1 flex-col items-center gap-2">
            <div
              className="w-full animate-pulse rounded-xl bg-subtle"
              style={{ height: `${h * 1.5}px` }}
            />
            <div className="h-3 w-10 animate-pulse rounded bg-subtle" />
          </div>
        ))}
      </div>
    );
  }

  if (!points.length) {
    return (
      <div className="flex h-[210px] items-center justify-center rounded-xl border border-dashed border-hairline bg-tint text-sm text-ink-muted">
        Aún no hay jornadas lectivas cerradas para graficar tendencia.
      </div>
    );
  }

  const activeHover = hoveredIdx !== null ? points[hoveredIdx] : null;

  return (
    <div className="relative">
      {/* Live Floating Metric Readout */}
      <div className="mb-4 flex min-h-[28px] flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-2 font-medium text-ink-secondary">
            <span className="h-2.5 w-2.5 rounded-full bg-wine" />
            Puerta
          </span>
          <span className="inline-flex items-center gap-2 font-medium text-ink-secondary">
            <span className="h-2.5 w-2.5 rounded-full bg-[#d48b6a]" />
            Aula
          </span>
        </div>

        <AnimatePresence mode="wait">
          {activeHover ? (
            <motion.div
              key={activeHover.day}
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.16 }}
              className="inline-flex items-center gap-3 rounded-full bg-subtle px-3 py-1 font-medium text-ink tabular-nums"
            >
              <span className="font-semibold text-wine">{activeHover.shortLabel}</span>
              <span>
                Puerta <strong>{activeHover.gateRate}%</strong> ({activeHover.gateEntries}/{activeHover.expected})
              </span>
              <span className="text-ink-muted">·</span>
              <span>
                Aula <strong>{activeHover.classRate}%</strong> ({activeHover.classPresent}/{activeHover.expected})
              </span>
            </motion.div>
          ) : (
            <motion.span
              key="hint"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-ink-muted"
            >
              Haz clic en cualquier jornada para inspeccionarla
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      {/* Animated Bars Stage */}
      <div className="relative grid h-[196px] grid-cols-6 items-end gap-3 pt-4 sm:gap-4">
        {/* Horizontal subtle guide lines */}
        <div className="pointer-events-none absolute inset-x-0 top-4 bottom-7 flex flex-col justify-between">
          {[100, 75, 50, 25].map((pct) => (
            <div key={pct} className="flex items-center gap-2">
              <span className="w-7 text-[10px] font-medium text-ink-muted/70 tabular-nums">
                {pct}%
              </span>
              <div className="h-px flex-1 bg-hairline/70" />
            </div>
          ))}
        </div>

        {points.map((pt, idx) => {
          const isSelected = pt.day === activeDay;
          const isHovered = hoveredIdx === idx;
          return (
            <button
              key={pt.day}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => {
                soundFX.tick();
                onSelectDay?.(pt.day);
              }}
              className={`group relative z-10 flex h-full flex-col items-center justify-end gap-2 rounded-xl px-1.5 pt-2 pb-1 transition-colors ${
                isSelected ? 'bg-wine-soft/75' : 'hover:bg-tint'
              }`}
            >
              <div className="flex h-[142px] w-full items-end justify-center gap-1.5 px-1">
                {/* Puerta Bar */}
                <div className="relative flex h-full w-full max-w-[20px] items-end overflow-hidden rounded-t-lg bg-subtle/70">
                  <motion.div
                    initial={{ height: 0 }}
                    animate={{ height: `${Math.max(6, pt.gateRate)}%` }}
                    transition={{
                      type: 'spring',
                      stiffness: 160,
                      damping: 22,
                      delay: idx * 0.055,
                    }}
                    className={`w-full rounded-t-lg transition-colors ${
                      isSelected || isHovered
                        ? 'bg-gradient-to-t from-[#581628] to-[#9b324e]'
                        : 'bg-gradient-to-t from-wine to-[#92324c]/90'
                    }`}
                  />
                </div>
                {/* Aula Bar */}
                <div className="relative flex h-full w-full max-w-[20px] items-end overflow-hidden rounded-t-lg bg-subtle/70">
                  <motion.div
                    initial={{ height: 0 }}
                    animate={{ height: `${Math.max(6, pt.classRate)}%` }}
                    transition={{
                      type: 'spring',
                      stiffness: 160,
                      damping: 22,
                      delay: idx * 0.055 + 0.06,
                    }}
                    className={`w-full rounded-t-lg transition-colors ${
                      isSelected || isHovered
                        ? 'bg-gradient-to-t from-[#c47553] to-[#ebb89e]'
                        : 'bg-gradient-to-t from-[#d48b6a] to-[#ecc0a8]'
                    }`}
                  />
                </div>
              </div>
              <span
                className={`text-[11px] font-medium tabular-nums transition-colors ${
                  isSelected
                    ? 'font-semibold text-wine'
                    : 'text-ink-muted group-hover:text-ink'
                }`}
              >
                {pt.shortLabel}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
