import { z } from 'zod';

const UUID_SCHEMA = z.string().uuid();
const DATE_SCHEMA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
  message: 'schoolDay debe tener formato YYYY-MM-DD',
});
const DATETIME_SCHEMA = z.string().datetime({ offset: true });

// Cuerpos de payload específicos por evento (estrictos sin campos adicionales)
const GateAttendancePayloadSchema = z
  .object({
    studentId: UUID_SCHEMA,
    schoolDay: DATE_SCHEMA,
    context: z.literal('GATE'),
  })
  .strict();

const ClassroomAttendancePayloadSchema = z
  .object({
    studentId: UUID_SCHEMA,
    schoolDay: DATE_SCHEMA,
    context: z.literal('CLASS'),
  })
  .strict();

const ClassroomSessionPayloadSchema = z
  .object({
    sessionId: UUID_SCHEMA,
    schoolDay: DATE_SCHEMA,
    closureCycle: z.number().int().min(1),
  })
  .strict();

const GuardianLinkRevokedPayloadSchema = z
  .object({
    linkId: UUID_SCHEMA,
  })
  .strict();

const AssignmentRevokedPayloadSchema = z
  .object({
    assignmentId: UUID_SCHEMA,
  })
  .strict();

const CalendarConfigurationPayloadSchema = z.object({
  proposalId: UUID_SCHEMA,
  revision: z.number().int().min(1),
  kind: z.enum(['DATE', 'SCHEDULE', 'CLASS_WINDOW']),
}).strict();

// Definición discriminada por eventType para validación de tipo y correspondencia con aggregateType
export const DomainEventSchema = z
  .object({
    eventId: UUID_SCHEMA,
    eventType: z.enum([
      'GateEntryConfirmed.v1',
      'GateEntryCorrected.v1',
      'ClassroomAttendanceRecorded.v1',
      'ClassroomSessionClosed.v1',
      'ClassroomAttendanceCorrected.v1',
      'ClassroomSessionReopened.v1',
      'GuardianLinkRevoked.v1',
      'AssignmentRevoked.v1',
      'CalendarConfigurationCommitted.v1',
    ]),
    schemaVersion: z.literal(1, {
      message: 'schemaVersion debe ser exactamente 1',
    }),
    occurredAt: z.string().refine((val) => !isNaN(Date.parse(val)), {
      message: 'occurredAt debe ser un timestamp ISO date-time válido',
    }),
    schoolId: UUID_SCHEMA,
    aggregateType: z.enum([
      'GATE_ENTRY',
      'CLASS_RESULT',
      'CLASS_SESSION',
      'GUARDIAN_LINK',
      'ASSIGNMENT',
      'CALENDAR_CONFIGURATION',
    ]),
    aggregateId: UUID_SCHEMA,
    aggregateVersion: z.number().int().min(1),
    correlationId: UUID_SCHEMA,
    payload: z.record(z.unknown()),
  })
  .strict()
  .superRefine((val, ctx) => {
    // Validar concordancia entre eventType, aggregateType y payload según contratos/eventos.schema.json
    switch (val.eventType) {
      case 'GateEntryConfirmed.v1':
      case 'GateEntryCorrected.v1': {
        if (val.aggregateType !== 'GATE_ENTRY') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `aggregateType para ${val.eventType} debe ser GATE_ENTRY`,
            path: ['aggregateType'],
          });
        }
        const parseRes = GateAttendancePayloadSchema.safeParse(val.payload);
        if (!parseRes.success) {
          for (const issue of parseRes.error.issues) {
            ctx.addIssue({
              ...issue,
              path: ['payload', ...(issue.path || [])],
            });
          }
        }
        break;
      }

      case 'ClassroomAttendanceRecorded.v1':
      case 'ClassroomAttendanceCorrected.v1': {
        if (val.aggregateType !== 'CLASS_RESULT') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `aggregateType para ${val.eventType} debe ser CLASS_RESULT`,
            path: ['aggregateType'],
          });
        }
        const parseRes = ClassroomAttendancePayloadSchema.safeParse(val.payload);
        if (!parseRes.success) {
          for (const issue of parseRes.error.issues) {
            ctx.addIssue({
              ...issue,
              path: ['payload', ...(issue.path || [])],
            });
          }
        }
        break;
      }

      case 'ClassroomSessionClosed.v1':
      case 'ClassroomSessionReopened.v1': {
        if (val.aggregateType !== 'CLASS_SESSION') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `aggregateType para ${val.eventType} debe ser CLASS_SESSION`,
            path: ['aggregateType'],
          });
        }
        const parseRes = ClassroomSessionPayloadSchema.safeParse(val.payload);
        if (!parseRes.success) {
          for (const issue of parseRes.error.issues) {
            ctx.addIssue({
              ...issue,
              path: ['payload', ...(issue.path || [])],
            });
          }
        }
        break;
      }

      case 'GuardianLinkRevoked.v1': {
        if (val.aggregateType !== 'GUARDIAN_LINK') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `aggregateType para ${val.eventType} debe ser GUARDIAN_LINK`,
            path: ['aggregateType'],
          });
        }
        const parseRes = GuardianLinkRevokedPayloadSchema.safeParse(val.payload);
        if (!parseRes.success) {
          for (const issue of parseRes.error.issues) {
            ctx.addIssue({
              ...issue,
              path: ['payload', ...(issue.path || [])],
            });
          }
        }
        break;
      }

      case 'AssignmentRevoked.v1': {
        if (val.aggregateType !== 'ASSIGNMENT') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `aggregateType para ${val.eventType} debe ser ASSIGNMENT`,
            path: ['aggregateType'],
          });
        }
        const parseRes = AssignmentRevokedPayloadSchema.safeParse(val.payload);
        if (!parseRes.success) {
          for (const issue of parseRes.error.issues) {
            ctx.addIssue({
              ...issue,
              path: ['payload', ...(issue.path || [])],
            });
          }
        }
        break;
      }

      case 'CalendarConfigurationCommitted.v1': {
        if (val.aggregateType !== 'CALENDAR_CONFIGURATION') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `aggregateType para ${val.eventType} debe ser CALENDAR_CONFIGURATION`,
            path: ['aggregateType'],
          });
        }
        const result = CalendarConfigurationPayloadSchema.safeParse(val.payload);
        if (!result.success) {
          for (const issue of result.error.issues) {
            ctx.addIssue({ ...issue, path: ['payload', ...issue.path] });
          }
        }
        break;
      }
    }
  });

export type DomainEvent = z.infer<typeof DomainEventSchema>;

export interface EventValidationResult {
  valid: boolean;
  errors?: z.ZodIssue[];
}

/**
 * Valida un evento de dominio contra las reglas de contracts/eventos.schema.json
 */
export function validateDomainEvent(event: unknown): EventValidationResult {
  const result = DomainEventSchema.safeParse(event);
  if (result.success) {
    return { valid: true };
  }
  return {
    valid: false,
    errors: result.error.issues,
  };
}
