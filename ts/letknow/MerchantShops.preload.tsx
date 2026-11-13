// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react';
import { isIP } from 'node:net';
import { WalletSheet, WalletTextField } from './WalletDesign.dom.tsx';
import {
  Action,
  PageControls,
  ReadState,
  useWalletAction,
  useWalletRead,
} from './MerchantControls.preload.tsx';
import type { WalletAccess } from './MerchantControls.preload.tsx';
import type { ShopSettings } from './merchant.std.ts';

const blank: ShopSettings = {
  name: '',
  callback: '',
  withdrawal: '',
  ips: '',
  active: true,
};
export function MerchantShops({ access }: { access: WalletAccess }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState({ page: 1, search: '' });
  const [editing, setEditing] = useState<number>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const term = query.trim();
    if (term === filter.search) return;
    const timer = setTimeout(
      () => setFilter({ page: 1, search: term }),
      term ? 350 : 0
    );
    return () => clearTimeout(timer);
  }, [query, filter.search]);
  const list = useWalletRead(JSON.stringify([filter, revision]), () =>
    access(w => w.shops(filter.page, filter.search))
  );
  return (
    <div className="wk-list wk-merchant">
      <div className="wk-tools">
        <WalletTextField
          label="Shop name"
          type="search"
          value={query}
          onValueChange={setQuery}
        />
        <button onClick={() => setEditing(0)}>Create shop</button>
      </div>
      {list.data ? (
        <>
          {list.data.items.map(shop => (
            <div key={shop.id} className="wk-card">
              <h2>{shop.name}</h2>
              <p>{shop.status ? 'Active' : 'Inactive'}</p>
              <small>Shop ID: {shop.shop_id}</small>
              <button onClick={() => setEditing(shop.id)}>Shop settings</button>
            </div>
          ))}
          {!list.data.items.length && (
            <p>
              {filter.search ? 'No matching shops.' : 'No shops on this page.'}
            </p>
          )}
          <PageControls
            page={filter.page}
            more={filter.page < list.data.lastPage}
            select={page => setFilter({ ...filter, page })}
          />
        </>
      ) : (
        <ReadState {...list} label="Loading shops" />
      )}
      {editing != null && (
        <ShopDialog
          key={editing}
          id={editing}
          access={access}
          close={() => setEditing(undefined)}
          saved={() => {
            setEditing(undefined);
            setRevision(r => r + 1);
          }}
        />
      )}
    </div>
  );
}
function ShopDialog({
  id,
  access,
  close,
  saved,
}: {
  id: number;
  access: WalletAccess;
  close: () => void;
  saved: () => void;
}) {
  const details = useWalletRead(String(id), async () =>
    id ? access(w => w.shopSettings(id)) : null
  );
  const action = useWalletAction();
  const initial = details.data;
  return (
    <WalletSheet
      title={id ? 'Shop settings' : 'Create shop'}
      close={close}
      dismissible={!action.busy}
    >
      {id && !initial ? (
        <ReadState {...details} label="Loading shop settings" />
      ) : (
        <ShopForm
          initial={
            initial
              ? {
                  name: initial.name,
                  callback: initial.callbackUrl,
                  withdrawal: initial.callbackUrlWithdraw ?? '',
                  ips: initial.ips,
                  active: initial.status,
                }
              : blank
          }
          signingKey={initial?.shopKey}
          action={action}
          submit={async form => {
            await access(w => w.saveShop(id || undefined, form));
            saved();
          }}
        />
      )}
    </WalletSheet>
  );
}
function ShopForm({
  initial,
  signingKey,
  action,
  submit,
}: {
  initial: ShopSettings;
  signingKey?: string;
  action: ReturnType<typeof useWalletAction>;
  submit: (form: ShopSettings) => Promise<void>;
}) {
  const [form, setForm] = useState(initial);
  const [show, setShow] = useState(false);
  const ips = form.ips.trim() ? form.ips.split(',') : [];
  const validIps = ips.length <= 20 && ips.every(x => isIP(x.trim()));
  const http = (value: string) =>
    URL.canParse(value) &&
    ['http:', 'https:'].includes(new URL(value).protocol);
  const validUrls =
    http(form.callback) && (!form.withdrawal.trim() || http(form.withdrawal));
  return (
    <div className="wk-merchant-form">
      {signingKey && (
        <>
          <button onClick={() => setShow(!show)}>
            {show ? 'Hide' : 'Show'} signing key
          </button>
          {show && <code>{signingKey}</code>}
        </>
      )}
      {(
        [
          ['name', 'Shop name'],
          ['callback', 'Payment callback URL'],
          ['withdrawal', 'Withdrawal callback URL (optional)'],
          ['ips', 'Allowed IP addresses'],
        ] as const
      ).map(([key, label]) => (
        <WalletTextField
          key={key}
          label={label}
          value={form[key]}
          maxLength={key === 'name' ? 255 : undefined}
          disabled={action.busy}
          onValueChange={v => setForm({ ...form, [key]: v })}
        />
      ))}
      <small>
        Separate addresses with commas. Leave empty to allow all addresses.
      </small>
      {!validIps && <p role="alert">Enter up to 20 valid IP addresses.</p>}
      {form.callback && !validUrls && (
        <p role="alert">Enter a valid HTTP or HTTPS callback URL.</p>
      )}
      <label>
        <input
          type="checkbox"
          checked={form.active}
          disabled={action.busy}
          onChange={e => setForm({ ...form, active: e.target.checked })}
        />{' '}
        Active
      </label>
      {action.error && <p role="alert">{action.error}</p>}
      <Action
        busy={action.busy}
        disabled={!form.name.trim() || !validUrls || !validIps}
        onClick={() => void action.run(() => submit(form))}
      >
        Save shop
      </Action>
    </div>
  );
}
