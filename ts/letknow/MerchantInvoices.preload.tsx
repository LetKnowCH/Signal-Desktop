// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react';
import { ForwardMessagesModalType } from '../components/ForwardMessagesModal.dom.tsx';
import { Segments, WalletSheet, WalletTextField } from './WalletDesign.dom.tsx';
import {
  Action,
  PageControls,
  ReadState,
  useWalletAction,
  useWalletRead,
} from './MerchantControls.preload.tsx';
import type { WalletAccess } from './MerchantControls.preload.tsx';
import { validInvoiceAmount, readable } from './merchant.std.ts';
import type { Invoice } from './merchant.std.ts';
import { HttpError } from './Wallet.preload.ts';

const active = (link: Invoice) =>
  link.step === 'new' && link.expiresAt > Date.now();
function status(link: Invoice) {
  if (active(link))
    return 'Expires ' + new Date(link.expiresAt).toLocaleString();
  return ['new', 'expired'].includes(link.step)
    ? 'Link expired'
    : link.stepLabel || readable(link.step);
}
function share(link: Invoice) {
  if (active(link))
    void window.reduxActions.globalModals.toggleForwardMessagesModal({
      type: ForwardMessagesModalType.ForwardAttachment,
      draft: {
        messageBody: link.url,
        originalMessageId: null,
        hasContact: false,
        isSticker: false,
        previews: [],
      },
    });
}
export function MerchantInvoices({ access }: { access: WalletAccess }) {
  const [links, setLinks] = useState<Invoice[]>([]);
  const [last, setLast] = useState(0);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState<string>();
  const [detail, setDetail] = useState<Invoice>();
  const [, tick] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [request, setRequest] = useState(1);
  useEffect(() => {
    let live = true;
    setBusy(true);
    setError('');
    void (async () => {
      try {
        const result = await access(w => w.invoices(request));
        if (!live) return;
        setLinks(previous => [
          ...new Map(
            [...(request === 1 ? [] : previous), ...result.items].map(row => [
              row.url,
              row,
            ])
          ).values(),
        ]);
        setPage(request);
        setLast(result.lastPage);
      } catch (e) {
        if (!live) return;
        if (e instanceof HttpError && [401, 403].includes(e.status)) {
          setLinks([]);
          setLast(0);
          setPage(0);
          setDetail(undefined);
          setError(
            e.status === 401
              ? 'Sign in again to load your payment links.'
              : 'Your account needs permission to view payment page orders.'
          );
          return;
        }
        setError('Could not load payment links from your merchant account.');
      } finally {
        if (live) setBusy(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [revision, request]);
  useEffect(() => {
    const next = links
      .filter(active)
      .reduce((time, link) => Math.min(time, link.expiresAt), Infinity);
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => tick(n => n + 1),
      Math.min(2147483647, Math.max(1, next - Date.now() + 1))
    );
    return () => clearTimeout(timer);
  });
  function read(p: number) {
    setRequest(p);
    setRevision(r => r + 1);
  }
  return (
    <div className="wk-list wk-merchant">
      <button
        className="primary"
        disabled={busy}
        onClick={() => setDraft(crypto.randomUUID())}
      >
        Create payment link
      </button>
      <div className="wk-tools">
        <h2>Payment links</h2>
        <button disabled={busy} onClick={() => read(1)}>
          Refresh
        </button>
      </div>
      {error && (
        <ReadState
          error={error}
          retry={() => read(request)}
          label="Payment links"
        />
      )}
      {busy && request === 1 && !links.length && (
        <ReadState retry={() => read(1)} label="Loading payment links" />
      )}
      {!busy && !error && page > 0 && !links.length && (
        <div className="wk-card">
          <h2>No payment links yet</h2>
          <p>Create a link to request a payment in chat.</p>
        </div>
      )}
      {links.map(link => (
        <div className="wk-card" key={link.url}>
          <button className="wk-invoice-detail" onClick={() => setDetail(link)}>
            <strong>
              {link.amount} {link.currency}
            </strong>
            <small>
              {[link.shopName, link.customer].filter(Boolean).join(' · ')}
            </small>
          </button>
          <div className="wk-tools">
            <small>{status(link)}</small>
            {active(link) && (
              <button onClick={() => share(link)}>Share in chat</button>
            )}
          </div>
        </div>
      ))}
      {page > 0 && page < last && (
        <Action busy={busy} onClick={() => read(page + 1)}>
          Load older links
        </Action>
      )}
      {detail && (
        <WalletSheet title="Payment link" close={() => setDetail(undefined)}>
          <div className="wk-merchant-form">
            <h2>
              {detail.amount} {detail.currency}
            </h2>
            <p>{detail.shopName}</p>
            {detail.customer && <p>Customer reference: {detail.customer}</p>}
            <p>{status(detail)}</p>
            <code>{detail.url}</code>
            <button
              disabled={!active(detail)}
              onClick={() => {
                setDetail(undefined);
                share(detail);
              }}
            >
              Share in chat
            </button>
          </div>
        </WalletSheet>
      )}
      {draft && (
        <InvoiceForm
          access={access}
          attempt={draft}
          lastShop={links[0]?.shopName}
          close={() => setDraft(undefined)}
          created={link => {
            setLinks(prev => [link, ...prev.filter(x => x.url !== link.url)]);
            setDraft(undefined);
          }}
        />
      )}
    </div>
  );
}
function InvoiceForm({
  access,
  attempt,
  lastShop,
  close,
  created,
}: {
  access: WalletAccess;
  attempt: string;
  lastShop?: string;
  close: () => void;
  created: (link: Invoice) => void;
}) {
  const [page, setPage] = useState(1);
  const [shop, setShop] = useState<{ id: number; name: string }>();
  const [amount, setAmount] = useState('');
  const [customer, setCustomer] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const shops = useWalletRead(String(page), () =>
    access(w => w.shops(page, ''))
  );
  const action = useWalletAction();
  useEffect(() => {
    if (shop || page !== 1 || !shops.data) return;
    const available = shops.data.items.filter(s => s.status);
    const matches = available.filter(s => s.name === lastShop);
    const preferred =
      matches.length === 1
        ? matches[0]
        : available.length === 1 && shops.data.lastPage === 1
          ? available[0]
          : undefined;
    if (preferred) setShop(preferred);
  }, [shops.data, page, shop, lastShop]);
  const valid = validInvoiceAmount(amount.trim(), currency);
  return (
    <WalletSheet
      title="New payment link"
      close={close}
      dismissible={!action.busy}
    >
      <fieldset className="wk-merchant-form" disabled={action.busy}>
        {shops.data ? (
          <>
            <label>
              Shop
              <select
                value={shop?.id ?? ''}
                onChange={e =>
                  setShop(
                    shops.data?.items.find(s => s.id === Number(e.target.value))
                  )
                }
              >
                <option value="">Select a shop</option>
                {shop && !shops.data.items.some(s => s.id === shop.id) && (
                  <option value={shop.id}>{shop.name}</option>
                )}
                {shops.data.items
                  .filter(s => s.status)
                  .map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
            {!shops.data.items.some(s => s.status) && (
              <small>No active shops on this page.</small>
            )}
            <PageControls
              page={page}
              more={page < shops.data.lastPage}
              select={setPage}
            />
          </>
        ) : (
          <ReadState {...shops} label="Loading shops" />
        )}
        <WalletTextField
          label="Amount"
          suffix={currency}
          value={amount}
          inputMode="decimal"
          maxLength={16}
          onValueChange={setAmount}
        />
        <Segments
          label="Currency"
          choices={['EUR', 'USD', 'USDT']}
          selected={currency}
          onSelect={setCurrency}
        />
        {amount && !valid && (
          <p role="alert">
            Enter at least 0.01 with up to {currency === 'USDT' ? 6 : 2} decimal
            places.
          </p>
        )}
        <WalletTextField
          label="Customer reference"
          value={customer}
          maxLength={199}
          onValueChange={setCustomer}
        />
        <small>The link expires after 2 hours.</small>
        {action.error && <p role="alert">{action.error}</p>}
        <Action
          busy={action.busy}
          disabled={!shop || !valid || !customer.trim()}
          onClick={() =>
            void action.run(async () => {
              if (shop)
                created(
                  await access(w =>
                    w.createInvoice(
                      shop.id,
                      shop.name,
                      attempt,
                      amount.trim(),
                      currency,
                      customer.trim()
                    )
                  )
                );
            })
          }
        >
          Create link
        </Action>
      </fieldset>
    </WalletSheet>
  );
}
