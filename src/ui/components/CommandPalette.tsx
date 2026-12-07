'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  CalendarClock,
  ClipboardCheck,
  DoorOpen,
  FileSpreadsheet,
  IdCard,
  LayoutDashboard,
  Search,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import { searchStudentsQuick, type StudentSearchHit } from '@/ui/lib/workspace-api';

export interface CommandTarget {
  id: string;
  label: string;
  hint: string;
  group: string;
  icon: React.ReactNode;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  schoolId: string;
  classEnabled?: boolean;
  onNavigate: (target: string, extra?: { studentId?: string }) => void;
}

export function CommandPalette({ open, onClose, schoolId, classEnabled = true, onNavigate }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [students, setStudents] = useState<StudentSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const commands: CommandTarget[] = [
    {
      id: 'inicio',
      label: 'Panel institucional',
      hint: classEnabled ? 'Resumen de Puerta y Aula' : 'Resumen de ingresos',
      group: 'Navegación',
      icon: <LayoutDashboard className="h-4 w-4" />,
      action: () => onNavigate('inicio'),
    },
    {
      id: 'puerta',
      label: 'Control de puerta',
      hint: 'Escáner QR, verificación fotográfica e ingresos del turno',
      group: 'Asistencia',
      icon: <DoorOpen className="h-4 w-4" />,
      action: () => onNavigate('puerta'),
    },
    {
      id: 'aula',
      label: 'Monitor de aulas',
      hint: 'Sesiones abiertas, avance y cierres por sección',
      group: 'Asistencia',
      icon: <ClipboardCheck className="h-4 w-4" />,
      action: () => onNavigate('aula'),
    },
    {
      id: 'supervision',
      label: 'Reportes',
      hint: classEnabled ? 'Ingresos por fecha y listas de aula' : 'Ingresos por fecha',
      group: 'Asistencia',
      icon: <ShieldCheck className="h-4 w-4" />,
      action: () => onNavigate('supervision'),
    },
    {
      id: 'estudiantes',
      label: 'Directorio de estudiantes',
      hint: 'Fichas, fotografías y estado activo',
      group: 'Comunidad',
      icon: <Users className="h-4 w-4" />,
      action: () => onNavigate('estudiantes'),
    },
    {
      id: 'importar',
      label: 'Importar padrón Excel',
      hint: 'Cargar archivo anual con autodetección y secciones',
      group: 'Comunidad',
      icon: <FileSpreadsheet className="h-4 w-4" />,
      action: () => onNavigate('importar'),
    },
    {
      id: 'carnets',
      label: 'Carnets y credenciales QR',
      hint: 'Emitir, descargar, reponer o revocar carnets',
      group: 'Comunidad',
      icon: <IdCard className="h-4 w-4" />,
      action: () => onNavigate('carnets'),
    },
    {
      id: 'familias',
      label: 'Apoderados y vínculos',
      hint: 'Volantes QR, importación Excel y portal familiar',
      group: 'Comunidad',
      icon: <Users className="h-4 w-4" />,
      action: () => onNavigate('familias'),
    },
    {
      id: 'horarios',
      label: 'Horarios y calendario',
      hint: 'Años lectivos, turnos, tolerancias y feriados',
      group: 'Configuración',
      icon: <CalendarClock className="h-4 w-4" />,
      action: () => onNavigate('horarios'),
    },
  ];
  const staticCommands = classEnabled ? commands : commands.filter(command => command.id !== 'aula');

  useEffect(() => {
    if (!open) {
      setQuery('');
      setStudents([]);
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !schoolId) return;
    const q = query.trim();
    if (q.length < 2) {
      setStudents([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const debounce = window.setTimeout(async () => {
      try {
        const hits = await searchStudentsQuick(schoolId, q, controller.signal);
        if (!controller.signal.aborted) setStudents(hits);
      } catch {
        // ignore abort
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 180);
    return () => {
      window.clearTimeout(debounce);
      controller.abort();
    };
  }, [open, query, schoolId]);

  const normalized = query.trim().toLowerCase();
  const filteredCommands = normalized
    ? staticCommands.filter(
        (c) =>
          c.label.toLowerCase().includes(normalized) ||
          c.hint.toLowerCase().includes(normalized) ||
          c.group.toLowerCase().includes(normalized)
      )
    : staticCommands;

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[11vh]">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => {
              onClose();
            }}
            className="fixed inset-0 bg-[#1e1216]/45 backdrop-blur-sm"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Buscador rápido institucional"
            initial={{ opacity: 0, y: -14, scale: 0.97, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -10, scale: 0.98, filter: 'blur(4px)' }}
            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
            className="glass-drawer relative z-10 w-full max-w-[580px] overflow-hidden rounded-3xl border border-white/85 shadow-[0_30px_80px_-20px_rgba(52,11,23,0.26)]"
          >
            <div className="flex items-center gap-3 border-b border-hairline px-4 py-3.5">
              <Search className="h-4.5 w-4.5 text-wine" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar estudiante por nombre o código, o saltar a un módulo…"
                className="w-full bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  onClose();
                }}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
                aria-label="Cerrar buscador"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[380px] overflow-y-auto p-2">
              {query.trim().length >= 2 && (
                <div className="mb-2">
                  <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Estudiantes {searching ? '· buscando…' : `· ${students.length}`}
                  </div>
                  {students.length > 0 ? (
                    <div className="space-y-0.5">
                      {students.map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            onNavigate('estudiantes', { studentId: st.id });
                            onClose();
                          }}
                          className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-wine-soft/75"
                        >
                          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-wine-soft text-wine">
                            <User className="h-4 w-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-ink">
                              {st.familyNames}, {st.givenNames}
                            </span>
                            <span className="block font-mono text-[11.5px] text-ink-muted">
                              {st.code}
                              {st.active ? '' : ' · Inactivo'}
                            </span>
                          </span>
                          <ArrowRight className="h-4 w-4 text-ink-muted opacity-0 transition-all group-hover:translate-x-0.5 group-hover:text-wine group-hover:opacity-100" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    !searching && (
                      <p className="px-3 py-2 text-xs text-ink-muted">
                        Sin coincidencias en el directorio para «{query.trim()}».
                      </p>
                    )
                  )}
                </div>
              )}

              <div>
                <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Accesos y módulos
                </div>
                <div className="space-y-0.5">
                  {filteredCommands.map((cmd) => (
                    <button
                      key={cmd.id}
                      type="button"
                      onClick={() => {
                        cmd.action();
                        onClose();
                      }}
                      className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-tint"
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-subtle text-wine transition-colors group-hover:bg-wine group-hover:text-white">
                        {cmd.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-ink">{cmd.label}</span>
                        <span className="block truncate text-xs text-ink-muted">{cmd.hint}</span>
                      </span>
                      <span className="rounded-md bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                        {cmd.group}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-hairline bg-tint px-4 py-2 text-[11px] text-ink-muted">
              <span>Navegación instantánea · I.E.P. María Parado de Bellido</span>
              <span className="font-mono">ESC para cerrar</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
