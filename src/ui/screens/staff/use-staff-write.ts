import { useEffect, useRef, useState } from 'react';
import { StaffRequestError } from './staff-api';

export function useStaffWrite<T>(onCommitted: () => void, onAccessFailure: (status: 'expired' | 'forbidden') => void) {
  const active = useRef(false);
  const inFlight = useRef(false);
  const pendingOperation = useRef<(() => Promise<T>) | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<StaffRequestError | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<T>();

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function run(operation: () => Promise<T>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const value = await operation();
      if (!active.current) return;
      pendingOperation.current = null;
      setPending(false);
      setResult(value);
      onCommitted();
    } catch (cause) {
      if (!active.current) return;
      const failure = cause instanceof StaffRequestError ? cause : new StaffRequestError('No pudimos completar la operación.');
      if (failure.accessFailure) {
        onAccessFailure(failure.accessFailure);
        return;
      }
      pendingOperation.current = failure.uncertain ? operation : null;
      setPending(failure.uncertain);
      setError(failure);
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  function submit(prepare: () => () => Promise<T>) {
    if (inFlight.current || pendingOperation.current) return;
    try {
      void run(prepare());
    } catch {
      setError(new StaffRequestError('Revisa los datos de la operación y vuelve a intentar.'));
    }
  }

  return {
    pending, error, busy, result, locked: busy || pending,
    clearError: () => setError(null),
    submit,
    retry: () => { if (pendingOperation.current) void run(pendingOperation.current); },
    mayClose: () => !inFlight.current && !pendingOperation.current,
  };
}
