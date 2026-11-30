// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react';
import { saveAttachmentToDisk } from '../windows/main/attachments.preload.ts';
import { Segments, WalletSheet, WalletTextField } from './WalletDesign.dom.tsx';
import {
  Action,
  PageControls,
  ReadState,
  useWalletAction,
  useWalletRead,
} from './MerchantControls.preload.tsx';
import type { WalletAccess } from './MerchantControls.preload.tsx';
import { activityTypes, exportFormats, readable } from './merchant.std.ts';
import type { ActivityQuery, ExportFormat } from './merchant.std.ts';
import { HttpError } from './Wallet.preload.ts';
import type { Activity } from './Wallet.preload.ts';

const defaults = {
  days: '30',
  searchQuery: '',
  clientInfoQuery: '',
  states: '',
  approvalStates: '',
};
type Filters = typeof defaults;
function FilterDialog({
  initial,
  apply,
  close,
}: {
  initial: Filters;
  apply: (v: Filters) => void;
  close: () => void;
}) {
  const [form, setForm] = useState(initial);
  return (
    <WalletSheet title="Activity filters" close={close}>
      <div className="wk-merchant-form">
        {(
          [
            ['searchQuery', 'Transaction search'],
            ['clientInfoQuery', 'Customer or shop'],
          ] as const
        ).map(([k, label]) => (
          <WalletTextField
            key={k}
            label={label}
            value={form[k]}
            onValueChange={v => setForm({ ...form, [k]: v })}
          />
        ))}
        {(
          [
            ['days', 'Period', ['7', '30', '90']],
            [
              'states',
              'Status',
              [
                '',
                'pending',
                'success',
                'error',
                'cancelled',
                'approval-pending',
                'new',
                'processing',
                'confirmed',
              ],
            ],
            [
              'approvalStates',
              'Approval',
              ['', 'no-approval', 'pending', 'success', 'rejected'],
            ],
          ] as const
        ).map(([k, label, choices]) => (
          <label key={k}>
            {label}
            <select
              value={form[k]}
              onChange={e => setForm({ ...form, [k]: e.target.value })}
            >
              {choices.map(v => (
                <option key={v} value={v}>
                  {k === 'days' ? v + ' days' : readable(v) || 'All'}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button
          className="primary"
          onClick={() =>
            apply({
              ...form,
              searchQuery: form.searchQuery.trim(),
              clientInfoQuery: form.clientInfoQuery.trim(),
            })
          }
        >
          Apply
        </button>
      </div>
    </WalletSheet>
  );
}
function HistoryRows({
  items,
  hidden,
  currency,
  details,
}: {
  items: Activity[];
  hidden: boolean;
  currency?: string;
  details?: (id: string) => void;
}) {
  return (
    <>
      {items.map(h => {
        const amounts = [
          [h.amount, h.currencyCode],
          [h.baseAmount, h.baseCurrencyCode],
          [h.quotedAmount, h.quotedCurrencyCode],
        ].filter(([n, c]) => n != null && c);
        if (currency && !amounts.some(([, c]) => c === currency)) return null;
        return (
          <div className="wk-card" key={h.operationId}>
            <div className="wk-tools">
              <h3>{readable(h.operationType)}</h3>
              {!hidden && details && (
                <button onClick={() => details(h.operationId)}>
                  View details
                </button>
              )}
            </div>
            <strong>
              {hidden
                ? '••••'
                : amounts.map(([n, c]) => n + ' ' + c).join(' / ')}
            </strong>
            <small>
              {readable(h.status)} ·{' '}
              {new Date(h.createdAt * 1000).toLocaleString()}
            </small>
            {h.merchantApproval && (
              <small>
                Approvals: {h.merchantApproval.currentCount} of{' '}
                {h.merchantApproval.requiredCount}
                {h.merchantApproval.isApprovedByCurrentUser &&
                  ' · You initiated or approved this withdrawal.'}
              </small>
            )}
          </div>
        );
      })}
    </>
  );
}
export function CachedHistory({
  items,
  hidden,
  currency,
}: {
  items: Activity[];
  hidden: boolean;
  currency?: string;
}) {
  const rows = items.filter(
    h =>
      !currency ||
      [h.currencyCode, h.baseCurrencyCode, h.quotedCurrencyCode].includes(
        currency
      )
  );
  return (
    <div className="wk-list">
      <h2>Saved activity</h2>
      {rows.length ? (
        <HistoryRows items={rows} hidden={hidden} />
      ) : (
        <p>No saved activity.</p>
      )}
    </div>
  );
}
export function MerchantActivity({
  access,
  currency,
  hidden,
}: {
  access: WalletAccess;
  currency?: string;
  hidden: boolean;
}) {
  const [filter, setFilter] = useState(defaults);
  const [kind, setKind] = useState('All');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<'filters' | 'export'>();
  const [id, setId] = useState('');
  const [saved, setSaved] = useState('');
  const exporting = useWalletAction();
  const pending = kind === 'Awaiting approval';
  const query = useMemo(() => {
    const dateTo = Math.floor(Date.now() / 1000);
    const value: ActivityQuery = {
      dateTo,
      dateFrom: dateTo - 86400 * Number(filter.days),
    };
    const { days: _, ...fields } = filter;
    for (const [k, v] of Object.entries({
      ...fields,
      types: activityTypes[kind],
    }))
      if (v) Object.assign(value, { [k]: v });
    return value;
  }, [filter, kind, revision]);
  const data = useWalletRead(
    JSON.stringify([query, pending, page, revision]),
    () =>
      access(w =>
        w.merchantActivity(
          query,
          page,
          pending,
          filter.days === '30' &&
            !filter.searchQuery &&
            !filter.clientInfoQuery &&
            !filter.states &&
            !filter.approvalStates
        )
      )
  );
  const count = useWalletRead(JSON.stringify([pending, revision]), async () =>
    pending ? access(w => w.pendingCount()) : null
  );
  const rows = data.data?.data.filter(
    h =>
      !currency ||
      [h.currencyCode, h.baseCurrencyCode, h.quotedCurrencyCode].includes(
        currency
      )
  );
  async function download(format: ExportFormat) {
    try {
      const data = await access(w => w.exportActivity(query, format));
      const file = await saveAttachmentToDisk({
        data,
        name: 'LetKnow-activity.' + exportFormats[format].extension,
      });
      setDialog(undefined);
      setSaved(file ? 'Saved ' + format + ' file.' : '');
    } catch (e) {
      if (e instanceof HttpError) {
        throw Error(
          (
            {
              403: 'Your account cannot export activity.',
              409: 'Another export is in progress.',
              422: 'Choose a shorter period or export as CSV.',
            } as Record<number, string>
          )[e.status] ?? 'Could not save the activity file.'
        );
      }
      throw e;
    }
  }
  return (
    <div className="wk-list wk-merchant">
      <div className="wk-tools">
        <h2>
          {pending ? 'Awaiting approval' : 'Last ' + filter.days + ' days'}
        </h2>
        <div>
          {!pending && (
            <button onClick={() => setDialog('filters')}>Filters</button>
          )}
          <button
            onClick={() => {
              setPage(1);
              setRevision(v => v + 1);
            }}
          >
            Refresh
          </button>
          {!pending && !hidden && !currency && (
            <button
              onClick={() => {
                setDialog('export');
                setSaved('');
              }}
            >
              Export
            </button>
          )}
        </div>
      </div>
      <Segments
        label="Transaction type"
        choices={[...Object.keys(activityTypes), 'Awaiting approval']}
        selected={kind}
        onSelect={v => {
          setKind(v);
          setPage(1);
        }}
      />
      {pending && count.data != null && (
        <p>Pending withdrawals: {count.data}</p>
      )}
      {pending && count.error && (
        <ReadState {...count} label="Loading pending count" />
      )}
      {data.data && rows ? (
        <>
          <HistoryRows items={rows} hidden={hidden} details={setId} />
          {!rows.length && (
            <p>
              {data.data.hasMorePages || page > 1
                ? 'No matching activity on this page.'
                : pending
                  ? 'No withdrawals await approval.'
                  : 'No matching activity in the last ' +
                    filter.days +
                    ' days.'}
            </p>
          )}
          <PageControls
            page={page}
            more={data.data.hasMorePages}
            select={setPage}
          />
        </>
      ) : (
        <ReadState {...data} label="Loading activity" />
      )}
      {dialog === 'filters' && (
        <FilterDialog
          initial={filter}
          close={() => setDialog(undefined)}
          apply={v => {
            setPage(1);
            setFilter(v);
            setDialog(undefined);
          }}
        />
      )}
      {dialog === 'export' && !hidden && (
        <WalletSheet
          title="Export activity"
          close={() => setDialog(undefined)}
          dismissible={!exporting.busy}
        >
          <div className="wk-merchant-form">
            {(Object.keys(exportFormats) as ExportFormat[]).map(format => (
              <Action
                key={format}
                busy={exporting.busy}
                onClick={() => void exporting.run(() => download(format))}
              >
                {format}
              </Action>
            ))}
            {exporting.error && <p role="alert">{exporting.error}</p>}
          </div>
        </WalletSheet>
      )}
      {saved && <small role="status">{saved}</small>}
      {id && !hidden && (
        <Receipt access={access} id={id} close={() => setId('')} />
      )}
    </div>
  );
}
const sections: Record<string, string> = {
  transactionDetails: 'Payment breakdown',
  counterpartyDetails: 'Other party',
  payerDetails: 'Payer',
  clientDetails: 'Customer',
  blockchainDetails: 'Blockchain',
  operationDetails: 'Reference',
};
const labels: Record<string, string> = {
  operationId: 'Transaction ID',
  referenceId: 'Reference ID',
  ownerFullName: 'Account holder',
  initiatorFullName: 'Initiated by',
  counterpartyFullName: 'Name',
  counterpartyEmail: 'Email',
  feeAmount: 'Fee',
  processingFeeAmount: 'Processing fee',
  networkFeeAmount: 'Network fee',
};
function Receipt({
  access,
  id,
  close,
}: {
  access: WalletAccess;
  id: string;
  close: () => void;
}) {
  const read = useWalletRead(id, () => access(w => w.receipt(id)));
  const data = read.data;
  const op = data?.operationDetails;
  const breakdown = data?.transactionDetails;
  const amount = Object.keys(breakdown ?? {}).find(k =>
    ['amount', 'withdrawalAmount', 'depositAmount'].includes(k)
  );
  const title = op?.operationType;
  const internalTransfer =
    title === 'SEND_TO_USER' || title === 'RECEIVE_FROM_USER';
  return (
    <WalletSheet title="Transaction details" close={close}>
      {!data ? (
        <ReadState {...read} label="Loading transaction" />
      ) : (
        <div className="wk-merchant-form">
          {(title || op?.operationState || op?.operationCreated || amount) && (
            <div className="wk-card wk-receipt-summary">
              {title && (
                <h3>
                  {(
                    {
                      SEND_TO_USER: 'Outgoing transfer',
                      RECEIVE_FROM_USER: 'Incoming transfer',
                      CRYPTO_WITHDRAW: 'Crypto withdrawal',
                    } as Record<string, string>
                  )[title] ?? readable(title)}
                </h3>
              )}
              {amount && <strong>{breakdown?.[amount]}</strong>}
              {op?.operationState && (
                <p>
                  {op.operationState === 'success'
                    ? 'Completed'
                    : readable(op.operationState)}
                </p>
              )}
              <small>{op?.operationCreated}</small>
            </div>
          )}
          {!Object.keys(data).length && <p>No details available.</p>}
          {[...new Set([...Object.keys(sections), ...Object.keys(data)])].map(
            section => {
              const rows = Object.entries(data[section] ?? {}).filter(
                ([k]) =>
                  !(
                    section === 'operationDetails' &&
                    [
                      'operationType',
                      'operationState',
                      'operationCreated',
                    ].includes(k)
                  ) && !(section === 'transactionDetails' && k === amount)
              );
              return rows.length ? (
                <div className="wk-card" key={section}>
                  <h3>{sections[section] ?? readable(section)}</h3>
                  <dl>
                    {rows.map(([k, v]) => (
                      <div key={k}>
                        <dt>
                          {internalTransfer && k === 'cryptoAmount'
                            ? 'Amount'
                            : (labels[k] ?? readable(k))}
                        </dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ) : null;
            }
          )}
        </div>
      )}
    </WalletSheet>
  );
}
