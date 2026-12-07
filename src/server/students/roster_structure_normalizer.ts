/**
 * Normalización segura de niveles, grados, secciones y turnos peruanos para importación
 * de padrón (ST-07 / DEC-19).
 *
 * Evita secciones duplicadas cuando un archivo mezcla variantes humanas como
 * "3ro", "3°", "3.°" o "Tercero", y rechaza explícitamente valores mal escritos
 * o fuera de rango (p. ej. "Tercro", "7°" en Primaria o "9Z" en 1.°).
 */

export interface CanonicalLevelSpec {
  canonicalKey: 'PRIMARIA' | 'SECUNDARIA' | 'INICIAL';
  maxGrade: number;
}

export interface NormalizedGrade {
  gradeNumber: number;
  gradeCode: string; // e.g. "3G"
  gradeName: string; // e.g. "3.° Grado"
}

export interface NormalizedSection {
  letter: string; // e.g. "A"
  sectionCode: string; // e.g. "3A"
  sectionName: string; // e.g. "3.° A"
}

export type CanonicalShiftKey = 'MANANA' | 'TARDE';

export function normalizeLookupToken(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toUpperCase();
}

export function compactLookupToken(value: string): string {
  return normalizeLookupToken(value).replace(/\s+/g, '');
}

const LEVEL_ALIASES: Record<string, CanonicalLevelSpec> = {
  PRIMARIA: { canonicalKey: 'PRIMARIA', maxGrade: 6 },
  PRIM: { canonicalKey: 'PRIMARIA', maxGrade: 6 },
  PRIMARY: { canonicalKey: 'PRIMARIA', maxGrade: 6 },
  EDUCACIONPRIMARIA: { canonicalKey: 'PRIMARIA', maxGrade: 6 },
  EDUCPRIMARIA: { canonicalKey: 'PRIMARIA', maxGrade: 6 },
  NIVELPRIMARIA: { canonicalKey: 'PRIMARIA', maxGrade: 6 },
  NIVELPRIMARIO: { canonicalKey: 'PRIMARIA', maxGrade: 6 },
  PRIMARIO: { canonicalKey: 'PRIMARIA', maxGrade: 6 },
  SECUNDARIA: { canonicalKey: 'SECUNDARIA', maxGrade: 5 },
  SEC: { canonicalKey: 'SECUNDARIA', maxGrade: 5 },
  SECONDARY: { canonicalKey: 'SECUNDARIA', maxGrade: 5 },
  EDUCACIONSECUNDARIA: { canonicalKey: 'SECUNDARIA', maxGrade: 5 },
  EDUCSECUNDARIA: { canonicalKey: 'SECUNDARIA', maxGrade: 5 },
  NIVELSECUNDARIA: { canonicalKey: 'SECUNDARIA', maxGrade: 5 },
  NIVELSECUNDARIO: { canonicalKey: 'SECUNDARIA', maxGrade: 5 },
  SECUNDARIO: { canonicalKey: 'SECUNDARIA', maxGrade: 5 },
  INICIAL: { canonicalKey: 'INICIAL', maxGrade: 5 },
  INI: { canonicalKey: 'INICIAL', maxGrade: 5 },
  EDUCACIONINICIAL: { canonicalKey: 'INICIAL', maxGrade: 5 },
  NIVELINICIAL: { canonicalKey: 'INICIAL', maxGrade: 5 },
};

export function parseCanonicalLevel(raw: string): CanonicalLevelSpec | null {
  const key = compactLookupToken(raw);
  return LEVEL_ALIASES[key] ?? null;
}

const SHIFT_ALIASES: Record<string, CanonicalShiftKey> = {
  MANANA: 'MANANA',
  TURNOMANANA: 'MANANA',
  AM: 'MANANA',
  MATUTINO: 'MANANA',
  DIURNO: 'MANANA',
  TARDE: 'TARDE',
  TURNOTARDE: 'TARDE',
  PM: 'TARDE',
  VESPERTINO: 'TARDE',
};

export function parseCanonicalShift(raw: string): CanonicalShiftKey | null {
  const key = compactLookupToken(raw);
  return SHIFT_ALIASES[key] ?? null;
}

