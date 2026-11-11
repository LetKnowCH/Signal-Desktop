// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useRef, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import type { Portfolio, Review } from './Wallet.preload.ts';

export const walletActions = [
  'Deposit',
  'Withdraw',
  'Exchange',
  'Send',
] as const;
export type WalletAction = (typeof walletActions)[number];

const icons = {
  Deposit: 'wallet_deposit',
  Withdraw: 'wallet_withdraw',
  Exchange: 'wallet_exchange',
  Send: 'wallet_send',
  options: 'wallet_filter',
  hide: 'wallet_eye_off',
  show: 'wallet_eye',
  activity: 'symbol_bell_24',
  back: 'symbol_chevron_left_16',
  down: 'symbol_chevron_down_24',
};
type WalletFieldProps = Pick<
  ComponentProps<'input'>,
  | 'id'
  | 'type'
  | 'required'
  | 'autoComplete'
  | 'autoCapitalize'
  | 'spellCheck'
  | 'inputMode'
  | 'maxLength'
  | 'pattern'
  | 'ref'
> & {
  label: string;
  hint?: string;
  value: string;
  onValueChange: (value: string) => void;
  multiline?: boolean;
  suffix?: string;
  trailing?: ReactNode;
};
export function WalletTextField({
  label,
  hint,
  value,
  onValueChange,
  multiline,
  suffix,
  trailing,
  id,
  ...input
}: WalletFieldProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const common = {
    id: fieldId,
    value,
    placeholder: hint ?? ' ',
    'aria-label': hint ? label : undefined,
    'aria-describedby': suffix ? fieldId + '-unit' : undefined,
    required: input.required,
    maxLength: input.maxLength,
  };
  return (
    <div
      className="wk-field"
      data-floating={!hint || undefined}
      data-filled={Boolean(value) || undefined}
    >
      {multiline ? (
        <textarea
          rows={1}
          {...common}
          onChange={e => onValueChange(e.target.value)}
        />
      ) : (
        <input
          {...input}
          {...common}
          onChange={e => onValueChange(e.target.value)}
        />
      )}
      {!hint && <label htmlFor={fieldId}>{label}</label>}
      {suffix && (
        <span className="wk-field-suffix" id={fieldId + '-unit'}>
          {suffix}
        </span>
      )}
      {trailing}
    </div>
  );
}
export function WalletIcon({ name }: { name: keyof typeof icons }) {
  return (
    <span
      aria-hidden="true"
      className="wk-icon"
      style={{ maskImage: `url('images/letknow/${icons[name]}.svg')` }}
    />
  );
}
export function Coin({ code }: { code: string }) {
  const normalized = code.startsWith('USDT') ? 'USDT' : code;
  const image = ['ETH', 'XRP', 'USDT', 'TRX'].includes(normalized);
  const symbols: Record<string, string> = {
    BTC: '₿',
    EUR: '€',
    USD: '$',
    USDC: '$',
  };
  return (
    <span aria-hidden="true" className="wk-coin" data-coin={normalized}>
      {image ? (
        <img
          alt=""
          src={`images/letknow/wallet_${normalized.toLowerCase()}.svg`}
        />
      ) : (
        (symbols[normalized] ?? normalized.slice(0, 4))
      )}
    </span>
  );
}
// Intl accepts decimal strings without passing the amount through binary floating point.
export function amountText(value: string | null | undefined, fiat = false) {
  if (value == null || !/^-?\d+(\.\d+)?$/.test(value)) return value ?? '—';
  const digits = fiat ? 2 : Math.min(32, value.split('.')[1]?.length ?? 0);
  const formatter = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  // Electron implements ECMA-402 decimal string formatting.
  const format = formatter.format as (input: string | number) => string;
  return format(value);
}
export function Segments({
  choices,
  selected,
  onSelect,
  label,
}: {
  choices: ReadonlyArray<string>;
  selected: string;
  onSelect: (value: string) => void;
  label: string;
}) {
  return (
    <div className="wk-segments" role="group" aria-label={label}>
      {choices.map(c => (
        <button
          type="button"
          key={c}
          aria-pressed={c === selected}
          onClick={() => onSelect(c)}
        >
          {c}
        </button>
      ))}
    </div>
  );
}
export function WalletSheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
  }, []);
  return (
    <dialog
      className="wk-sheet"
      ref={dialog}
      aria-labelledby={id}
      onCancel={close}
      onClick={e => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="wk-sheet-body">
        <div className="wk-sheet-title">
          <button type="button" aria-label="Close" onClick={close}>
            ×
          </button>
          <h2 id={id}>{title}</h2>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function ActionTiles({
  onAction,
  allowed,
}: {
  onAction: (action: WalletAction) => void;
  allowed: (action: WalletAction) => boolean;
}) {
  return (
    <div className="wk-tiles">
      {walletActions.map(a => (
        <button
          type="button"
          key={a}
          disabled={!allowed(a)}
          onClick={() => onAction(a)}
        >
          <WalletIcon name={a} />
          {a}
        </button>
      ))}
    </div>
  );
}
export function WalletReview({
  review,
  action,
  copy,
}: {
  review: Review;
  action: WalletAction;
  copy: (label: string, value: string) => void;
}) {
  const lines = review.lines.filter(([, value]) => value);
  const exchange = action === 'Exchange';
  const deposit = action === 'Deposit';
  const isSummary = (label: string) =>
    exchange
      ? ['Pay', 'Receive'].includes(label)
      : deposit
        ? !['Fee', 'Transfer total'].includes(label)
        : true;
  const primary = lines.filter(([label]) => isSummary(label));
  const secondary = lines.filter(([label]) => !isSummary(label));
  function rows(items: typeof lines, main: boolean) {
    return (
      <dl
        className={
          'wk-card wk-review' +
          ((exchange || deposit) && main ? ' wk-review-stacked' : '')
        }
      >
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>
              {exchange && label === 'Pay'
                ? 'You pay'
                : exchange && label === 'Receive'
                  ? 'Estimated receipt'
                  : label}
            </dt>
            <dd>
              {exchange && main && (
                <Coin code={value.split(' ').at(-1) ?? ''} />
              )}
              {value}
              {deposit && main && (
                <button
                  type="button"
                  aria-label={'Copy ' + label}
                  onClick={() => copy(label, value)}
                >
                  <img alt="" src="images/icons/v3/copy/copy.svg" />
                </button>
              )}
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <>
      {rows(primary, true)}
      {secondary.length > 0 && (
        <>
          {exchange && <h2>Exchange details</h2>}
          {rows(secondary, false)}
        </>
      )}
    </>
  );
}
type OverviewProps = {
  portfolio?: Portfolio;
  busy: boolean;
  offline: boolean;
  hidden: boolean;
  report: 'EUR' | 'USD';
  filter: string;
  funded: boolean;
  initials: string;
  setHidden: () => void;
  setReport: (v: 'EUR' | 'USD') => void;
  setFilter: (v: string) => void;
  setFunded: () => void;
  refresh: () => void;
  open: (p: WalletAction | 'Account' | 'Shops' | 'Activity') => void;
  openAsset: (code: string) => void;
  error: string;
};
export function WalletOverview({
  portfolio,
  busy,
  offline,
  hidden,
  report,
  filter,
  funded,
  initials,
  setHidden,
  setReport,
  setFilter,
  setFunded,
  refresh,
  open,
  openAsset,
  error,
}: OverviewProps) {
  const [sheet, setSheet] = useState<'options' | 'currency'>();
  const assets = new Map(portfolio?.currencies.map(a => [a.code, a]));
  const activeFilter = portfolio && !assets.size ? 'All' : filter;
  const balances = portfolio?.balances.filter(b => {
    const a = assets.get(b.currency);
    return (
      (!funded || !/^[-+]?0+(?:\.0+)?$/.test(b.balance)) &&
      (activeFilter === 'All' ||
        (activeFilter === 'Crypto' ? a?.isCrypto : a?.isFiat))
    );
  });

  const options: Array<[string, () => void]> = [
    [funded ? 'Show zero balances' : 'Hide zero balances', setFunded],
    ...(!offline
      ? [['Shops', () => open('Shops')] as [string, () => void]]
      : []),
    ['Refresh balances', refresh],
  ];
  const fiatSymbol = report === 'EUR' ? '€' : '$';
  const hasCrypto = portfolio?.currencies.some(a => a.isCrypto) ?? false;
  const reportTotal = report === 'EUR' ? portfolio?.eur : portfolio?.usd;
  return (
    <>
      <div className="wk-hero">
        <div className="wk-topline">
          <button
            type="button"
            disabled={busy}
            className="wk-avatar"
            aria-label="Wallet account"
            title="Wallet account"
            onClick={() => open('Account')}
          >
            {initials || <img alt="" src="images/icons/v3/person/person.svg" />}
          </button>
          <h1>Wallets</h1>
          <button
            type="button"
            disabled={busy}
            className="wk-round wk-pearl"
            aria-label="Wallet activity"
            title="Wallet activity"
            onClick={() => open('Activity')}
          >
            <WalletIcon name="activity" />
          </button>
        </div>
        <div className="wk-balance-label" role="status">
          {busy
            ? portfolio
              ? 'Updating balances…'
              : 'Loading balances…'
            : 'Total balance report'}
        </div>
        <div className="wk-report-line">
          <button
            type="button"
            className="wk-total"
            aria-label={'Reporting currency, ' + report}
            onClick={() => setSheet('currency')}
          >
            <strong>{hidden ? '••••' : amountText(reportTotal)}</strong>
            <span>
              {report}
              <WalletIcon name="down" />
            </span>
          </button>
          <button
            type="button"
            className="wk-eye"
            aria-label={hidden ? 'Show balances' : 'Hide balances'}
            title={hidden ? 'Show balances' : 'Hide balances'}
            onClick={setHidden}
          >
            <WalletIcon name={hidden ? 'show' : 'hide'} />
          </button>
        </div>
        <small className="wk-rates">
          {portfolio?.ratesAt && !error
            ? 'Rates updated:  ' +
              new Date(Number(portfolio.ratesAt) * 1000).toLocaleString(
                undefined,
                {
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZoneName: 'short',
                }
              )
            : portfolio
              ? 'Last saved ' + new Date(portfolio.saved).toLocaleString()
              : '\u00a0'}
        </small>
        <ActionTiles
          onAction={open}
          allowed={a =>
            !busy &&
            !offline &&
            (a === 'Withdraw'
              ? hasCrypto
              : Boolean(portfolio?.currencies.length))
          }
        />
      </div>
      <div className="wk-list">
        <div className="wk-tools">
          <Segments
            choices={['All', 'Crypto', 'Fiat']}
            selected={activeFilter}
            onSelect={setFilter}
            label="Filter assets"
          />
          <button
            type="button"
            className="wk-round"
            data-active={funded}
            title="Wallet options"
            aria-label="Wallet options"
            onClick={() => setSheet('options')}
          >
            <WalletIcon name="options" />
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {!portfolio &&
          busy &&
          [1, 2, 3].map(i => (
            <div key={i} aria-hidden="true" className="wk-asset wk-skeleton">
              <i />
              <i />
            </div>
          ))}
        {portfolio && !balances?.length && (
          <p>No balances match this filter.</p>
        )}
        {balances?.map(b => {
          const a = assets.get(b.currency);
          const identity = (b.currency + (a?.name ?? ''))
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '');
          const network = identity.includes('TRC20')
            ? 'TRC20'
            : identity.includes('ERC20')
              ? 'ERC20'
              : '';
          const ticker =
            b.currency.startsWith('USDT') && network ? 'USDT' : b.currency;
          const converted = report === 'EUR' ? b.balance_eur : b.balance_usd;
          return (
            <button
              type="button"
              disabled={busy}
              className="wk-asset"
              key={b.currency}
              onClick={() => openAsset(b.currency)}
            >
              <span className="wk-asset-top">
                <span className="wk-mark">
                  <Coin code={ticker} />
                  {network && (
                    <i>
                      <Coin code={network === 'TRC20' ? 'TRX' : 'ETH'} />
                    </i>
                  )}
                </span>
                <b>
                  {ticker === 'USDT' && network
                    ? 'USDT (' + network + ')'
                    : (a?.name ?? ticker)}
                </b>
                {a?.isCrypto && (
                  <small aria-label="24-hour change unavailable">24h / —</small>
                )}
              </span>
              <span className="wk-balance">
                <b>{hidden ? '••••' : amountText(b.balance)}</b> {ticker}
              </span>
              {!hidden && converted != null && (
                <small>
                  ≈ {fiatSymbol}
                  {amountText(converted, true)}
                </small>
              )}
            </button>
          );
        })}
      </div>
      {sheet && (
        <WalletSheet
          close={() => setSheet(undefined)}
          title={sheet === 'options' ? 'Wallet options' : 'Reporting currency'}
        >
          {sheet === 'currency' ? (
            (['EUR', 'USD'] as const).map(c => (
              <button
                key={c}
                className="wk-choice"
                type="button"
                aria-pressed={report === c}
                onClick={() => {
                  setReport(c);
                  setSheet(undefined);
                }}
              >
                {c}
              </button>
            ))
          ) : (
            <>
              {options.map(([label, fn]) => (
                <button
                  type="button"
                  className="wk-choice"
                  key={label}
                  disabled={busy}
                  onClick={() => {
                    setSheet(undefined);
                    fn();
                  }}
                >
                  {label}
                </button>
              ))}
            </>
          )}
        </WalletSheet>
      )}
    </>
  );
}
