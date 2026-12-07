/**
 * Abstracción de reloj inyectable para el Sistema de Asistencia Escolar v3 (RN-06, docs/02).
 * Garantiza que las fechas escolares y límites temporales (apertura, tardanza, cierre, TTLs)
 * se calculen en el servidor bajo la zona horaria del colegio (America/Lima) sin depender del cliente.
 */

export interface Clock {
  /** Devuelve el instante actual como objeto Date */
  now(): Date;
  /** Devuelve el instante actual en formato ISO 8601 UTC */
  nowUtc(): string;
  /**
   * Devuelve la fecha escolar local autoritativa en formato YYYY-MM-DD
   * para la zona horaria especificada (por defecto 'America/Lima').
   */
  todaySchoolDay(timezone?: string): string;
}

const DEFAULT_TIMEZONE = 'America/Lima';

function formatSchoolDay(date: Date, timezone: string): string {
  // 'en-CA' produce formato ISO YYYY-MM-DD de forma canónica
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Reloj del sistema para ejecución en producción y runtime estándar de Node.js.
 */
export class SystemClock implements Clock {
  constructor(private readonly offsetMs = 0) {}

  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }

  nowUtc(): string {
    return this.now().toISOString();
  }

  todaySchoolDay(timezone: string = DEFAULT_TIMEZONE): string {
    return formatSchoolDay(this.now(), timezone);
  }
}

export function createAttendanceClock(): Clock {
  const configuredOffset = process.env.ATTENDANCE_REHEARSAL_OFFSET_MS;
  if (process.env.NODE_ENV !== 'development' || !configuredOffset) return new SystemClock();

  const databaseUrl = process.env.DATABASE_URL;
  const database = databaseUrl && URL.canParse(databaseUrl) ? new URL(databaseUrl) : null;
  // PostgreSQL accepts connection overrides in query parameters.
  if (!database || database.search || database.hash || !['postgres:', 'postgresql:'].includes(database.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
      !/^\/[a-zA-Z0-9_]+_attendance_rehearsal$/.test(database.pathname)) {
    throw new Error('Simulated attendance time requires a local attendance rehearsal database.');
  }

  const offset = Number(configuredOffset);
  if (!/^-?\d+$/.test(configuredOffset) || !Number.isSafeInteger(offset) ||
      !Number.isFinite(new Date(Date.now() + offset).getTime())) {
    throw new Error('The attendance rehearsal clock requires a valid offset in milliseconds.');
  }
  return new SystemClock(offset);
}

/**
 * Reloj de pruebas controlado y determinista para suites de pruebas (T-FND-05).
 * Permite fijar instantes específicos, congelar el tiempo y simular el avance de segundos/horas
 * para probar con exactitud:
 * - Ventanas de tolerancia y tardanza
 * - Expiración de vistas previas QR (30 s)
 * - Expiración de resúmenes de cierre (60 s)
 * - Cambios de día escolar en medianoche local frente a UTC
 */
export class ControlledTestClock implements Clock {
  private currentTimestamp: number;

  constructor(initial: Date | string | number = Date.now()) {
    this.currentTimestamp = typeof initial === 'number'
      ? initial
      : new Date(initial).getTime();
  }

  now(): Date {
    return new Date(this.currentTimestamp);
  }

  nowUtc(): string {
    return new Date(this.currentTimestamp).toISOString();
  }

  todaySchoolDay(timezone: string = DEFAULT_TIMEZONE): string {
    return formatSchoolDay(new Date(this.currentTimestamp), timezone);
  }

  /**
   * Fija el reloj a un instante exacto.
   */
  set(target: Date | string | number): void {
    this.currentTimestamp = typeof target === 'number'
      ? target
      : new Date(target).getTime();
  }

  /**
   * Avanza el reloj determinísticamente en milisegundos.
   */
  advance(milliseconds: number): void {
    this.currentTimestamp += milliseconds;
  }

  /**
   * Congela el reloj en el instante actual.
   */
  freeze(): void {
    // El timestamp ya es estático a menos que se invoque advance() o set()
  }
}
