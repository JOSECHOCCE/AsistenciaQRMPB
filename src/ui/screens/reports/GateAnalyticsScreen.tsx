'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowUpRight, ChevronRight, LogIn } from 'lucide-react';
import {
  fetchAdminSnapshot,
  fetchGateSeries,
  type AdminSnapshot,
  type GateSeriesDay,
  type UnifiedSectionRow,
  type WorkspaceSchool,
} from '@/ui/lib/workspace-api';
import { AnimatedNumber } from '@/ui/components/AnimatedNumber';
import { SectionDrawer } from '@/ui/components/SectionDrawer';

interface GateAnalyticsScreenProps {
  school: WorkspaceSchool;
  refreshToken: number;
  onNavigateModule: (target: string) => void;
}

type MetricKey = 'entries' | 'onTime' | 'late' | 'missing';
type ShiftKey = 'ALL' | 'MANANA' | 'TARDE';
type RangeDays = 7 | 14 | 30;

function formatDayFull(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const formatted = new Intl.DateTimeFormat('es-PE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatShortDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso.slice(5);
  const parts = new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  }).format(d);
  return parts.replace('.', '');
}

function formatMonthTitle(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 7);
  const formatted = new Intl.DateTimeFormat('es-PE', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function shiftDaysIso(iso: string, deltaDays: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function monthStartIso(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

function buildMonthWeekdays(monthAnchorIso: string, maxIso: string): Array<Array<{ iso: string; dayNum: string; future: boolean } | null>> {
  const year = Number(monthAnchorIso.slice(0, 4));
  const month = Number(monthAnchorIso.slice(5, 7)) - 1;
  const first = new Date(Date.UTC(year, month, 1, 12));
  const lastDay = new Date(Date.UTC(year, month + 1, 0, 12)).getUTCDate();

  const weeks: Array<Array<{ iso: string; dayNum: string; future: boolean } | null>> = [];
  let row: Array<{ iso: string; dayNum: string; future: boolean } | null> = [null, null, null, null, null];

  for (let d = 1; d <= lastDay; d++) {
    const cur = new Date(Date.UTC(year, month, d, 12));
    const dow = cur.getUTCDay(); // 0 Sun .. 6 Sat
    if (dow === 0 || dow === 6) continue;
    const colIdx = dow - 1; // 0 Mon .. 4 Fri
    if (colIdx === 0 && row.some((c) => c !== null)) {
      weeks.push(row);
      row = [null, null, null, null, null];
    }
    const iso = cur.toISOString().slice(0, 10);
    row[colIdx] = {
      iso,
      dayNum: String(d).padStart(2, '0'),
      future: iso > maxIso,
    };
  }
  if (row.some((c) => c !== null)) weeks.push(row);
  return weeks;
}

function readSeriesForShift(d: GateSeriesDay, shift: ShiftKey) {
  if (shift === 'MANANA') {
    const entries = d.morningEntries;
    const expected = d.morningExpected;
    const late = d.morningLate;
    const onTime = Math.max(0, entries - late);
    const missing = Math.max(0, expected - entries);
    return { entries, expected, onTime, late, missing };
  }
  if (shift === 'TARDE') {
    const entries = d.afternoonEntries;
    const expected = d.afternoonExpected;
    const late = d.afternoonLate;
    const onTime = Math.max(0, entries - late);
    const missing = Math.max(0, expected - entries);
    return { entries, expected, onTime, late, missing };
  }
  return {
    entries: d.entries,
    expected: d.expected,
    onTime: d.onTime,
    late: d.late,
    missing: Math.max(0, d.expected - d.entries),
  };
}

export function GateAnalyticsScreen({
  school,
  refreshToken,
  onNavigateModule,
}: GateAnalyticsScreenProps) {
  const [selectedDay, setSelectedDay] = useState<string>(school.day);
  const [activeMetric, setActiveMetric] = useState<MetricKey>('entries');
  const [shiftFilter, setShiftFilter] = useState<ShiftKey>('ALL');
  const [rangeDays, setRangeDays] = useState<RangeDays>(14);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  const [seriesAll, setSeriesAll] = useState<GateSeriesDay[]>([]);
  const [loadingSnap, setLoadingSnap] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeDrawerSection, setActiveDrawerSection] = useState<UnifiedSectionRow | null>(null);

  // Fetch selected day's snapshot
  useEffect(() => {
    const controller = new AbortController();
    setLoadingSnap(true);
    setErrorMsg(null);
    fetchAdminSnapshot(school, selectedDay, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setSnapshot(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setErrorMsg(err instanceof Error ? err.message : 'No se pudo consultar el estado del día.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSnap(false);
      });
    return () => controller.abort();
  }, [school, selectedDay, refreshToken]);

  // Fetch up to 60 days of real Gate daily counts (covers 7D, 14D, 30D + full current month heatmap in 1 query!)
  useEffect(() => {
    const controller = new AbortController();
    const mStart = monthStartIso(selectedDay);
    const lookback = shiftDaysIso(school.day, -50);
    const fromIso = mStart < lookback ? mStart : lookback;
    fetchGateSeries(school.id, fromIso, school.day, controller.signal)
      .then((days) => {
        if (!controller.signal.aborted) setSeriesAll(days);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSeriesAll([]);
      });
    return () => controller.abort();
  }, [school.id, school.day, selectedDay, refreshToken]);

  const previousRecordedDay = seriesAll.reduce((latest, item) =>
    item.day < school.day && item.day > latest ? item.day : latest, '');

  const morningSections = useMemo(
    () =>
      (snapshot?.sections || []).filter(
        (s) => s.shiftName.toLowerCase().includes('ma') || s.levelName.toLowerCase().includes('prim')
      ),
    [snapshot]
  );

  const afternoonSections = useMemo(
    () =>
      (snapshot?.sections || []).filter(
        (s) => s.shiftName.toLowerCase().includes('tar') || s.levelName.toLowerCase().includes('sec')
      ),
    [snapshot]
  );

  const morningTotals = useMemo(() => {
    const expected = morningSections.reduce((a, r) => a + r.expected, 0);
    const entries = morningSections.reduce((a, r) => a + r.gateEntries, 0);
    const pending = morningSections.reduce((a, r) => a + r.gatePending, 0);
    const state = morningSections[0]?.gateState || 'NOT_STARTED';
    return { expected, entries, pending, state };
  }, [morningSections]);

  const afternoonTotals = useMemo(() => {
    const expected = afternoonSections.reduce((a, r) => a + r.expected, 0);
    const entries = afternoonSections.reduce((a, r) => a + r.gateEntries, 0);
    const pending = afternoonSections.reduce((a, r) => a + r.gatePending, 0);
    const state = afternoonSections[0]?.gateState || 'NOT_STARTED';
    return { expected, entries, pending, state };
  }, [afternoonSections]);

  // Build live day telemetry values for the 4 unified metric tabs
  const totalExpected = snapshot?.totalExpected ?? 0;
  const totalEntries = snapshot?.totalEntries ?? 0;
  const totalOnTime = snapshot?.totalOnTime ?? 0;
  const totalLate = snapshot?.totalLate ?? 0;
  const totalMissing = Math.max(0, totalExpected - totalEntries);
  const entryPct = totalExpected > 0 ? ((totalEntries / totalExpected) * 100).toFixed(1) : '0.0';
  const punctualityPct = totalEntries > 0 ? ((totalOnTime / totalEntries) * 100).toFixed(1) : '0.0';

  // Build visible series for the Spline Chart (last N school days from real DB + selectedDay if missing)
  const chartDays = useMemo(() => {
    const list = [...seriesAll];
    if (snapshot && !list.some((d) => d.day === selectedDay) && selectedDay === school.day) {
      list.push({
        day: selectedDay,
        expected: totalExpected,
        entries: totalEntries,
        onTime: totalOnTime,
        late: totalLate,
        morningExpected: morningTotals.expected,
        morningEntries: morningTotals.entries,
        morningLate: morningSections.reduce((a, s) => a + s.gateLate, 0),
        afternoonExpected: afternoonTotals.expected,
        afternoonEntries: afternoonTotals.entries,
        afternoonLate: afternoonSections.reduce((a, s) => a + s.gateLate, 0),
      });
    }
    const maxCount = rangeDays === 7 ? 7 : rangeDays === 14 ? 10 : 20;
    return list.slice(-maxCount);
  }, [
    seriesAll,
    snapshot,
    selectedDay,
    school.day,
    totalExpected,
    totalEntries,
    totalOnTime,
    totalLate,
    morningTotals,
    afternoonTotals,
    morningSections,
    afternoonSections,
    rangeDays,
  ]);

  // Compute SVG geometry for the 2026 Precision Spline Chart
  const chartModel = useMemo(() => {
    const W = 680;
    const H = 216;
    const padL = 36;
    const padR = 16;
    const padT = 22;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const mapped = chartDays.map((d) => {
      const s = readSeriesForShift(d, shiftFilter);
      const val =
        activeMetric === 'entries'
          ? s.entries
          : activeMetric === 'onTime'
            ? s.onTime
            : activeMetric === 'late'
              ? s.late
              : s.missing;
      return { day: d.day, ...s, val };
    });

    const maxExpected = Math.max(
      10,
      ...mapped.map((m) => (activeMetric === 'late' || activeMetric === 'missing' ? Math.max(m.val + 2, 10) : m.expected))
    );
    const yMax = Math.ceil(maxExpected / 10) * 10;

    const points = mapped.map((m, idx) => {
      const x =
        mapped.length === 1
          ? padL + plotW / 2
          : padL + (idx / (mapped.length - 1)) * plotW;
      const y = padT + plotH - (Math.min(yMax, m.val) / yMax) * plotH;
      const lateH = m.late > 0 ? Math.min(34, Math.max(6, (m.late / Math.max(6, yMax * 0.25)) * 28)) : 0;
      return { ...m, x, y, lateH };
    });

    const avg =
      mapped.length > 0
        ? Math.round(mapped.reduce((a, b) => a + b.val, 0) / mapped.length)
        : 0;
    const avgY = padT + plotH - (Math.min(yMax, avg) / yMax) * plotH;

    const linePath = buildSmoothPath(points);
    const areaPath =
      points.length > 1
        ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
        : '';

    const yTicks = [yMax, Math.round((yMax * 2) / 3), Math.round(yMax / 3), 0];
    return { W, H, padL, padT, plotH, yMax, yTicks, points, avg, avgY, linePath, areaPath };
  }, [chartDays, shiftFilter, activeMetric]);

  // Monthly Heatmap Data for selectedDay's month
  const heatmapModel = useMemo(() => {
    const byDay = new Map(seriesAll.map((d) => [d.day, d]));
    const weeks = buildMonthWeekdays(selectedDay, school.day);
    const monthPrefix = selectedDay.slice(0, 7);
    const monthDays = seriesAll.filter((d) => d.day.startsWith(monthPrefix) && d.expected > 0);
    const monthRate =
      monthDays.length > 0
        ? (
            (monthDays.reduce((a, d) => a + d.entries, 0) /
              monthDays.reduce((a, d) => a + d.expected, 0)) *
            100
          ).toFixed(1)
        : null;
    return { weeks, byDay, monthRate };
  }, [seriesAll, selectedDay, school.day]);

  const activePointIdx =
    hoveredIdx !== null && hoveredIdx < chartModel.points.length
      ? hoveredIdx
      : chartModel.points.length > 0
        ? Math.max(0, chartModel.points.findIndex((p) => p.day === selectedDay) >= 0
            ? chartModel.points.findIndex((p) => p.day === selectedDay)
            : chartModel.points.length - 1)
        : -1;
  const activePoint = activePointIdx >= 0 ? chartModel.points[activePointIdx] : null;

  const shiftStatusLabel = (st: string) => {
    if (st === 'OPEN') return 'abierta';
    if (st === 'CLOSED') return 'cerrada';
    if (st === 'CLOSING') return 'en cierre';
    return 'por abrir';
  };

  function handlePointerGlow(e: React.PointerEvent<HTMLElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  }

  const metricTabs: Array<{ id: MetricKey; label: string; value: number; extra?: string; delta: string; deltaTone: string }> = [
    {
      id: 'entries',
      label: selectedDay === school.day ? 'Ingresos hoy' : 'Ingresos día',
      value: totalEntries,
      extra: `/ ${totalExpected}`,
      delta: `${entryPct}%`,
      deltaTone: 'text-wine',
    },
    {
      id: 'onTime',
      label: 'A tiempo',
      value: totalOnTime,
      delta: `${punctualityPct}%`,
      deltaTone: 'text-emerald-800',
    },
    {
      id: 'late',
      label: 'Tardanzas',
      value: totalLate,
      delta: totalLate === 0 ? 'Puntual' : `${totalLate} reg.`,
      deltaTone: totalLate > 0 ? 'text-[#9a4626]' : 'text-emerald-800',
    },
    {
      id: 'missing',
      label: 'Sin ingreso',
      value: totalMissing,
      delta: `${morningTotals.pending}M · ${afternoonTotals.pending}T`,
      deltaTone: 'text-ink-muted',
    },
  ];

  const metricTitle: Record<MetricKey, string> = {
    entries: 'Alumnos ingresados por día',
    onTime: 'Ingresos a tiempo por día',
    late: 'Tardanzas registradas por día',
    missing: 'Alumnos sin ingreso por día',
  };

  return (
    <div className="mx-auto max-w-[1160px] space-y-5 pb-12">
      {/* ====================================================================
          HEADER — SERENE EXECUTIVE BAR
         ==================================================================== */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-col justify-between gap-4 pt-1 sm:flex-row sm:items-end"
      >
        <div>
          <h1 className="font-serif text-[28px] font-medium leading-[1.15] tracking-[-0.03em] text-ink sm:text-[32px]">
            Análisis de Puerta
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[13px] text-ink-secondary">
            <span>{formatDayFull(selectedDay)}</span>
            <span className="text-wine/30">·</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-800">
              <span
                className={`h-2 w-2 rounded-full ${
                  morningTotals.state === 'OPEN' || afternoonTotals.state === 'OPEN'
                    ? 'bg-emerald-600'
                    : 'bg-wine/50'
                }`}
              />
              Mañana {shiftStatusLabel(morningTotals.state)} · Tarde {shiftStatusLabel(afternoonTotals.state)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="glass-control inline-flex rounded-xl p-1">
            {[
              { id: 'today', label: 'Hoy', day: school.day },
              ...(previousRecordedDay ? [{ id: 'prev', label: 'Jornada anterior registrada', day: previousRecordedDay }] : []),
            ].map((opt) => {
              const active = selectedDay === opt.day;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    if (!active) {
                      setSelectedDay(opt.day);
                      setHoveredIdx(null);
                    }
                  }}
                  className={`relative rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active ? 'text-wine' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="home-day-pill-v4"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-lg bg-white shadow-[0_1px_5px_rgba(72,18,34,0.12)]"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onNavigateModule('puerta')}
            className="btn-shine-pro inline-flex items-center gap-2 rounded-xl bg-wine px-4 py-2 text-xs font-semibold text-white shadow-[0_8px_20px_-10px_rgba(122,36,58,0.55)] transition-all hover:bg-wine-hover active:scale-[0.98]"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>Ir a Control de puerta</span>
          </button>
        </div>
      </motion.section>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-xs text-rose-900"
        >
          {errorMsg}
        </div>
      )}

      {/* ====================================================================
          ROW 1 — ASYMMETRIC 8 : 4 STUDIO
          Left: Unified Interactive Metric Ribbon + Precision Area Spline
          Right: Monthly Density Heatmap (Pulso Mensual) + Shift Split
         ==================================================================== */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* LEFT PANEL (8 cols) — Unified Telemetry (Stripe / Vercel Pattern) */}
        <motion.section
          aria-label="Telemetría diaria de ingresos en Puerta"
          onPointerMove={handlePointerGlow}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          className="precision-surface spotlight-surface flex flex-col overflow-hidden rounded-[20px] lg:col-span-8"
        >
          {/* Integrated 4-Tab Interactive Metric Ribbon */}
          <div
            role="tablist"
            aria-label="Indicadores de puerta"
            className="grid grid-cols-2 divide-x divide-y divide-wine/[0.08] border-b border-wine/[0.08] sm:grid-cols-4 sm:divide-y-0"
          >
            {metricTabs.map((mt) => {
              const active = activeMetric === mt.id;
              return (
                <button
                  key={mt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveMetric(mt.id)}
                  className={`relative px-5 py-4 text-left transition-colors ${
                    active ? 'bg-white/95' : 'bg-canvas/40 hover:bg-white/70'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="telemetry-active-accent"
                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                      className="absolute inset-x-0 top-0 h-[3px] bg-wine"
                    />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs ${
                        active ? 'font-semibold text-wine' : 'font-medium text-ink-secondary'
                      }`}
                    >
                      {mt.label}
                    </span>
                    <span className={`font-mono text-[11px] font-semibold tabular-nums ${mt.deltaTone}`}>
                      {mt.delta}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span className="font-serif text-[30px] font-medium leading-none tracking-[-0.03em] text-ink tabular-nums">
                      <AnimatedNumber value={mt.value} />
                    </span>
                    {mt.extra && (
                      <span className="text-xs font-medium text-ink-muted tabular-nums">
                        {mt.extra}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Chart Header & Inline Controls */}
          <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-semibold text-ink">{metricTitle[activeMetric]}</h2>
                <span className="rounded-full bg-wine-soft px-2.5 py-0.5 font-mono text-[11px] font-bold text-wine tabular-nums">
                  Prom. {chartModel.avg} / día
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg bg-subtle/80 p-0.5 text-[11px]">
                  {(
                    [
                      { id: 'ALL', label: 'Todos' },
                      { id: 'MANANA', label: 'Mañana' },
                      { id: 'TARDE', label: 'Tarde' },
                    ] as const
                  ).map((sh) => (
                    <button
                      key={sh.id}
                      type="button"
                      onClick={() => setShiftFilter(sh.id)}
                      className={`rounded-md px-2.5 py-1 font-medium transition-all ${
                        shiftFilter === sh.id
                          ? 'bg-white font-semibold text-wine shadow-xs'
                          : 'text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {sh.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex rounded-lg bg-subtle/80 p-0.5 text-[11px]">
                  {([7, 14, 30] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setRangeDays(r);
                        setHoveredIdx(null);
                      }}
                      className={`rounded-md px-2.5 py-1 font-mono font-medium transition-all ${
                        rangeDays === r
                          ? 'bg-white font-bold text-wine shadow-xs'
                          : 'text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {r}D
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Interactive Precision SVG Area Spline + Micro-Pulse Baseline */}
            <div className="relative mt-4">
              {chartModel.points.length === 0 ? (
                <div className="flex h-[216px] items-center justify-center rounded-xl bg-canvas/50 text-xs text-ink-muted">
                  Sin jornadas registradas en el rango seleccionado.
                </div>
              ) : (
                <>
                  <svg
                    viewBox={`0 0 ${chartModel.W} ${chartModel.H}`}
                    className="h-[224px] w-full overflow-visible select-none"
                    onMouseLeave={() => setHoveredIdx(null)}
                  >
                    <defs>
                      <linearGradient id="gateAreaFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#7a243a" stopOpacity="0.20" />
                        <stop offset="70%" stopColor="#e8b49a" stopOpacity="0.06" />
                        <stop offset="100%" stopColor="#7a243a" stopOpacity="0.0" />
                      </linearGradient>
                      <linearGradient id="gateStrokeGrad" x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor="#9a364f" />
                        <stop offset="70%" stopColor="#7a243a" />
                        <stop offset="100%" stopColor="#b85332" />
                      </linearGradient>
                    </defs>

                    {/* Horizontal Grid Lines + Y-Axis Student Counts */}
                    {chartModel.yTicks.map((tick, i) => {
                      const y =
                        chartModel.padT +
                        chartModel.plotH -
                        (tick / chartModel.yMax) * chartModel.plotH;
                      return (
                        <g key={i}>
                          <line
                            x1={chartModel.padL}
                            y1={y}
                            x2={chartModel.W - 10}
                            y2={y}
                            stroke="#7a243a"
                            strokeOpacity={tick === 0 ? 0.14 : 0.07}
                            strokeWidth="1"
                          />
                          <text
                            x={0}
                            y={y + 3.5}
                            fill="#786760"
                            fontSize="10"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {tick}
                          </text>
                        </g>
                      );
                    })}

                    {/* Dotted Period Average Benchmark */}
                    {chartModel.avg > 0 && (
                      <g>
                        <line
                          x1={chartModel.padL}
                          y1={chartModel.avgY}
                          x2={chartModel.W - 10}
                          y2={chartModel.avgY}
                          stroke="#b85332"
                          strokeOpacity="0.48"
                          strokeWidth="1.2"
                          strokeDasharray="4 4"
                        />
                        <text
                          x={chartModel.W - 62}
                          y={chartModel.avgY - 5}
                          fill="#b85332"
                          fontSize="9.5"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          Prom. {chartModel.avg}
                        </text>
                      </g>
                    )}

                    {/* Baseline Tardanzas Micro-Pulse Ticks */}
                    {chartModel.points.map((pt, idx) =>
                      pt.lateH > 0 ? (
                        <rect
                          key={`late-${pt.day}`}
                          x={pt.x - 2.5}
                          y={chartModel.padT + chartModel.plotH - pt.lateH}
                          width={5}
                          height={pt.lateH}
                          rx={2.5}
                          fill={idx === activePointIdx ? '#c67b1b' : '#e09c7c'}
                          opacity={idx === activePointIdx ? 1 : 0.8}
                        />
                      ) : null
                    )}

                    {/* Smooth Gradient Area & Crisp Curve */}
                    {chartModel.areaPath && (
                      <motion.path
                        d={chartModel.areaPath}
                        fill="url(#gateAreaFill)"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.35 }}
                      />
                    )}
                    {chartModel.linePath && (
                      <motion.path
                        d={chartModel.linePath}
                        fill="none"
                        stroke="url(#gateStrokeGrad)"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        initial={{ pathLength: 0.2, opacity: 0.4 }}
                        animate={{ pathLength: 1, opacity: 1 }}
                        transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
                      />
                    )}

                    {/* Vertical Crosshair & Focal Dot */}
                    {activePoint && (
                      <g>
                        <line
                          x1={activePoint.x}
                          y1={chartModel.padT - 6}
                          x2={activePoint.x}
                          y2={chartModel.padT + chartModel.plotH}
                          stroke="#7a243a"
                          strokeOpacity="0.34"
                          strokeWidth="1.2"
                          strokeDasharray="3 3"
                        />
                        <circle cx={activePoint.x} cy={activePoint.y} r="10" fill="#7a243a" fillOpacity="0.14" />
                        <circle
                          cx={activePoint.x}
                          cy={activePoint.y}
                          r="4.8"
                          fill="#ffffff"
                          stroke="#7a243a"
                          strokeWidth="2.5"
                        />
                      </g>
                    )}

                    {/* Interactive Invisible Hit Columns + X-Axis Labels */}
                    {chartModel.points.map((pt, idx) => {
                      const colW =
                        chartModel.points.length > 1
                          ? (chartModel.W - chartModel.padL - 16) / (chartModel.points.length - 1)
                          : 80;
                      const showLabel =
                        chartModel.points.length <= 10 ||
                        idx % 2 === 0 ||
                        idx === chartModel.points.length - 1;
                      const isFocus = idx === activePointIdx || pt.day === selectedDay;
                      return (
                        <g key={pt.day}>
                          {showLabel && (
                            <text
                              x={pt.x}
                              y={chartModel.H - 4}
                              textAnchor="middle"
                              fill={isFocus ? '#7a243a' : '#786760'}
                              fontSize="10"
                              fontWeight={isFocus ? '700' : '500'}
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {pt.day === school.day ? 'Hoy' : formatShortDate(pt.day)}
                            </text>
                          )}
                          <rect
                            x={pt.x - colW / 2}
                            y={0}
                            width={colW}
                            height={chartModel.H}
                            fill="transparent"
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredIdx(idx)}
                            onClick={() => setSelectedDay(pt.day)}
                          />
                        </g>
                      );
                    })}
                  </svg>

                  {/* Crisp Floating Crosshair Popover */}
                  {activePoint && (
                    <div
                      className="pointer-events-none absolute top-2 z-10 w-[198px] rounded-xl border border-wine/18 bg-white/95 px-3.5 py-2.5 shadow-[0_12px_28px_-12px_rgba(72,18,34,0.22)] backdrop-blur-md transition-all duration-150"
                      style={{
                        left:
                          activePoint.x > chartModel.W * 0.58
                            ? `calc(${(activePoint.x / chartModel.W) * 100}% - 210px)`
                            : `calc(${(activePoint.x / chartModel.W) * 100}% + 14px)`,
                      }}
                    >
                      <div className="flex items-center justify-between border-b border-wine/8 pb-1.5">
                        <span className="text-[11px] font-bold text-ink">
                          {activePoint.day === school.day ? 'Hoy' : formatShortDate(activePoint.day)}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-wine tabular-nums">
                          {activePoint.expected > 0
                            ? `${((activePoint.entries / activePoint.expected) * 100).toFixed(1)}%`
                            : '0%'}
                        </span>
                      </div>
                      <div className="mt-1.5 space-y-1 text-[11px]">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 text-ink-secondary">
                            <span className="h-1.5 w-1.5 rounded-full bg-wine" />
                            Ingresos
                          </span>
                          <strong className="font-mono font-bold text-ink tabular-nums">
                            {activePoint.entries} alumnos
                          </strong>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 text-ink-secondary">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#e09c7c]" />
                            Tardanzas
                          </span>
                          <strong className="font-mono font-bold text-ink tabular-nums">
                            {activePoint.late} alumnos
                          </strong>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 text-ink-secondary">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#c5b9b0]" />
                            Sin ingreso
                          </span>
                          <strong className="font-mono font-bold text-ink tabular-nums">
                            {activePoint.missing} alumnos
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-[2.5px] w-3 rounded-full bg-wine" />
                  Total diario
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-1.5 rounded-full bg-[#e09c7c]" />
                  Tardanzas (pulso inferior)
                </span>
              </div>
              <span>Haz clic en un día para inspeccionar sus secciones</span>
            </div>
          </div>
        </motion.section>

        {/* RIGHT PANEL (4 cols) — Pulso Mensual (Weekday Density Heatmap + Shift Split) */}
        <motion.section
          aria-label="Pulso mensual de asistencia en Puerta"
          onPointerMove={handlePointerGlow}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.42, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
          className="precision-surface spotlight-surface flex flex-col justify-between rounded-[20px] p-5 lg:col-span-4"
        >
          <div>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-serif text-[18px] font-medium tracking-[-0.02em] text-ink">
                  Pulso mensual
                </h2>
                <p className="text-[11.5px] text-ink-muted">
                  {formatMonthTitle(selectedDay)} · Días lectivos
                </p>
              </div>
              {heatmapModel.monthRate && (
                <span className="font-mono text-xs font-bold text-wine tabular-nums">
                  {heatmapModel.monthRate}%
                </span>
              )}
            </div>

            {/* Weekday Header */}
            <div className="mt-4 grid grid-cols-5 gap-1.5 text-center font-mono text-[10.5px] font-medium text-ink-muted">
              {['Lun', 'Mar', 'Mié', 'Jue', 'Vie'].map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>

            {/* Weekday Heatmap Cells */}
            <div className="mt-2 space-y-1.5">
              {heatmapModel.weeks.map((week, wIdx) => (
                <div key={wIdx} className="grid grid-cols-5 gap-1.5">
                  {week.map((cell, cIdx) => {
                    if (!cell) return <div key={cIdx} className="h-[44px]" />;
                    const rec = heatmapModel.byDay.get(cell.iso);
                    const val = rec ? readSeriesForShift(rec, shiftFilter).entries : null;
                    const exp = rec ? readSeriesForShift(rec, shiftFilter).expected : 0;
                    const ratio = val !== null && exp > 0 ? val / exp : 0;
                    const isSelected = cell.iso === selectedDay;

                    let cellTone = 'bg-[#f4efea] text-[#9b8d85]';
                    if (val !== null && val > 0) {
                      if (ratio >= 0.95) cellTone = 'bg-[#7a243a] text-white';
                      else if (ratio >= 0.88) cellTone = 'bg-[#a4425b] text-white';
                      else if (ratio >= 0.75) cellTone = 'bg-[#e7b9c3] text-[#481222]';
                      else cellTone = 'bg-[#f7e1d7] text-[#7a243a]';
                    }

                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={cell.future}
                        onClick={() => {
                          if (!cell.future) {
                            setSelectedDay(cell.iso);
                            setHoveredIdx(null);
                          }
                        }}
                        title={
                          val !== null
                            ? `${formatDayFull(cell.iso)}: ${val}/${exp} alumnos`
                            : formatDayFull(cell.iso)
                        }
                        className={`flex h-[44px] flex-col items-center justify-center rounded-[10px] transition-transform ${cellTone} ${
                          isSelected ? 'ring-2 ring-wine ring-offset-1' : ''
                        } ${cell.future ? 'cursor-default opacity-45' : 'cursor-pointer hover:scale-[1.04]'}`}
                      >
                        <span className="text-[9.5px] font-medium opacity-80">{cell.dayNum}</span>
                        <span className="font-mono text-xs font-bold leading-tight tabular-nums">
                          {val !== null ? val : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="mt-3.5 flex items-center justify-between text-[10.5px] text-ink-muted">
              <span>Menor ingreso</span>
              <div className="flex items-center gap-1">
                {['#f7e1d7', '#e7b9c3', '#a4425b', '#7a243a'].map((c) => (
                  <span
                    key={c}
                    className="h-2.5 w-2.5 rounded-[3px]"
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <span>Asistencia plena</span>
            </div>
          </div>

          {/* Clean Shift Split Footer */}
          <div className="mt-4 grid grid-cols-2 divide-x divide-wine/10 border-t border-wine/10 pt-3.5">
            <div className="pr-3">
              <p className="text-[10px] font-bold uppercase tracking-[0.07em] text-ink-muted">
                Primaria · Mañana
              </p>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-[15px] font-bold text-ink tabular-nums">
                  {morningTotals.entries} / {morningTotals.expected}
                </span>
                <span className="font-mono text-[11px] font-bold text-emerald-800 tabular-nums">
                  {morningTotals.expected > 0
                    ? `${Math.round((morningTotals.entries / morningTotals.expected) * 100)}%`
                    : '0%'}
                </span>
              </div>
            </div>
            <div className="pl-4">
              <p className="text-[10px] font-bold uppercase tracking-[0.07em] text-ink-muted">
                Secundaria · Tarde
              </p>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-[15px] font-bold text-ink tabular-nums">
                  {afternoonTotals.entries} / {afternoonTotals.expected}
                </span>
                <span className="font-mono text-[11px] font-bold text-wine tabular-nums">
                  {afternoonTotals.expected > 0
                    ? `${Math.round((afternoonTotals.entries / afternoonTotals.expected) * 100)}%`
                    : '0%'}
                </span>
              </div>
            </div>
          </div>
        </motion.section>
      </div>

      {/* ====================================================================
          ROW 2 — ARCHITECTURAL HAIRLINE SECTION INDEX (ZERO NESTED CARDS)
          10-Student Micro-Ticks per Section (Left: Mañana | Right: Tarde)
         ==================================================================== */}
      <motion.section
        aria-labelledby="sections-gate-heading"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.44, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
        className="precision-surface overflow-hidden rounded-[20px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-wine/[0.08] px-6 py-4">
          <div className="flex flex-wrap items-baseline gap-3">
            <h2
              id="sections-gate-heading"
              className="font-serif text-[18px] font-medium tracking-[-0.02em] text-ink"
            >
              Ingresos por sección
            </h2>
            <span className="text-xs text-ink-muted">
              Cada trazo representa estudiantes a tiempo (borgoña), tardanza (durazno) o sin ingreso
            </span>
          </div>

          <button
            type="button"
            onClick={() => onNavigateModule('supervision')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-wine transition-colors hover:text-wine-hover"
          >
            <span>Reporte detallado</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {loadingSnap ? (
          <div className="grid grid-cols-1 gap-3 p-6 md:grid-cols-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-xl bg-subtle/60" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 divide-y divide-wine/[0.08] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            {[
              {
                title: 'PRIMARIA · MAÑANA',
                summary: `${morningTotals.entries} / ${morningTotals.expected} ingresos`,
                rows: morningSections,
              },
              {
                title: 'SECUNDARIA · TARDE',
                summary: `${afternoonTotals.entries} / ${afternoonTotals.expected} ingresos`,
                rows: afternoonSections,
              },
            ].map((wing) => (
              <div key={wing.title} className="flex flex-col">
                <div className="flex items-center justify-between border-b border-wine/[0.06] bg-canvas/65 px-6 py-2.5">
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                    {wing.title}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-wine tabular-nums">
                    {wing.summary}
                  </span>
                </div>

                <div className="divide-y divide-wine/[0.06]">
                  {wing.rows.length === 0 ? (
                    <div className="px-6 py-8 text-center text-xs text-ink-muted">
                      Sin secciones activas en este turno.
                    </div>
                  ) : (
                    wing.rows.map((sec) => {
                      const tickSlots = Math.min(12, Math.max(1, sec.expected || 10));
                      const scale = sec.expected > tickSlots ? tickSlots / sec.expected : 1;
                      const onTimeTicks = Math.round(sec.gateOnTime * scale);
                      const lateTicks = Math.min(
                        tickSlots - onTimeTicks,
                        Math.round(sec.gateLate * scale)
                      );

                      return (
                        <button
                          key={sec.sectionId}
                          type="button"
                          onPointerMove={handlePointerGlow}
                          onClick={() => setActiveDrawerSection(sec)}
                          className="spotlight-surface group flex w-full items-center justify-between gap-4 px-6 py-3.5 text-left transition-colors hover:bg-white/90"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13.5px] font-semibold text-ink transition-colors group-hover:text-wine">
                              {sec.label}
                            </p>
                            <p
                              className={`mt-0.5 text-[11px] ${
                                sec.gatePending === 0 && sec.expected > 0
                                  ? 'font-medium text-emerald-800'
                                  : 'text-ink-muted'
                              }`}
                            >
                              {sec.gatePending === 0 && sec.expected > 0
                                ? 'Asistencia completa'
                                : `${sec.gatePending} sin ingreso`}
                            </p>
                          </div>

                          {/* Discrete Student Micro-Ticks */}
                          <div
                            className="hidden items-center gap-1 sm:flex"
                            aria-hidden="true"
                          >
                            {Array.from({ length: tickSlots }).map((_, idx) => {
                              let cls = 'bg-[#e8dfd7]';
                              if (idx < onTimeTicks) cls = 'bg-wine';
                              else if (idx < onTimeTicks + lateTicks) cls = 'bg-[#e09c7c]';
                              return (
                                <span
                                  key={idx}
                                  className={`h-[18px] w-[7px] rounded-[3px] transition-transform group-hover:scale-y-105 ${cls}`}
                                />
                              );
                            })}
                          </div>

                          <div className="flex items-center gap-3">
                            <span className="font-mono text-xs font-bold text-ink tabular-nums">
                              {sec.gateEntries}/{sec.expected}
                            </span>
                            <span
                              className={`inline-flex min-w-[66px] items-center justify-center rounded-md px-2 py-0.5 text-[10.5px] font-semibold ${
                                sec.gateLate > 0
                                  ? 'bg-[#fdf3e3] text-[#784a0f]'
                                  : sec.gateEntries > 0
                                    ? 'bg-[#ebf5ee] text-[#1f5432]'
                                    : 'bg-subtle text-ink-muted'
                              }`}
                            >
                              {sec.gateLate > 0
                                ? `${sec.gateLate} tard.`
                                : sec.gateEntries > 0
                                  ? 'Puntual'
                                  : 'Por abrir'}
                            </span>
                            <ChevronRight className="h-4 w-4 text-ink-muted/60 transition-transform group-hover:translate-x-0.5 group-hover:text-wine" />
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </motion.section>

      {/* Gate-Focused Slide-Over Drawer with Live Pending Student List */}
      <SectionDrawer
        schoolId={school.id}
        dayIso={selectedDay}
        section={activeDrawerSection}
        dayLabel={formatDayFull(selectedDay)}
        onClose={() => setActiveDrawerSection(null)}
        onOpenModule={(mod) => {
          setActiveDrawerSection(null);
          onNavigateModule(mod);
        }}
      />
    </div>
  );
}
