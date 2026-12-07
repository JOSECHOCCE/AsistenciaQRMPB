import { randomUUID } from 'node:crypto';

export const HEADER_CORRELATION_ID = 'x-correlation-id';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Genera un Correlation ID único según estándar UUID v4.
 */
export function generateCorrelationId(): string {
  return randomUUID();
}

/**
 * Valida si un string es un UUID sintácticamente válido.
 */
export function isValidCorrelationId(id: unknown): boolean {
  if (typeof id !== 'string') return false;
  return UUID_REGEX.test(id);
}

/**
 * Resuelve el Correlation ID: si la cabecera recibida es válida, la preserva;
 * de lo contrario, genera uno nuevo para trazabilidad end-to-end.
 */
export function resolveCorrelationId(incomingHeader?: string | string[]): string {
  if (typeof incomingHeader === 'string' && isValidCorrelationId(incomingHeader)) {
    return incomingHeader;
  }
  if (Array.isArray(incomingHeader) && incomingHeader.length > 0 && isValidCorrelationId(incomingHeader[0])) {
    return incomingHeader[0];
  }
  return generateCorrelationId();
}
