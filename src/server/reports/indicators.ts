import {
  ClassroomAttendanceIndicators,
  GateAttendanceIndicators,
  PunctualityIndicators,
  ReportMethodology,
} from '../contracts/dtos/report.js';

export const DEFAULT_REPORT_METHODOLOGY: ReportMethodology = {
  classroomFormula:
    '100 * P / (P + A) sobre resultados concluidos; ausencias justificadas incluidas en A sin descuento silencioso',
  coverageFormula:
    '100 * (P + A) / (P + A + Q) sobre universo evaluable (concluidos + pendientes)',
  gateFormula:
    '100 * E / (E + N) sobre jornadas concluidas normales; exentos y abiertos reportados aparte',
  punctualityFormula:
    '100 * T / (T + O) sobre registros con clasificación válida; U (indeterminados) expuestos aparte y no imputados como puntuales',
  zeroDenominatorRule: 'Denominador cero produce N/A (representado como null en API)',
  justifiedAbsenceRule:
    'La falta justificada permanece en el cómputo de ausencias y no se descuenta silenciosamente',
};

export function calculatePunctualityIndicators(
  onTime: number,
  late: number,
  undetermined: number
): PunctualityIndicators {
  const safeOnTime = Math.max(0, Math.floor(onTime));
  const safeLate = Math.max(0, Math.floor(late));
  const safeUndetermined = Math.max(0, Math.floor(undetermined));

  const classifiableTotal = safeOnTime + safeLate;
  const lateRate =
    classifiableTotal === 0
      ? null
      : Number(((safeLate / classifiableTotal) * 100).toFixed(2));

  return {
    onTime: safeOnTime,
    late: safeLate,
    undetermined: safeUndetermined,
    classifiableTotal,
    lateRate,
  };
}

export function calculateClassroomIndicators(counts: {
  present: number;
  absentJustified: number;
  absentUnjustified: number;
  exempt: number;
  pending: number;
  onTime?: number;
  late?: number;
  undetermined?: number;
}): ClassroomAttendanceIndicators {
  const present = Math.max(0, Math.floor(counts.present));
  const absentJustified = Math.max(0, Math.floor(counts.absentJustified));
  const absentUnjustified = Math.max(0, Math.floor(counts.absentUnjustified));
  const absent = absentJustified + absentUnjustified;
  const exempt = Math.max(0, Math.floor(counts.exempt));
  const pending = Math.max(0, Math.floor(counts.pending));

  const concludedTotal = present + absent;
  const attendanceRate =
    concludedTotal === 0
      ? null
      : Number(((present / concludedTotal) * 100).toFixed(2));

  const coverageDenominator = concludedTotal + pending;
  const coverageRate =
    coverageDenominator === 0
      ? null
      : Number(((concludedTotal / coverageDenominator) * 100).toFixed(2));

  const punctuality = calculatePunctualityIndicators(
    counts.onTime ?? 0,
    counts.late ?? 0,
    counts.undetermined ?? 0
  );

  return {
    present,
    absent,
    absentJustified,
    absentUnjustified,
    exempt,
    pending,
    concludedTotal,
    attendanceRate,
    coverageRate,
    punctuality,
  };
}

export function calculateGateIndicators(counts: {
  entries: number;
  noEntry: number;
  exempt: number;
  pending: number;
  onTime?: number;
  late?: number;
  undetermined?: number;
}): GateAttendanceIndicators {
  const entries = Math.max(0, Math.floor(counts.entries));
  const noEntry = Math.max(0, Math.floor(counts.noEntry));
  const exempt = Math.max(0, Math.floor(counts.exempt));
  const pending = Math.max(0, Math.floor(counts.pending));

  const concludedTotal = entries + noEntry;
  const entryRate =
    concludedTotal === 0
      ? null
      : Number(((entries / concludedTotal) * 100).toFixed(2));

  const punctuality = calculatePunctualityIndicators(
    counts.onTime ?? 0,
    counts.late ?? 0,
    counts.undetermined ?? 0
  );

  return {
    entries,
    noEntry,
    exempt,
    pending,
    concludedTotal,
    entryRate,
    punctuality,
  };
}
