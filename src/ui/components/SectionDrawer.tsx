'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, Clock, DoorOpen, ShieldAlert, UserMinus, X } from 'lucide-react';
import {
  fetchGateSectionPending,
  type GatePendingPerson,
  type UnifiedSectionRow,
} from '@/ui/lib/workspace-api';

interface SectionDrawerProps {
  schoolId: string;
  dayIso: string;
  section: UnifiedSectionRow | null;
  dayLabel: string;
  onClose: () => void;
  onOpenModule: (module: 'puerta' | 'supervision') => void;
}

const GATE_STATE_TEXT: Record<string, string> = {
  NOT_STARTED: 'Turno por abrir',
  OPEN: 'Ingreso abierto',
  CLOSING: 'En cierre',
  CLOSED: 'Turno cerrado',
  NON_SCHOOL_DAY: 'Sin clases',
};

export function SectionDrawer({
  schoolId,
  dayIso,
  section,
  dayLabel,
  onClose,
  onOpenModule,
}: SectionDrawerProps) {
  const [pendingList, setPendingList] = useState<GatePendingPerson[]>([]);
  const [loadingPending, setLoadingPending] = useState(false);

  useEffect(() => {
    if (!section) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [section, onClose]);

  useEffect(() => {
    if (!section) {
      setPendingList([]);
      return;
    }
    const controller = new AbortController();
    setLoadingPending(true);
    fetchGateSectionPending(schoolId, dayIso, section.sectionId, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setPendingList(items);
      })
      .catch(() => {
        if (!controller.signal.aborted) setPendingList([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingPending(false);
      });
    return () => controller.abort();
  }, [schoolId, dayIso, section]);

  const gatePct =
    section && section.expected > 0
      ? Math.round((section.gateEntries / section.expected) * 100)
      : 0;

  return (
    <AnimatePresence>
      {section && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#1e1216]/30 backdrop-blur-[3px]"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={`Detalle de ingreso de ${section.label}`}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 34 }}
            className="glass-drawer relative z-10 flex h-full w-full max-w-[440px] flex-col border-l border-white/85 shadow-[-20px_0_60px_-15px_rgba(52,11,23,0.18)]"
          >
            <div className="flex items-start justify-between gap-4 border-b border-wine/10 px-6 py-5">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-wine-soft px-2.5 py-0.5 text-[11px] font-semibold text-wine">
                  {section.levelName} · {section.shiftName}
                </div>
                <h2 className="mt-2 font-serif text-2xl font-medium tracking-tight text-ink">
                  {section.label}
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">{dayLabel}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-hairline text-ink-secondary transition-colors hover:border-wine/30 hover:bg-wine-soft hover:text-wine"
                aria-label="Cerrar panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {/* Summary Strip */}
              <div className="rounded-2xl border border-wine/10 bg-white/80 p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                    <DoorOpen className="h-4 w-4 text-wine" />
                    Control de Puerta
                  </span>
                  <span className="rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                    {GATE_STATE_TEXT[section.gateState] || section.gateState}
                  </span>
                </div>

                <div className="mt-3 flex items-baseline justify-between">
                  <p className="font-serif text-3xl font-medium text-ink tabular-nums">
                    {section.gateEntries}
                    <span className="ml-1.5 font-sans text-sm font-normal text-ink-muted">
                      / {section.expected} ingresos
                    </span>
                  </p>
                  <span className="font-mono text-sm font-semibold text-wine tabular-nums">
                    {gatePct}%
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-3 divide-x divide-wine/10 rounded-xl border border-wine/8 bg-canvas/80 py-2.5 text-center">
                  <div>
                    <p className="font-mono text-sm font-bold text-ink tabular-nums">
                      {section.gateOnTime}
                    </p>
                    <p className="text-[10.5px] text-ink-muted">A tiempo</p>
                  </div>
                  <div>
                    <p className="font-mono text-sm font-bold text-[#9a4626] tabular-nums">
                      {section.gateLate}
                    </p>
                    <p className="text-[10.5px] text-ink-muted">Tardanzas</p>
                  </div>
                  <div>
                    <p className="font-mono text-sm font-bold text-ink-secondary tabular-nums">
                      {section.gatePending}
                    </p>
                    <p className="text-[10.5px] text-ink-muted">Sin ingreso</p>
                  </div>
                </div>

                {section.gateIncidents > 0 && (
                  <div className="mt-3 flex items-center gap-2 rounded-xl bg-[#fdf3e3] px-3 py-2 text-xs font-medium text-[#784a0f]">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    {section.gateIncidents} incidencia(s) registradas en puerta.
                  </div>
                )}
              </div>

              {/* Pending Students List */}
              <div>
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                    <UserMinus className="h-3.5 w-3.5 text-ink-muted" />
                    Sin ingreso registrado
                  </h3>
                  <span className="font-mono text-xs font-semibold text-ink-muted tabular-nums">
                    {loadingPending ? '…' : pendingList.length}
                  </span>
                </div>

                {loadingPending ? (
                  <div className="space-y-2">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-10 animate-pulse rounded-xl bg-subtle/70" />
                    ))}
                  </div>
                ) : pendingList.length === 0 ? (
                  <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/70 px-4 py-3 text-xs font-medium text-emerald-900">
                    Todos los estudiantes matriculados registraron ingreso en puerta.
                  </div>
                ) : (
                  <div className="divide-y divide-wine/8 overflow-hidden rounded-2xl border border-wine/10 bg-white/80">
                    {pendingList.map((st, idx) => (
                      <div
                        key={st.studentId || `${st.studentCode}-${idx}`}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                      >
                        <span className="truncate font-medium text-ink">{st.studentName}</span>
                        {st.studentCode && (
                          <span className="shrink-0 font-mono text-[11px] text-ink-muted">
                            {st.studentCode}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {section.lastEntry && (
                <div className="flex items-center gap-2 text-xs text-ink-muted">
                  <Clock className="h-3.5 w-3.5" />
                  <span>
                    Último ingreso:{' '}
                    <strong className="font-mono text-ink">
                      {new Date(section.lastEntry).toLocaleTimeString('es-PE', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </strong>
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 border-t border-wine/10 bg-canvas/70 px-6 py-4">
              <button
                type="button"
                onClick={() => onOpenModule('puerta')}
                className="btn-shine-pro flex items-center justify-center gap-2 rounded-xl bg-wine px-3 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-wine-hover"
              >
                <DoorOpen className="h-3.5 w-3.5" />
                Abrir Puerta
              </button>
              <button
                type="button"
                onClick={() => onOpenModule('supervision')}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-wine/15 bg-white px-3 py-2.5 text-xs font-semibold text-ink transition-colors hover:border-wine/35 hover:text-wine"
              >
                <span>Ver reporte</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
