type ClassroomWrite = { body: Record<string, unknown>; key: string };

export class ClassroomRequestError extends Error {
  constructor(message: string, readonly status: number, readonly retryable: boolean) {
    super(message);
  }
}

export async function classroomRequest<T>(schoolId: string, path: string, write?: ClassroomWrite): Promise<T> {
  const query = (path.includes('?') ? '&' : '?') + new URLSearchParams({ schoolId }).toString();
  let response: Response;
  try {
    response = await fetch('/api/v1/classroom' + path + query, {
      method: write ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: write
        ? { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': write.key }
        : { Accept: 'application/json' },
      body: write ? JSON.stringify(write.body) : undefined,
    });
  } catch {
    throw new ClassroomRequestError('No se pudo conectar con el colegio.', 0, true);
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof payload?.error?.message === 'string'
      ? payload.error.message : 'No se pudo completar la operación de aula.';
    const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
    throw new ClassroomRequestError(message, response.status, retryable);
  }
  if (payload === null) {
    throw new ClassroomRequestError('El servidor no devolvió el resultado de la operación.', 0, true);
  }
  return payload as T;
}

export function classroomWrite(body: Record<string, unknown>): ClassroomWrite {
  return { key: crypto.randomUUID(), body };
}

export function privateClassroomPhoto(value: string | null, previewId: string, schoolId: string): string | null {
  if (!value || typeof window === 'undefined') return null;
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin === window.location.origin &&
      url.pathname === '/api/v1/classroom/previews/' + encodeURIComponent(previewId) + '/photo' &&
      url.searchParams.get('schoolId') === schoolId) {
      return url.pathname + '?' + new URLSearchParams({ schoolId }).toString();
    }
  } catch {
    // An unusable photo does not prevent identity verification.
  }
  return null;
}
