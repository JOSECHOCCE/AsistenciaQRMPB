import { GuardianImportFileInputSchema, type GuardianImportColumnMapping, type GuardianImportFileInput } from '../contracts/dtos/guardian.js';
import { ValidationError } from '../contracts/errors.js';
import { parseSpreadsheet } from '../students/spreadsheet_parser.js';

const maxBytes = 5 * 1024 * 1024;
const maxRows = 2500;
const aliases = {
  studentCode: ['codigo_estudiante', 'codigo_alumno', 'student_code', 'codigo', 'cod_estudiante', 'cod_alumno', 'cod_matricula', 'codigo_matricula'],
  studentDocument: ['dni_estudiante', 'dni_alumno', 'documento_estudiante', 'documento_alumno', 'student_document', 'num_doc_estudiante', 'nro_doc_estudiante', 'nro_doc_alumno'],
  guardianGivenNames: ['nombres_apoderado', 'nombres_del_familiar', 'nombres_familiar', 'nombres', 'guardian_given_names', 'given_names'],
  guardianFamilyNames: ['apellidos_apoderado', 'apellidos_del_familiar', 'apellidos_familiar', 'apellidos', 'guardian_family_names', 'family_names'],
  guardianPhone: ['celular', 'telefono', 'celular_apoderado', 'telefono_apoderado', 'nro_movil', 'movil', 'nro_celular', 'numero_celular', 'phone', 'whatsapp'],
  guardianEmail: ['correo', 'email', 'e_mail', 'correo_apoderado', 'email_apoderado', 'correo_electronico', 'mail'],
  guardianDocument: ['dni_apoderado', 'documento_apoderado', 'doc_identidad', 'documento_identidad', 'nro_doc', 'guardian_document', 'dni'],
  relationship: ['parentesco', 'vinculo', 'vinculo_familiar', 'relacion', 'tipo_vinculo', 'relationship'],
  isPrimaryContact: ['principal', 'contacto_principal', 'is_primary', 'titular', 'es_titular'],
  guardianFullName: ['nombre_apoderado', 'apoderado', 'nombre_completo_apoderado', 'familiar', 'guardian_name'],
};

const tokenRules: Array<{ field: keyof typeof aliases; match: (norm: string) => boolean }> = [
  { field: 'studentCode', match: (n) => /\b(cod|codigo|matricula)\b/.test(n) && /\b(alumno|estudiante|escolar|matricula)\b/.test(n) },
  { field: 'studentDocument', match: (n) => /\b(dni|doc|documento)\b/.test(n) && /\b(alumno|estudiante|escolar)\b/.test(n) },
  { field: 'guardianGivenNames', match: (n) => /\b(nombre|nombres)\b/.test(n) && /\b(familiar|apoderado|tutor|papa|mama|padre|madre)\b/.test(n) && !/\bcompleto\b/.test(n) },
  { field: 'guardianFamilyNames', match: (n) => /\b(apellido|apellidos)\b/.test(n) && /\b(familiar|apoderado|tutor|papa|mama|padre|madre)\b/.test(n) },
  { field: 'guardianPhone', match: (n) => /\b(movil|celular|telefono|whatsapp|fono)\b/.test(n) },
  { field: 'guardianEmail', match: (n) => /\b(correo|email|mail)\b/.test(n) || n === 'e_mail' },
  { field: 'guardianDocument', match: (n) => /\b(dni|identidad|doc|documento)\b/.test(n) && !/\b(alumno|estudiante|escolar)\b/.test(n) },
  { field: 'relationship', match: (n) => /\b(parentesco|vinculo|relacion)\b/.test(n) },
  { field: 'isPrimaryContact', match: (n) => /\b(titular|principal)\b/.test(n) },
];

type ImportColumns = Record<keyof typeof aliases, string | null>;

function normalizedHeader(header: string): string {
  return header.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

export function parseGuardianImport(file: GuardianImportFileInput) {
  const input = GuardianImportFileInputSchema.parse(file);
  const base64 = input.fileBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) {
    throw new ValidationError('El contenido del archivo codificado no es válido.');
  }
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.byteLength === 0) throw new ValidationError('El archivo seleccionado está vacío.');
  if (buffer.byteLength > maxBytes) throw new ValidationError('El archivo supera el tamaño máximo permitido de 5 MB.');

  const sheet = parseSpreadsheet(input.fileName, buffer, { allowPeruvianMobile: true });
  if (sheet.rows.length === 0) throw new ValidationError('El archivo no contiene filas de datos para importar.');
  if (sheet.rows.length > maxRows) {
    throw new ValidationError(`El archivo excede el máximo de ${maxRows} filas por importación.`);
  }
  const headers = sheet.headers.filter(Boolean);
  if (headers.length !== new Set(headers).size) throw new ValidationError('El archivo contiene encabezados repetidos.');
  return { input, sheet: { ...sheet, headers } };
}

export function resolveGuardianImportColumns(
  headers: string[],
  mapping: GuardianImportColumnMapping = {}
): ImportColumns {
  const byAlias = new Map<string, string | null>();
  for (const header of headers) {
    const key = normalizedHeader(header);
    byAlias.set(key, byAlias.has(key) ? null : header);
  }
  const available = new Set(headers);
  const assigned = new Set<string>();
  const entries = Object.entries(aliases).map(([field, fieldAliases]) => {
    const explicit = mapping[field as keyof GuardianImportColumnMapping];
    if (explicit && !available.has(explicit)) {
      throw new ValidationError('Una columna asignada no existe en el archivo.');
    }
    let column: string | null =
      explicit !== undefined
        ? explicit
        : fieldAliases.map((alias) => byAlias.get(alias)).find((h) => h && !assigned.has(h)) ?? null;
    if (explicit === undefined && !column) {
      const rule = tokenRules.find((r) => r.field === field);
      if (rule) {
        column =
          headers.find((h) => !assigned.has(h) && rule.match(normalizedHeader(h).replace(/_/g, ' '))) ?? null;
      }
    }
    if (column && assigned.has(column)) throw new ValidationError('Usa cada columna para un solo campo.');
    if (column) assigned.add(column);
    return [field, column];
  });
  return Object.fromEntries(entries) as ImportColumns;
}