const GRADE_TOKEN_MAP: Record<string, number> = {
  '1': 1,
  '1G': 1,
  '1RO': 1,
  '1ERO': 1,
  '1ER': 1,
  '1O': 1,
  '1RA': 1,
  PRIMERO: 1,
  PRIMER: 1,
  PRIMERA: 1,
  I: 1,
  '2': 2,
  '2G': 2,
  '2DO': 2,
  '2DA': 2,
  '2O': 2,
  SEGUNDO: 2,
  SEGUNDA: 2,
  II: 2,
  '3': 3,
  '3G': 3,
  '3RO': 3,
  '3ERO': 3,
  '3ER': 3,
  '3RA': 3,
  '3O': 3,
  TERCERO: 3,
  TERCER: 3,
  TERCERA: 3,
  III: 3,
  '4': 4,
  '4G': 4,
  '4TO': 4,
  '4TA': 4,
  '4O': 4,
  CUARTO: 4,
  CUARTA: 4,
  IV: 4,
  '5': 5,
  '5G': 5,
  '5TO': 5,
  '5TA': 5,
  '5O': 5,
  QUINTO: 5,
  QUINTA: 5,
  V: 5,
  '6': 6,
  '6G': 6,
  '6TO': 6,
  '6TA': 6,
  '6O': 6,
  SEXTO: 6,
  SEXTA: 6,
  VI: 6,
};

/**
 * Normaliza un valor de grado del Excel a su forma canónica peruana (`1.° Grado` .. `6.° Grado`).
 * Rechaza (retorna null) errores tipográficos (p. ej. "Tercro") o grados fuera del rango del nivel.
 */
export function parseCanonicalGrade(raw: string, maxGrade = 6): NormalizedGrade | null {
  const cleaned = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[°ºª.]/g, ' ')
    .replace(/\b(GRADO|GRADOS|ANO|ANOS|DE|PRIMARIA|SECUNDARIA|INICIAL)\b/gi, ' ')
    .replace(/[^A-Za-z0-9]+/g, '')
    .trim()
    .toUpperCase();

  if (!cleaned) return null;
  const num = GRADE_TOKEN_MAP[cleaned];
  if (!num || num < 1 || num > maxGrade) return null;

  return {
    gradeNumber: num,
    gradeCode: `${num}G`,
    gradeName: `${num}.° Grado`,
  };
}

/**
 * Normaliza una sección de Excel a una única letra A–Z coherente con el grado.
 * Acepta: "A", "Sección A", "Secc. B", "Aula C", "3A", "3.° A", "3° A" (siempre que el dígito coincida con `gradeNumber`).
 * Rechaza: "9Z" para 1.° (dígito incoherente), "AA" (doble letra), "123", "Azul", etc.
 */
export function parseCanonicalSection(raw: string, gradeNumber: number): NormalizedSection | null {
  const cleaned = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[°ºª.\-_]/g, ' ')
    .replace(/\b(SECCION|SECC|SEC|AULA|SALON|GRUPO|GRADO)\b/gi, ' ')
    .trim()
    .toUpperCase();

  if (!cleaned) return null;
  const compact = cleaned.replace(/\s+/g, '');

  // Caso 1: una sola letra A-Z
  if (/^[A-Z]$/.test(compact)) {
    return {
      letter: compact,
      sectionCode: `${gradeNumber}${compact}`,
      sectionName: `${gradeNumber}.° ${compact}`,
    };
  }

  // Caso 2: dígito del grado + sufijo ordinal opcional + una sola letra A-Z (ej. "3A", "3ROA", "1A")
  const match = compact.match(/^(\d+)(?:RO|ERO|ER|DO|TO|O)?([A-Z])$/);
  if (match) {
    const parsedNum = Number(match[1]);
    const letter = match[2];
    if (parsedNum !== gradeNumber) return null;
    return {
      letter,
      sectionCode: `${gradeNumber}${letter}`,
      sectionName: `${gradeNumber}.° ${letter}`,
    };
  }

  return null;
}

export function matchCatalogLevel<T extends { levelCode: string; levelName: string }>(
  raw: string,
  levels: T[]
): T | null {
  const exact = compactLookupToken(raw);
  if (!exact) return null;
  const direct = levels.find(
    (l) => compactLookupToken(l.levelCode) === exact || compactLookupToken(l.levelName) === exact
  );
  if (direct) return direct;

  const spec = parseCanonicalLevel(raw);
  if (!spec) return null;
  return (
    levels.find((l) => {
      const lCode = parseCanonicalLevel(l.levelCode);
      const lName = parseCanonicalLevel(l.levelName);
      return lCode?.canonicalKey === spec.canonicalKey || lName?.canonicalKey === spec.canonicalKey;
    }) ?? null
  );
}

export function matchCatalogShift<T extends { shiftCode: string; shiftName: string }>(
  raw: string,
  shifts: T[]
): T | null {
  const exact = compactLookupToken(raw);
  if (!exact) return null;
  const direct = shifts.find(
    (s) => compactLookupToken(s.shiftCode) === exact || compactLookupToken(s.shiftName) === exact
  );
  if (direct) return direct;

  const canonical = parseCanonicalShift(raw);
  if (!canonical) return null;
  return (
    shifts.find((s) => {
      return parseCanonicalShift(s.shiftCode) === canonical || parseCanonicalShift(s.shiftName) === canonical;
    }) ?? null
  );
}
