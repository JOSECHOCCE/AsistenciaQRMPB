import { z } from 'zod';
import { Ack, AckSchema } from './auth.js';

export const OperationStatusSchema = z.enum(['PENDING', 'SUCCEEDED', 'FAILED']);
export type OperationStatus = z.infer<typeof OperationStatusSchema>;

export const OperationSchema = z
  .object({
    operationKey: z.string().uuid({ message: 'operationKey debe ser un UUID válido' }),
    operationName: z.string().min(1, { message: 'operationName no puede estar vacío' }),
    status: OperationStatusSchema,
    resourceId: z.string().uuid().nullable(),
    httpStatus: z.number().int().nullable(),
    safeResult: AckSchema.nullable(),
  })
  .strict({ message: 'No se permiten campos adicionales en Operation' });

export type Operation = z.infer<typeof OperationSchema>;

export const GetOperationQuerySchema = z
  .object({
    operationName: z.string().min(1, { message: 'operationName es requerido' }),
  })
  .strict({ message: 'No se permiten parámetros de consulta adicionales' });

export type GetOperationQuery = z.infer<typeof GetOperationQuerySchema>;
