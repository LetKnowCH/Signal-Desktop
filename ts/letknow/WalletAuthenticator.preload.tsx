// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import {
  ReadState,
  useWalletAction,
  useWalletRead,
} from './MerchantControls.preload.tsx';
import type { WalletAccess } from './MerchantControls.preload.tsx';
import { WalletSheet, WalletTextField } from './WalletDesign.dom.tsx';

export function WalletAuthenticator({ access }: { access: WalletAccess }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="wk-card wk-choice" onClick={() => setOpen(true)}>
        Two-factor authentication <span aria-hidden="true">›</span>
      </button>
      {open && (
        <AuthenticatorSettings access={access} close={() => setOpen(false)} />
      )}
    </>
  );
}

function AuthenticatorSettings({
  access,
  close,
}: {
  access: WalletAccess;
  close: () => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const setup = useWalletRead('authenticator', () =>
    access(w => w.authenticatorSetupKey())
  );
  const action = useWalletAction();
  return (
    <WalletSheet
      title="Two-factor authentication"
      close={close}
      dismissible={!action.busy}
    >
      {enabled || setup.data === null ? (
        <p>Authenticator enabled for this wallet.</p>
      ) : setup.data === undefined ? (
        <ReadState {...setup} label="Loading authenticator settings" />
      ) : (
        <form
          className="wk-form"
          onSubmit={event => {
            event.preventDefault();
            void action.run(async () => {
              try {
                await access(w => w.enableAuthenticator(password, code));
                setEnabled(true);
                setPassword('');
              } finally {
                setCode('');
              }
            });
          }}
        >
          <p>
            Add this setup key to your authenticator app. Choose a time-based
            code.
          </p>
          <code style={{ userSelect: 'all', overflowWrap: 'anywhere' }}>
            {setup.data}
          </code>
          <WalletTextField
            label="Wallet password"
            value={password}
            onValueChange={setPassword}
            type="password"
            autoComplete="current-password"
            disabled={action.busy}
            required
          />
          <WalletTextField
            label="Authenticator code"
            value={code}
            onValueChange={setCode}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            pattern="[0-9]{6}"
            disabled={action.busy}
            required
          />
          {action.error && <p role="alert">{action.error}</p>}
          <button
            className="primary"
            type="submit"
            disabled={action.busy || !password || !/^\d{6}$/.test(code)}
            aria-busy={action.busy}
          >
            {action.busy ? 'Enabling…' : 'Enable authenticator'}
          </button>
        </form>
      )}
    </WalletSheet>
  );
}
