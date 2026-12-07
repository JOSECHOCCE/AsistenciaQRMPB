/**
 * Modelo canónico de errores para el Sistema de Asistencia Escolar v3 (docs/13).
 * Formato de respuesta:
 * {
 *   error: {
 *     code: string;
 *     message: string;
 *     correlationId: string;
 *     retryable: boolean;
 *     details?: unknown;
 *   }
 * }
 */

export interface ErrorDetailsItem {
  field?: string;
  issue: string;
  [key: string]: unknown;
}

export interface CanonicalErrorResponse {
  error: {
    code: string;
    message: string;
    correlationId: string;
    retryable: boolean;
    details?: unknown;
  };
}

export abstract class AppError extends Error {
  abstract readonly statusCode: number;
  abstract readonly code: string;
  readonly retryable: boolean = false;
  readonly details?: unknown;

  constructor(message: string, details?: unknown, retryable: boolean = false) {
    super(message);
    this.name = this.constructor.name;
    this.details = details;
    this.retryable = retryable;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ValidationError extends AppError {
  readonly statusCode = 422;
  readonly code = 'VALIDATION_ERROR';

  constructor(message: string = 'Error de validación en la solicitud', details?: unknown) {
    super(message, details, false);
  }
}

export class AuthenticationError extends AppError {
  readonly statusCode = 401;
  readonly code = 'UNAUTHORIZED';

  constructor(message: string = 'Sesión inválida o credenciales no reconocidas') {
    super(message, undefined, false);
  }
}

export class ForbiddenError extends AppError {
  readonly statusCode = 403;
  readonly code = 'FORBIDDEN';

  constructor(message: string = 'No cuenta con autorización para realizar esta acción') {
    super(message, undefined, false);
  }
}

export class NotFoundError extends AppError {
  readonly statusCode = 404;
  readonly code = 'NOT_FOUND';

  constructor(message: string = 'El recurso solicitado no fue encontrado o no está visible') {
    super(message, undefined, false);
  }
}

export class ConflictError extends AppError {
  readonly statusCode = 409;
  readonly code = 'CONFLICT';

  constructor(message: string, code = 'CONFLICT', details?: unknown) {
    super(message, details, false);
    (this as { code: string }).code = code;
  }
}

export class OptimisticLockError extends AppError {
  readonly statusCode = 409;
  readonly code = 'VERSION_CONFLICT';

  constructor(
    message: string = 'El registro fue modificado concurrentemente por otro usuario. Por favor refresque e intente nuevamente.'
  ) {
    super(message, undefined, false);
  }
}

export class IdempotencyMismatchError extends AppError {
  readonly statusCode = 409;
  readonly code = 'IDEMPOTENCY_MISMATCH';

  constructor(
    message: string = 'La clave de idempotencia fue reutilizada con un cuerpo o parámetros diferentes.'
  ) {
    super(message, undefined, false);
  }
}

export class OperationInProgressError extends AppError {
  readonly statusCode = 409;
  readonly code = 'OPERATION_IN_PROGRESS';

  constructor(
    message: string = 'La operación aún se encuentra en procesamiento. Reintente más tarde.',
    details?: { retryAfter?: number }
  ) {
    super(message, details, true);
  }
}

export class PreviewExpiredError extends AppError {
  readonly statusCode = 410;
  readonly code = 'PREVIEW_EXPIRED';

  constructor(
    message: string = 'La vista previa de confirmación ha caducado. Vuelva a escanear o generar la vista previa.'
  ) {
    super(message, undefined, false);
  }
}

export class DependencyUnavailableError extends AppError {
  readonly statusCode = 503;
  readonly code = 'DEPENDENCY_UNAVAILABLE';

  constructor(message: string = 'El servicio o una dependencia externa no se encuentra disponible temporalmente.') {
    super(message, undefined, true);
  }
}

/**
 * Formatea un error a la respuesta canónica segura requerida por docs/13.
 * Enmascara errores desconocidos o de base de datos para no exponer SQL, pilas de llamadas ni datos sensibles.
 */
export function formatErrorResponse(
  err: unknown,
  correlationId: string
): CanonicalErrorResponse {
  if (err instanceof AppError) {
    const response: CanonicalErrorResponse = {
      error: {
        code: err.code,
        message: err.message,
        correlationId,
        retryable: err.retryable,
      },
    };
    if (err.details !== undefined) {
      response.error.details = err.details;
    }
    return response;
  }

  // Error genérico o no controlado: Enmascarar completamente
  return {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Ocurrió un error interno procesando la solicitud.',
      correlationId,
      retryable: false,
    },
  };
}
