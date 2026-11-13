// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { HttpError } from './Wallet.preload.ts';
import type { Wallet } from './Wallet.preload.ts';
import { LoadingText, WalletSpinner } from './WalletDesign.dom.tsx';

export type WalletAccess = <T>(
  operation: (wallet: Wallet) => Promise<T>
) => Promise<T>;
export function useWalletRead<T>(key: string, load: () => Promise<T>) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    key: string;
    revision: number;
    data?: T;
    error?: string;
  }>();
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });
  useEffect(() => {
    let live = true;
    void latest.current().then(
      data => {
        if (live) setState({ key, revision, data });
      },
      (e: unknown) => {
        if (live)
          setState({
            key,
            revision,
            error:
              e instanceof HttpError && e.status === 403
                ? 'Your account does not have access to this feature.'
                : e instanceof HttpError && e.status === 401
                  ? 'Sign in again to continue.'
                  : 'Could not load these wallet details.',
          });
      }
    );
    return () => {
      live = false;
    };
  }, [key, revision]);
  const current =
    state?.key === key && state.revision === revision ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    retry: () => setRevision(r => r + 1),
  };
}
export function ReadState({
  error,
  retry,
  label,
}: {
  error?: string;
  retry: () => void;
  label: string;
}) {
  return error ? (
    <div className="wk-card">
      <p role="alert">{error}</p>
      <button onClick={retry}>Try again</button>
    </div>
  ) : (
    <div className="wk-card">
      <LoadingText label={label} sample={label} />
      <LoadingText sample="000.00 EUR" />
    </div>
  );
}
export function PageControls({
  page,
  more,
  select,
}: {
  page: number;
  more: boolean;
  select: (page: number) => void;
}) {
  return (
    <div className="wk-tools">
      {page > 1 && (
        <button onClick={() => select(page - 1)}>Previous page</button>
      )}
      {more && <button onClick={() => select(page + 1)}>Next page</button>}
    </div>
  );
}
export function useWalletAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  async function run(operation: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not complete this action.'
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
export function Action({
  busy,
  disabled,
  children,
  onClick,
}: {
  busy: boolean;
  disabled?: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      className="primary"
      disabled={busy || disabled}
      aria-busy={busy}
      onClick={onClick}
    >
      {busy && <WalletSpinner />}
      {children}
    </button>
  );
}
