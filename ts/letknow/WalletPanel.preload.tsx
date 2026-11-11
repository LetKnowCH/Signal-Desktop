// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useRef, useState } from 'react';

import {
  balanceShare,
  convertSendAmount,
  exceedsWalletBalance,
  Wallet,
  withWallet,
} from './Wallet.preload.ts';
import {
  ActionTiles,
  DepositCode,
  LoadingText,
  WalletSpinner,
  Coin,
  WalletIcon,
  WalletOverview,
  WalletReview,
  WalletSheet,
  WalletTextField,
  Segments,
  amountText,
  walletActions as actions,
} from './WalletDesign.dom.tsx';
import type { WalletAction } from './WalletDesign.dom.tsx';
import type { Activity, Review } from './Wallet.preload.ts';

type Page =
  | 'Wallets'
  | 'Asset'
  | 'Send'
  | 'Deposit'
  | 'Withdraw'
  | 'Exchange'
  | 'Activity'
  | 'Account'
  | 'Shops';

type WalletWork =
  | 'read'
  | 'action'
  | 'contacts'
  | 'link'
  | 'reconnect'
  | 'prepare'
  | 'submit'
  | 'code';
function date(value: number) {
  return new Date(value).toLocaleString();
}
function providerQr(value: string) {
  const raw = value.replace(/^data:image\/(?:svg\+xml|png);base64,/, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(raw)) return undefined;
  return (
    'data:image/' +
    (raw.startsWith('iVBOR') ? 'png' : 'svg+xml') +
    ';base64,' +
    raw
  );
}
async function scanImage(file: File) {
  type Detector = new (options: { formats: string[] }) => {
    detect(image: ImageBitmap): Promise<Array<{ rawValue: string }>>;
  };
  const DetectorClass = (window as Window & { BarcodeDetector?: Detector })
    .BarcodeDetector;
  if (!DetectorClass)
    throw Error('QR scanning is unavailable. Paste the address or tag.');
  if (file.size > 12 * 1024 * 1024)
    throw Error('Choose an image smaller than 12 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const codes = await new DetectorClass({ formats: ['qr_code'] }).detect(
      bitmap
    );
    if (codes.length !== 1 || !codes[0]?.rawValue)
      throw Error('Choose an image with one QR code.');
    return codes[0].rawValue;
  } finally {
    bitmap.close();
  }
}
export function WalletPanel({
  chatId,
  close,
}: {
  chatId?: string;
  close?: () => void;
}) {
  const [page, setPage] = useState<Page>(chatId ? 'Send' : 'Wallets');
  const [view, setView] = useState<ReturnType<Wallet['view']>>();
  const [work, setWork] = useState<WalletWork>();
  const [failedWork, setFailedWork] = useState<WalletWork>();
  const busy = work != null;
  const reading = work === 'read';
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [offline, setOffline] = useState(false);
  const [confirmHistory, setConfirmHistory] = useState(false);
  async function refreshPortfolio(w: Wallet) {
    const id = requestId.current;
    try {
      await w.refreshPortfolio();
      if (id === requestId.current) setOffline(false);
    } catch (e) {
      if (id === requestId.current) setOffline(true);
      throw e;
    }
  }
  const [currency, setCurrency] = useState('');
  const [report, setReport] = useState<'EUR' | 'USD'>('EUR');
  const [hidden, setHidden] = useState(false);
  const [filter, setFilter] = useState('Crypto');
  const [origin, setOrigin] = useState<string>();
  const [picker, setPicker] = useState<'from' | 'to'>();
  const [detailOptions, setDetailOptions] = useState(false);
  const [funded, setFunded] = useState(false);
  const [fiatInput, setFiatInput] = useState(false);
  const [historyType, setHistoryType] = useState('');
  const [pickerFilter, setPickerFilter] = useState('All');
  const [amount, setAmount] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const passwordId = useId();
  const codeInput = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [otp, setOtp] = useState('');
  const [target, setTarget] = useState('');
  const [address, setAddress] = useState('');
  const [tag, setTag] = useState('');
  const [comment, setComment] = useState('');
  const [terms, setTerms] = useState('');
  const [agree, setAgree] = useState(false);
  const [contact, setContact] = useState(chatId ?? '');
  const [contacts, setContacts] = useState<
    Awaited<ReturnType<Wallet['contacts']>>
  >([]);
  const [shops, setShops] = useState<string[]>([]);
  const [deposit, setDeposit] =
    useState<Awaited<ReturnType<Wallet['cryptoDeposit']>>>();
  const [banks, setBanks] = useState<Awaited<ReturnType<Wallet['banks']>>>();
  const [bank, setBank] = useState('');
  const [pairs, setPairs] = useState<Awaited<ReturnType<Wallet['pairs']>>>([]);
  const [review, setReview] = useState<Review>();
  const [historyPage, setHistoryPage] = useState(1);
  const [more, setMore] = useState(false);
  const [signout, setSignout] = useState(false);
  const [days, setDays] = useState(30);
  const [periodHistory, setPeriodHistory] = useState<Activity[]>([]);
  const [contactQuery, setContactQuery] = useState('');
  const [contactSheet, setContactSheet] = useState(false);
  const [originalUnits, setOriginalUnits] = useState<string>();
  const [retryEstimate, setRetryEstimate] = useState(0);
  const [estimate, setEstimate] = useState<{
    key: string;
    exchange?: Awaited<ReturnType<Wallet['estimateExchange']>>;
    withdraw?: Awaited<ReturnType<Wallet['estimateWithdrawal']>>;
    error?: string;
  }>();
  const walletTask = useRef(Promise.resolve());
  // Serialize provider calls. Navigation may supersede a read while the service is responding.
  const requestId = useRef(0);
  const activeWork = useRef<WalletWork | undefined>(undefined);
  function cancelRead() {
    if (activeWork.current === 'read' || activeWork.current === 'contacts') {
      requestId.current++;
      activeWork.current = undefined;
      setWork(undefined);
    }
  }
  function run(fn: (w: Wallet) => Promise<void>, kind: WalletWork = 'action') {
    if (
      activeWork.current &&
      activeWork.current !== 'read' &&
      activeWork.current !== 'contacts'
    )
      return;
    const id = ++requestId.current;
    const current = () => requestId.current === id;
    activeWork.current = kind;
    setWork(kind);
    setFailedWork(undefined);
    setError('');
    setNote('');
    walletTask.current = walletTask.current.then(async () => {
      if (!current()) return;
      try {
        await withWallet(async w => {
          try {
            await fn(w);
          } finally {
            if (current()) setView(w.view());
          }
        });
      } catch (e) {
        if (current()) {
          setFailedWork(kind);
          setError(
            e instanceof Error && e.name !== 'ZodError'
              ? e.message
              : 'Unexpected response from the wallet service.'
          );
        }
      } finally {
        if (current()) {
          activeWork.current = undefined;
          setWork(undefined);
        }
      }
    });
  }
  useEffect(() => {
    void run(async w => {
      setView(w.view());
      if (w.view().signedIn) await refreshPortfolio(w);
    }, 'read');
    return () => {
      requestId.current++;
      activeWork.current = undefined;
    };
  }, [chatId]);
  useEffect(() => {
    if (view?.challenge && !busy) codeInput.current?.focus();
  }, [busy, view?.challenge]);
  const assets = view?.portfolio?.currencies ?? [];
  const balances = view?.portfolio?.balances ?? [];
  const selected = currency || balances[0]?.currency || assets[0]?.code || '';
  const current = assets.find(a => a.code === selected);
  const balance = balances.find(b => b.currency === selected);
  const history = view?.history ?? [];
  const validAmount =
    /^\d{1,40}(?:\.\d{1,18})?$/.test(amount) && /[1-9]/.test(amount);
  const insufficient =
    page === 'Exchange' && exceedsWalletBalance(amount, balance?.balance);
  const key = JSON.stringify([
    page,
    selected,
    target,
    amount,
    report,
    fiatInput,
    retryEstimate,
  ]);
  const price = estimate?.key === key ? estimate : undefined;
  useEffect(() => {
    setEstimate(undefined);
    if (
      !validAmount ||
      insufficient ||
      !selected ||
      !view?.signedIn ||
      review ||
      busy ||
      (page !== 'Withdraw' && (page !== 'Exchange' || !target))
    )
      return;
    let live = true;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      walletTask.current = walletTask.current.then(async () => {
        if (!live || activeWork.current) return;
        try {
          const data = await withWallet(async w =>
            page === 'Exchange'
              ? { exchange: await w.estimateExchange(selected, target, amount) }
              : {
                  withdraw: await w.estimateWithdrawal(
                    selected,
                    report,
                    amount,
                    fiatInput
                  ),
                }
          );
          if (live) {
            setEstimate({ key, ...data });
            expiry = setTimeout(() => {
              if (live) setEstimate({ key, error: 'Estimate expired.' });
            }, 60000);
          }
        } catch {
          if (live)
            setEstimate({
              key,
              error:
                page === 'Exchange'
                  ? 'Could not get an exchange rate.'
                  : 'Could not calculate withdrawal fees.',
            });
        }
      });
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
      clearTimeout(expiry);
    };
  }, [
    insufficient,
    validAmount,
    selected,
    view?.signedIn,
    review,
    busy,
    page,
    target,
    amount,
    report,
    fiatInput,
    key,
  ]);
  const reported =
    report === 'EUR' ? balance?.balance_eur : balance?.balance_usd;
  const sendConversion =
    selected === report
      ? amount
      : convertSendAmount(
          amount,
          balance?.balance ?? '',
          reported ?? '',
          fiatInput,
          Boolean(current?.isFiat)
        );
  const waitingForExchange =
    validAmount &&
    !insufficient &&
    Boolean(target) &&
    !review &&
    !price &&
    !busy &&
    page === 'Exchange';
  const waitingForFees =
    validAmount &&
    Boolean(selected) &&
    !review &&
    !price &&
    !busy &&
    page === 'Withdraw';
  const waitingForPairs = reading && !pairs.length && page === 'Exchange';
  const waitingForPortfolio = reading && !view?.portfolio;
  const equivalent =
    page === 'Send'
      ? fiatInput
        ? (originalUnits ?? sendConversion)
        : sendConversion
      : fiatInput
        ? price?.withdraw?.cryptoAmount
        : price?.withdraw?.fiatAmount;
  async function loadPeriod(w: Wallet, period: number, pageNumber = 1) {
    const id = requestId.current;
    if (pageNumber === 1) setPeriodHistory([]);
    setDays(period);
    setHistoryPage(pageNumber);
    if (period === 30) {
      const hasMore = await w.activity(pageNumber);
      if (id === requestId.current) setMore(hasMore);
      return;
    }
    const result = await w.activityPage(pageNumber, period);
    if (id !== requestId.current) return;
    setPeriodHistory(prev =>
      pageNumber === 1
        ? result.data
        : [
            ...new Map(
              [...prev, ...result.data].map(row => [row.operationId, row])
            ).values(),
          ]
    );
    setMore(result.hasMorePages);
  }
  async function loadPage(w: Wallet, p: Page, c: string) {
    const id = requestId.current;
    if (offline) {
      setDays(30);
      setMore(false);
      return;
    }
    if (p === 'Activity' || p === 'Asset') {
      await loadPeriod(w, 30);
    }
    if (p === 'Shops') {
      const result = await w.shops();
      if (id === requestId.current) setShops(result);
    }
    if (p === 'Exchange') {
      const list = await w.pairs();
      if (id !== requestId.current) return;
      setPairs(list);
      const pair = list.find(i => i.from === c) ?? list[0];
      setCurrency(pair?.from ?? '');
      setTarget(pair?.to ?? '');
    }
    if (p === 'Withdraw') {
      const policy = await w.withdrawalPolicy();
      if (id === requestId.current) setTerms(policy);
    }
    if (p === 'Deposit' && c) {
      if (assets.find(a => a.code === c)?.isFiat) {
        const data = await w.banks(c);
        if (id !== requestId.current) return;
        setBanks(data);
        setBank(data.banks.length === 1 ? String(data.banks[0]?.id) : '');
      } else {
        const result = await w.cryptoDeposit(c);
        if (id === requestId.current) setDeposit(result);
      }
    }
  }
  function loadContacts() {
    run(async w => {
      const id = requestId.current;
      const result = await w.contacts();
      if (id === requestId.current) setContacts(result);
    }, 'contacts');
  }
  function go(p: Page, c = selected) {
    cancelRead();
    if (actions.some(a => a === p) && (page === 'Wallets' || page === 'Asset'))
      setOrigin(page === 'Asset' ? selected : undefined);
    setPicker(undefined);
    setEstimate(undefined);
    setPickerFilter('All');
    setOriginalUnits(undefined);
    setFiatInput(false);
    setContactSheet(false);
    setHistoryType('');
    setPage(p);
    setCurrency(c);
    setReview(undefined);
    setAmount('');
    setDeposit(undefined);
    setBanks(undefined);
    setBank('');
    setEmail('');
    if (!chatId && (p !== 'Send' || page !== 'Send')) setContact('');
    setAddress('');
    setTag('');
    setComment('');
    setOtp('');
    setCode('');
    setTerms('');
    setAgree(false);
    setSignout(false);
    setMore(false);
    setShops([]);
    setPairs([]);
    setTarget('');
    if (p === 'Send' || p === 'Wallets' || p === 'Account' || offline) {
      setDays(30);
      setError('');
      setFailedWork(undefined);
      setNote('');
    } else void run(w => loadPage(w, p, c), 'read');
  }
  function back() {
    if (review) {
      setReview(undefined);
      return;
    }
    if (chatId && close) {
      close();
      return;
    }
    if (origin && actions.some(a => a === page)) go('Asset', origin);
    else go('Wallets');
  }
  function openAction(a: WalletAction) {
    const cryptoFirst =
      a === 'Withdraw' ||
      (page === 'Wallets' && a === 'Deposit' && assets.some(x => x.isCrypto));
    const eligible = cryptoFirst ? assets.filter(x => x.isCrypto) : assets;
    go(
      a,
      eligible.some(x => x.code === selected) ? selected : eligible[0]?.code
    );
  }
  async function afterLogin(w: Wallet) {
    if (!w.view().signedIn) return;
    setPassword('');
    setCode('');
    try {
      await w.link();
    } catch {
      setNote('Signed in. Open Account to retry your wallet link.');
    }
    await refreshPortfolio(w);
  }
  function copyValue(label: string, value: string) {
    void navigator.clipboard.writeText(value).then(
      () => setNote(label + ' copied.'),
      () => setError('Could not copy ' + label + '.')
    );
  }
  const display = (v: string | null | undefined) =>
    hidden ? '••••' : (v ?? 'Unavailable');
  const amountLabel =
    page === 'Send'
      ? 'Amount to send'
      : page === 'Withdraw'
        ? 'Amount to withdraw'
        : page === 'Deposit'
          ? 'Amount to deposit'
          : 'Amount';
  const amountUnit = fiatInput ? report : selected;
  const amountInput = (
    <div className="wk-card wk-amount">
      {page !== 'Exchange' && (
        <div className="wk-card-line">
          <label htmlFor={passwordId + '-amount'}>{amountLabel}</label>
          {(page === 'Send' || page === 'Withdraw') && balance && (
            <div className="wk-percent">
              {[25, 50, 75, 100].map(v => (
                <button
                  type="button"
                  key={v}
                  onClick={() => {
                    setFiatInput(false);
                    setOriginalUnits(undefined);
                    setAmount(balanceShare(balance.balance, v));
                  }}
                >
                  {v === 100 ? 'MAX' : v + '%'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="wk-card-line wk-amount-entry">
        <WalletTextField
          id={passwordId + '-amount'}
          disabled={waitingForPairs || waitingForPortfolio}
          label={amountLabel}
          inputMode="decimal"
          maxLength={40}
          required
          hint={page === 'Send' || page === 'Exchange' ? '0' : '0.0'}
          suffix={page === 'Exchange' ? undefined : amountUnit}
          value={amount}
          onValueChange={v => {
            setAmount(v);
            setOriginalUnits(undefined);
          }}
        />
        {page === 'Exchange' && !waitingForPairs && balance && (
          <button
            type="button"
            className="wk-max"
            onClick={() => setAmount(balanceShare(balance.balance, 100))}
          >
            Max
          </button>
        )}
        {(page === 'Withdraw' ||
          (page === 'Send' && selected !== report && reported && balance)) && (
          <button
            className="wk-unit-swap"
            type="button"
            aria-label="Switch amount currency"
            disabled={Boolean(amount) && equivalent == null}
            onClick={() => {
              setOriginalUnits(
                !fiatInput && page === 'Send' && validAmount
                  ? amount
                  : undefined
              );
              setAmount(equivalent ?? '');
              setFiatInput(!fiatInput);
            }}
          >
            <WalletIcon name="Exchange" />
          </button>
        )}
      </div>
      {(page === 'Withdraw' || page === 'Send') && (
        <div className="wk-card-line">
          <small>
            {waitingForFees ? (
              <LoadingText
                label="Calculating equivalent amount"
                sample={'≈ 000.00 ' + (fiatInput ? selected : report)}
              />
            ) : equivalent ? (
              '≈ ' + equivalent + ' ' + (fiatInput ? selected : report)
            ) : (
              '—'
            )}
          </small>
          <select
            aria-label="Reporting currency"
            disabled={fiatInput}
            value={report}
            onChange={e => setReport(e.target.value as 'EUR' | 'USD')}
          >
            <option>EUR</option>
            <option>USD</option>
          </select>
        </div>
      )}
    </div>
  );
  const assetChoices = assets.filter(a =>
    page === 'Withdraw'
      ? a.isCrypto
      : page === 'Exchange'
        ? pairs.some(p => p.from === a.code)
        : true
  );
  function showPicker(which: 'from' | 'to') {
    setPickerFilter('All');
    setPicker(which);
  }
  const pickerAssets =
    picker === 'to'
      ? assets.filter(a =>
          pairs.some(q => q.from === selected && q.to === a.code)
        )
      : assetChoices;
  const chooseAsset = (c: string) => {
    if (picker === 'to') {
      setAmount('');
      setTarget(c);
      setPicker(undefined);
      return;
    }
    go(page, c);
  };
  const currencyInput = (
    <button
      className="wk-currency-field wk-card"
      type="button"
      onClick={() => showPicker('from')}
    >
      <small>{page === 'Exchange' ? 'You pay' : 'Choose currency'}</small>
      <span>
        {waitingForPortfolio ? (
          <span className="wk-loading-coin" />
        ) : (
          <Coin code={selected} />
        )}
        <b>
          {waitingForPortfolio ? (
            <LoadingText sample="Euro" label="Loading currency" />
          ) : (
            (current?.name ?? selected)
          )}
        </b>
        <WalletIcon name="down" />
      </span>
      {page !== 'Deposit' && (
        <small>
          Available:{' '}
          {waitingForPortfolio ? (
            <LoadingText
              sample="000.00 EUR"
              label="Loading available balance"
            />
          ) : (
            <>
              {display(balance?.balance)} {selected}
            </>
          )}
        </small>
      )}
    </button>
  );
  function historyRows(single: boolean) {
    const group = (type: string) =>
      type.includes('DEPOSIT')
        ? 'Deposit'
        : type.includes('WITHDRAW') || type === 'SELL_CRYPTO_TO_BANK'
          ? 'Withdrawal'
          : type.includes('BY_WALLET')
            ? 'Exchange'
            : type.includes('_USER')
              ? 'Send'
              : type;
    const entries = (single && days !== 30 ? periodHistory : history).filter(
      h =>
        (!single ||
          [h.currencyCode, h.baseCurrencyCode, h.quotedCurrencyCode].includes(
            selected
          )) &&
        (!historyType || group(h.operationType) === historyType)
    );
    return (
      <div className="wk-list">
        <div className="wk-tools">
          <h2>{single ? 'Wallet activity' : 'Last 30 days'}</h2>
          {single && (
            <button
              className="wk-round"
              disabled={offline}
              aria-label="Activity options"
              onClick={() => setDetailOptions(true)}
            >
              <WalletIcon name="options" />
            </button>
          )}
        </div>
        <Segments
          choices={['All', 'Deposit', 'Withdrawal', 'Exchange', 'Send']}
          selected={historyType || 'All'}
          onSelect={v => setHistoryType(v === 'All' ? '' : v)}
          label="Transaction type"
        />
        {entries.map(h => (
          <div className="wk-card wk-history" key={h.operationId}>
            <div>
              <b>{h.operationType.toLowerCase().replaceAll('_', ' ')}</b>
              <small>{h.status === 'success' ? 'Done' : h.status}</small>
            </div>
            <strong>
              {hidden
                ? '••••'
                : [
                    [h.amount, h.currencyCode],
                    [h.baseAmount, h.baseCurrencyCode],
                    [h.quotedAmount, h.quotedCurrencyCode],
                  ]
                    .filter(([n, c]) => n != null && c)
                    .map(([n, c]) => amountText(n) + ' ' + c)
                    .join(' / ')}
            </strong>
            <small>{date(h.createdAt * 1000)}</small>
          </div>
        ))}
        {reading && (
          <div className="wk-card wk-history">
            <div>
              <b>
                <LoadingText sample="Deposit Crypto" label="Loading activity" />
              </b>
              <small>
                <LoadingText sample="Done" />
              </small>
            </div>
            <strong>
              <LoadingText sample={'0.000000 ' + (single ? selected : 'EUR')} />
            </strong>
            <small>
              <LoadingText sample={date(0)} />
            </small>
          </div>
        )}
        {!entries.length && !busy && !error && (
          <p>No matching activity in the last {single ? days : 30} days.</p>
        )}
        {view?.historyAt && <small>Saved {date(view.historyAt)}</small>}
        {more && (
          <button
            onClick={() =>
              void run(async w => {
                await loadPeriod(w, single ? days : 30, historyPage + 1);
              }, 'read')
            }
          >
            Load more activity
          </button>
        )}
      </div>
    );
  }
  const profile =
    window.ConversationController?.getOurConversation()?.attributes;
  const initials = [profile?.profileName, profile?.profileFamilyName]
    .filter(Boolean)
    .join(' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part.slice(0, 1).toUpperCase())
    .join('');
  function acknowledgeResult() {
    void run(async w => {
      await w.acknowledge();
      if (page !== 'Activity') {
        setAmount('');
        setAddress('');
        setEmail('');
        setContact(chatId ?? '');
        setReview(undefined);
        setPage('Wallets');
        if (chatId) close?.();
      }
    });
  }
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [page, review, view?.signedIn, view?.outcome]);
  const filteredContacts = contacts.filter(c =>
    c.name.toLocaleLowerCase().includes(contactQuery.trim().toLocaleLowerCase())
  );
  const operationName =
    page === 'Withdraw'
      ? 'withdrawal'
      : page === 'Send'
        ? 'transfer'
        : page.toLowerCase();
  const signedOut = view != null && !view.signedIn;
  return (
    <section
      ref={panel}
      className={
        signedOut
          ? 'letknow-wallet wallet-sign-in'
          : 'letknow-wallet wallet-android'
      }
      aria-label="LetKnow wallet"
    >
      {signedOut && close && (
        <header>
          <button type="button" onClick={close}>
            Close
          </button>
        </header>
      )}
      <fieldset
        disabled={
          busy &&
          (signedOut || (!reading && work !== 'contacts' && page !== 'Wallets'))
        }
      >
        <legend className="wallet-sr">Wallet controls</legend>
        {view?.signedIn &&
          (!view.outcome || page === 'Activity') &&
          page !== 'Wallets' &&
          page !== 'Asset' && (
            <div className="wk-topline wk-page-title">
              <button
                type="button"
                className="wk-round"
                aria-label="Back"
                onClick={back}
              >
                <WalletIcon name="back" />
              </button>
              <h1>
                {review?.title ??
                  (page === 'Account' ? 'Wallet account' : page)}
              </h1>
            </div>
          )}
        {view?.signedIn && ['Activity', 'Shops'].includes(page) && (
          <div className="wk-inset">
            <Segments
              choices={
                offline
                  ? ['Wallets', 'Activity']
                  : ['Wallets', 'Shops', 'Activity']
              }
              selected={page}
              label="Wallet sections"
              onSelect={v => go(v as Page)}
            />
          </div>
        )}
        {!contactSheet && !signedOut && error && page !== 'Wallets' && (
          <p role="alert">{error}</p>
        )}
        {!view && error && <p role="alert">{error}</p>}
        {note && <p role="status">{note}</p>}
        {!view && !error && (
          <p role="status">
            <WalletSpinner /> Opening wallet…
          </p>
        )}
        {(work === 'prepare' || work === 'submit' || work === 'code') && (
          <p role="status">
            <WalletSpinner />{' '}
            {work === 'code'
              ? 'Requesting verification code…'
              : (work === 'submit' ? 'Submitting ' : 'Preparing ') +
                operationName +
                '…'}
          </p>
        )}
        {failedWork === 'read' && error && page !== 'Wallets' && !offline && (
          <button
            type="button"
            onClick={() => void run(w => loadPage(w, page, selected), 'read')}
          >
            Try again
          </button>
        )}
        {view?.outcome && (
          <aside className="wk-result">
            <h2>
              {view.outcome.startsWith('Result unknown')
                ? 'Check transaction status'
                : 'Request accepted'}
            </h2>
            <p role="status">{view.outcome}</p>
            <div className="wk-footer">
              {view.signedIn && page !== 'Activity' && (
                <button onClick={() => go('Activity')}>
                  View wallet activity
                </button>
              )}
              <button
                className="primary"
                onClick={() =>
                  view.outcome?.startsWith('Result unknown')
                    ? setConfirmHistory(true)
                    : acknowledgeResult()
                }
              >
                {view.outcome.startsWith('Result unknown')
                  ? 'I checked transaction history'
                  : 'Done'}
              </button>
            </div>
            {confirmHistory && (
              <WalletSheet
                title="Have you checked the transaction?"
                close={() => setConfirmHistory(false)}
              >
                <p>
                  Check the transaction in your wallet activity before you make
                  another payment.
                </p>
                <div className="wk-footer">
                  <button onClick={() => setConfirmHistory(false)}>
                    Cancel
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      setConfirmHistory(false);
                      acknowledgeResult();
                    }}
                  >
                    I checked
                  </button>
                </div>
              </WalletSheet>
            )}
          </aside>
        )}
        {signedOut && !view?.outcome && (
          <form
            className="wallet-auth-card"
            onSubmit={e => {
              e.preventDefault();
              void run(async w => {
                await w.login(loginEmail, password, code);
                setPassword('');
                setShowPassword(false);
                await afterLogin(w);
              });
            }}
          >
            <img
              className="wk-wordmark"
              src="images/letknow/letknow_wordmark.svg"
              alt="LetKnow Pay Global"
            />
            <div className="wallet-auth-heading">
              <h1>
                {view.challenge
                  ? 'Two-factor authentication'
                  : chatId
                    ? 'Sign in to send money'
                    : 'Sign in to your wallet'}
              </h1>
              <p>
                {view.challenge
                  ? 'Enter the code from your authenticator app.'
                  : 'Use your LetKnow Pay account.'}
              </p>
            </div>
            <div className="wallet-credentials">
              {!view.challenge && <h2>Wallet account</h2>}
              {view.challenge ? (
                <WalletTextField
                  label="Authenticator code"
                  value={code}
                  onValueChange={v => setCode(v.replace(/\D/g, '').slice(0, 6))}
                  ref={codeInput}
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                />
              ) : (
                <>
                  <WalletTextField
                    label="Email address"
                    value={loginEmail}
                    onValueChange={setLoginEmail}
                    type="email"
                    required
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                  <WalletTextField
                    label="Password"
                    value={password}
                    onValueChange={setPassword}
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    trailing={
                      <button
                        type="button"
                        className="wk-password-toggle"
                        aria-label={
                          showPassword ? 'Hide password' : 'Show password'
                        }
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? 'Hide' : 'Show'}
                      </button>
                    }
                  />
                </>
              )}
              {!view.challenge && (
                <p className="wallet-link-notice">
                  Signing in links your wallet to this staging account so
                  contacts can send you payments. The wallet directory uses an
                  access token to verify your LetKnow account.
                </p>
              )}
              {error && <p role="alert">{error}</p>}
              <button
                className="primary"
                type="submit"
                disabled={
                  view.challenge
                    ? code.length !== 6
                    : !loginEmail.trim() || !password
                }
                aria-live="polite"
              >
                {busy
                  ? view.challenge
                    ? 'Verifying…'
                    : 'Signing in…'
                  : view.challenge
                    ? 'Verify code'
                    : 'Sign in'}
              </button>
              {view.challenge && (
                <button
                  className="wallet-auth-back"
                  type="button"
                  onClick={() =>
                    void run(async w => {
                      w.cancelSignIn();
                      setCode('');
                    })
                  }
                >
                  Use another account
                </button>
              )}
            </div>
          </form>
        )}
        {view?.signedIn && (!view.outcome || page === 'Activity') && (
          <>
            {offline && (
              <div className="wk-offline wk-card">
                <img src="images/letknow/letknow_bird.svg" alt="" />
                <h2>Wallet offline</h2>
                <p>
                  {view.portfolio
                    ? 'Saved wallet data is read only.'
                    : 'Reconnect to load your balances and activity.'}
                </p>
                <button
                  disabled={busy}
                  onClick={() => void run(refreshPortfolio, 'reconnect')}
                >
                  {work === 'reconnect' ? (
                    <>
                      <WalletSpinner /> Connecting…
                    </>
                  ) : (
                    'Reconnect'
                  )}
                </button>
              </div>
            )}
            {page === 'Wallets' && (
              <WalletOverview
                portfolio={view.portfolio}
                busy={busy}
                offline={offline}
                hidden={hidden}
                filter={filter}
                funded={funded}
                report={report}
                initials={initials}
                error={error}
                setHidden={() => setHidden(!hidden)}
                setReport={setReport}
                setFilter={setFilter}
                setFunded={() => setFunded(!funded)}
                refresh={() => void run(refreshPortfolio, 'read')}
                open={p => {
                  if (busy) return;
                  if (p === 'Activity' || p === 'Shops' || p === 'Account')
                    go(p);
                  else openAction(p);
                }}
                openAsset={c => {
                  if (!busy) go('Asset', c);
                }}
              />
            )}
            {page === 'Asset' && (
              <>
                <div className="wk-hero wk-hero-asset">
                  <div className="wk-topline">
                    <button
                      className="wk-round"
                      aria-label="Back"
                      onClick={back}
                    >
                      <WalletIcon name="back" />
                    </button>
                    <h1>{current?.name ?? selected}</h1>
                    <Coin code={selected} />
                  </div>
                  <div className="wk-balance-label">Balance</div>
                  <div className="wk-report-line">
                    <strong>
                      {hidden ? '••••' : amountText(balance?.balance)}{' '}
                      {selected}
                    </strong>
                    <button
                      className="wk-eye"
                      aria-label={hidden ? 'Show balances' : 'Hide balances'}
                      onClick={() => setHidden(!hidden)}
                    >
                      <WalletIcon name={hidden ? 'show' : 'hide'} />
                    </button>
                  </div>
                  {!hidden && balance && (
                    <small>
                      ≈ {report === 'EUR' ? '€' : '$'}
                      {amountText(
                        report === 'EUR'
                          ? balance.balance_eur
                          : balance.balance_usd,
                        true
                      )}
                    </small>
                  )}
                  {view.portfolio?.ratesAt && (
                    <small className="wk-rates">
                      Rates updated:{' '}
                      {date(Number(view.portfolio.ratesAt) * 1000)}
                    </small>
                  )}
                  <ActionTiles
                    onAction={openAction}
                    allowed={a =>
                      !offline &&
                      (a !== 'Withdraw' || Boolean(current?.isCrypto))
                    }
                  />
                </div>
                {historyRows(true)}
                {detailOptions && (
                  <WalletSheet
                    title="Activity options"
                    close={() => setDetailOptions(false)}
                  >
                    {[7, 30, 90].map(n => (
                      <button
                        key={n}
                        className="wk-choice"
                        aria-pressed={days === n}
                        onClick={() => {
                          setDetailOptions(false);
                          void run(w => loadPeriod(w, n), 'read');
                        }}
                      >
                        Last {n} days
                      </button>
                    ))}
                    <button
                      className="wk-choice"
                      onClick={() => {
                        setReport(report === 'EUR' ? 'USD' : 'EUR');
                        setDetailOptions(false);
                      }}
                    >
                      Show balance in {report === 'EUR' ? 'USD' : 'EUR'}
                    </button>
                    <button
                      className="wk-choice"
                      onClick={() => {
                        setDetailOptions(false);
                        void run(async w => {
                          const id = requestId.current;
                          await refreshPortfolio(w);
                          if (id === requestId.current)
                            await loadPage(w, 'Asset', selected);
                        }, 'read');
                      }}
                    >
                      Refresh wallet
                    </button>
                  </WalletSheet>
                )}
              </>
            )}
            {page === 'Activity' && historyRows(false)}
            {page === 'Shops' && (
              <div className="wk-list">
                {reading ? (
                  <div className="wk-card">
                    <LoadingText label="Loading shops" sample="Shop name" />
                  </div>
                ) : shops.length ? (
                  shops.map((s, i) => (
                    <div className="wk-card" key={s + i}>
                      {s}
                    </div>
                  ))
                ) : (
                  !error && <p>No shops on this account.</p>
                )}
              </div>
            )}
            {page === 'Account' && (
              <div className="wk-list">
                <div className="wk-card wk-account">
                  <div>
                    <img src="images/letknow/letknow_bird.svg" alt="" />
                    <div>
                      <h2>LetKnow wallet</h2>
                      <small>
                        {view.linked ? '✓ Linked' : 'Wallet link pending'}
                      </small>
                    </div>
                  </div>
                  <p>
                    {view.linked
                      ? 'Your contacts can send money to this wallet from a chat.'
                      : 'Link your wallet to receive payments from your contacts.'}
                  </p>
                  {!view.linked && (
                    <button
                      className="primary"
                      disabled={offline}
                      onClick={() => void run(w => w.link(), 'link')}
                    >
                      {work === 'link' ? (
                        <>
                          <WalletSpinner /> Linking wallet…
                        </>
                      ) : (
                        'Link my wallet'
                      )}
                    </button>
                  )}
                </div>
                <button
                  className="wk-card wk-choice"
                  onClick={() => setSignout(true)}
                >
                  Sign out of wallet <span aria-hidden="true">›</span>
                </button>
                {signout && (
                  <WalletSheet
                    title="Sign out of your wallet?"
                    close={() => setSignout(false)}
                  >
                    <p>
                      You will need to sign in to use this wallet again. Your
                      chats stay available.
                    </p>
                    <div className="wk-footer">
                      <button onClick={() => setSignout(false)}>Cancel</button>
                      <button
                        onClick={() => {
                          setSignout(false);
                          void run(async w => {
                            await w.logout();
                            setPage('Wallets');
                          });
                        }}
                      >
                        Sign out
                      </button>
                    </div>
                  </WalletSheet>
                )}
              </div>
            )}
            {!offline && actions.some(a => a === page) && !review && (
              <form
                className="wk-form"
                onSubmit={e => {
                  e.preventDefault();
                  if (busy || contactSheet || picker) return;
                  void run(async w => {
                    if (page === 'Send')
                      setReview(
                        await w.transfer(
                          selected,
                          fiatInput ? (equivalent ?? '') : amount,
                          email,
                          contact || undefined,
                          Boolean(chatId && contact === chatId)
                        )
                      );
                    if (page === 'Exchange')
                      setReview(await w.exchange(selected, target, amount));
                    if (page === 'Withdraw')
                      setReview(
                        await w.withdraw(
                          selected,
                          report,
                          fiatInput
                            ? (
                                await w.estimateWithdrawal(
                                  selected,
                                  report,
                                  amount,
                                  true
                                )
                              ).cryptoAmount
                            : amount,
                          address,
                          tag,
                          comment,
                          agree
                        )
                      );
                    if (page === 'Deposit' && current?.isFiat)
                      setReview(
                        await w.fiatDeposit(selected, Number(bank), amount)
                      );
                  }, 'prepare');
                }}
              >
                {page === 'Deposit' && (
                  <Segments
                    label="Deposit type"
                    choices={['Crypto', 'Fiat']}
                    selected={current?.isFiat ? 'Fiat' : 'Crypto'}
                    onSelect={v => {
                      const next = assets.find(a =>
                        v === 'Crypto' ? a.isCrypto : a.isFiat
                      );
                      if (next) go('Deposit', next.code);
                    }}
                  />
                )}
                {page !== 'Exchange' && currencyInput}
                {page === 'Deposit' &&
                  !current?.isFiat &&
                  (deposit || reading) && (
                    <div className="wk-card wk-deposit-card">
                      <DepositCode
                        key={selected}
                        pending={reading && !deposit}
                        src={
                          deposit
                            ? providerQr(deposit.qrCodeSvgBase64)
                            : undefined
                        }
                      />
                      {!deposit && (
                        <div className="wk-bank-field">
                          <b>Wallet address</b>
                          <div>
                            <LoadingText
                              label="Loading wallet address"
                              sample="0000000000000000000000000000000000"
                            />
                          </div>
                        </div>
                      )}
                      {(
                        [
                          ['Wallet address', deposit?.address],
                          [
                            'Destination tag',
                            deposit?.destinationTag ?? deposit?.address2,
                          ],
                          ['Network', deposit?.network],
                        ] as const
                      ).map(
                        ([label, value]) =>
                          value && (
                            <div key={label} className="wk-bank-field">
                              <div className="wk-card-line">
                                <b>{label}</b>
                                <button
                                  type="button"
                                  aria-label={'Copy ' + label}
                                  onClick={() => copyValue(label, value)}
                                >
                                  <img
                                    alt=""
                                    src="images/icons/v3/copy/copy.svg"
                                  />
                                </button>
                              </div>
                              <span>{value}</span>
                            </div>
                          )
                      )}
                    </div>
                  )}
                {page !== 'Exchange' &&
                  (page !== 'Deposit' || current?.isFiat) &&
                  amountInput}
                {page === 'Deposit' && current?.isFiat && (
                  <label>
                    Settlement account
                    {reading && !banks ? (
                      <span className="wk-bank-loading">
                        <LoadingText
                          label="Loading settlement accounts"
                          sample="Select bank account"
                        />
                      </span>
                    ) : (
                      <select
                        required
                        value={bank}
                        onChange={e => setBank(e.target.value)}
                      >
                        <option value="">Select bank account</option>
                        {banks?.banks.map(b => (
                          <option key={b.id} value={b.id}>
                            {b.bankName} {b.iban}
                          </option>
                        ))}
                      </select>
                    )}
                  </label>
                )}
                {page === 'Send' && (
                  <div className="wk-card wk-recipient">
                    <div className="wk-card-line">
                      <b>{contact ? 'Recipient' : 'Recipient email'}</b>
                      {!chatId && (
                        <button
                          type="button"
                          onClick={() => {
                            setContacts([]);
                            setContactQuery('');
                            setContactSheet(true);
                            loadContacts();
                          }}
                        >
                          Contacts
                        </button>
                      )}
                    </div>
                    {contact ? (
                      <div className="wk-card-line">
                        <span>
                          {contacts.find(c => c.id === contact)?.name ??
                            window.ConversationController?.get(
                              contact
                            )?.getTitle() ??
                            'Recipient from this chat'}
                        </span>
                        {!chatId && (
                          <button type="button" onClick={() => setContact('')}>
                            Clear
                          </button>
                        )}
                      </div>
                    ) : (
                      <WalletTextField
                        type="email"
                        required
                        label="Recipient email"
                        hint="Enter an email address"
                        value={email}
                        onValueChange={setEmail}
                        maxLength={255}
                      />
                    )}
                    {contactSheet && (
                      <WalletSheet
                        title="Select contact"
                        close={() => {
                          cancelRead();
                          setContactSheet(false);
                        }}
                      >
                        {contacts.length > 0 && (
                          <WalletTextField
                            label="Search contacts"
                            value={contactQuery}
                            onValueChange={setContactQuery}
                          />
                        )}
                        {work === 'contacts' ? (
                          [0, 1, 2].map(i => (
                            <div className="wk-sheet-loading" key={i}>
                              <LoadingText
                                label={
                                  i === 0
                                    ? 'Loading wallet contacts'
                                    : undefined
                                }
                                sample="Contact name"
                              />
                            </div>
                          ))
                        ) : failedWork === 'contacts' && error ? (
                          <>
                            <p role="alert">{error}</p>
                            <button
                              type="button"
                              onClick={() => loadContacts()}
                            >
                              Try again
                            </button>
                          </>
                        ) : filteredContacts.length ? (
                          filteredContacts.map(c => (
                            <button
                              type="button"
                              key={c.id}
                              className="wk-choice"
                              onClick={() => {
                                setContact(c.id);
                                setContactSheet(false);
                              }}
                            >
                              {c.name}
                            </button>
                          ))
                        ) : (
                          <p>
                            {contacts.length
                              ? 'No matching contacts.'
                              : 'No linked contacts available.'}
                          </p>
                        )}
                      </WalletSheet>
                    )}
                  </div>
                )}
                {page === 'Exchange' && !reading && !pairs.length && !error && (
                  <p>No currencies are available to exchange.</p>
                )}
                {page === 'Exchange' && (reading || pairs.length > 0) && (
                  <div className="wk-exchange">
                    <div className="wk-card">
                      <b>You pay</b>
                      <button
                        type="button"
                        className="wk-currency-chip"
                        disabled={waitingForPairs}
                        onClick={() => showPicker('from')}
                      >
                        {waitingForPairs ? (
                          <>
                            <span className="wk-loading-coin" />
                            <LoadingText
                              label="Loading currencies to pay with"
                              sample="Euro · EUR"
                            />
                          </>
                        ) : (
                          <>
                            <Coin code={selected} />
                            {current?.name} · {selected}
                          </>
                        )}
                        <WalletIcon name="down" />
                      </button>
                      {amountInput}
                      <small>
                        Available:{' '}
                        {waitingForPairs ? (
                          <LoadingText sample="000.00 EUR" />
                        ) : (
                          <>
                            {display(balance?.balance)} {selected}
                          </>
                        )}
                      </small>
                      {insufficient && (
                        <p role="alert">
                          Amount exceeds your available balance.
                        </p>
                      )}
                    </div>
                    <button
                      className="wk-swap"
                      type="button"
                      aria-label="Reverse exchange pair"
                      disabled={
                        !pairs.some(p => p.from === target && p.to === selected)
                      }
                      onClick={() => {
                        setCurrency(target);
                        setTarget(selected);
                        setAmount('');
                      }}
                    >
                      <WalletIcon name="Exchange" />
                    </button>
                    <div className="wk-card">
                      <b>You receive</b>
                      <button
                        className="wk-currency-chip"
                        type="button"
                        onClick={() => showPicker('to')}
                      >
                        {waitingForPairs ? (
                          <>
                            <span className="wk-loading-coin" />
                            <LoadingText
                              label="Loading currencies to receive"
                              sample="Bitcoin · BTC"
                            />
                          </>
                        ) : (
                          <>
                            <Coin code={target} />
                            {assets.find(a => a.code === target)?.name} ·{' '}
                            {target}
                          </>
                        )}
                        <WalletIcon name="down" />
                      </button>
                      {price?.exchange ? (
                        <>
                          <strong>{amountText(price.exchange.receive)}</strong>
                          <small>
                            1 {price.exchange.body.baseCurrency} ≈{' '}
                            {price.exchange.rate}{' '}
                            {price.exchange.body.quotedCurrency}
                          </small>
                          <small>
                            Processing fee: {price.exchange.fee}{' '}
                            {price.exchange.feeCurrency}
                          </small>
                        </>
                      ) : waitingForExchange ? (
                        <>
                          <strong>
                            <LoadingText
                              label="Calculating receive amount"
                              sample="0.00000000"
                            />
                          </strong>
                          <small>
                            <LoadingText
                              label="Loading exchange rate"
                              sample={
                                '1 ' + selected + ' ≈ 000.000000 ' + target
                              }
                            />
                          </small>
                          <small>
                            <LoadingText
                              label="Loading processing fee"
                              sample={'Processing fee: 0.00 ' + target}
                            />
                          </small>
                        </>
                      ) : (
                        <small role="status">
                          {price?.error ?? 'Estimated amount'}
                        </small>
                      )}
                      {price?.error && (
                        <button
                          type="button"
                          onClick={() => setRetryEstimate(i => i + 1)}
                        >
                          Refresh estimate
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {page === 'Withdraw' && (
                  <>
                    {(['Address', 'Destination tag'] as const).map(
                      (field, index) => (
                        <div className="wk-card" key={field}>
                          <label htmlFor={passwordId + '-address' + index}>
                            {field}
                          </label>
                          <WalletTextField
                            id={passwordId + '-address' + index}
                            label={field}
                            hint={
                              index === 0
                                ? 'Enter or paste a wallet address'
                                : 'Enter a tag if required'
                            }
                            multiline
                            maxLength={255}
                            required={index === 0}
                            value={index === 0 ? address : tag}
                            onValueChange={index === 0 ? setAddress : setTag}
                            trailing={
                              <label
                                className="wk-scan"
                                title={'Scan ' + field + ' from QR image'}
                              >
                                <img
                                  alt=""
                                  src="images/icons/v3/qr_code/qr_code.svg"
                                />
                                <input
                                  type="file"
                                  accept="image/*"
                                  aria-label={
                                    'Scan ' + field + ' from QR image'
                                  }
                                  onChange={e => {
                                    const f = e.target.files?.[0];
                                    if (f)
                                      void scanImage(f)
                                        .then(v =>
                                          index === 0
                                            ? setAddress(v)
                                            : setTag(v)
                                        )
                                        .catch(err => setError(err.message));
                                  }}
                                />
                              </label>
                            }
                          />
                        </div>
                      )
                    )}
                    <div className="wk-card">
                      <div className="wk-card-line">
                        <span>Network fee</span>
                        <b>
                          {waitingForFees ? (
                            <LoadingText
                              label="Calculating network fee"
                              sample={'0.000000 ' + selected}
                            />
                          ) : price?.withdraw ? (
                            price.withdraw.networkFee + ' ' + selected
                          ) : (
                            '—'
                          )}
                        </b>
                      </div>
                      <div className="wk-card-line">
                        <span>Processing fee</span>
                        <b>
                          {waitingForFees ? (
                            <LoadingText
                              label="Calculating processing fee"
                              sample={'0.000000 ' + selected}
                            />
                          ) : price?.withdraw ? (
                            price.withdraw.fee + ' ' + selected
                          ) : (
                            '—'
                          )}
                        </b>
                      </div>
                      <div className="wk-card-line">
                        <span>Total</span>
                        <b>
                          {waitingForFees ? (
                            <LoadingText
                              label="Calculating total"
                              sample={'0.000000 ' + selected}
                            />
                          ) : price?.withdraw ? (
                            price.withdraw.total + ' ' + selected
                          ) : (
                            '—'
                          )}
                        </b>
                      </div>
                      {price?.error && (
                        <>
                          <p role="alert">{price.error}</p>
                          <button
                            type="button"
                            onClick={() => setRetryEstimate(i => i + 1)}
                          >
                            Try again
                          </button>
                        </>
                      )}
                    </div>
                    <div className="wk-card">
                      <label htmlFor={passwordId + '-comment'}>
                        Comments (optional)
                      </label>
                      <WalletTextField
                        id={passwordId + '-comment'}
                        multiline
                        maxLength={255}
                        label="Comments (optional)"
                        hint="Add a comment"
                        value={comment}
                        onValueChange={setComment}
                      />
                    </div>
                    {(terms || reading) && (
                      <label className="wk-terms">
                        <input
                          type="checkbox"
                          disabled={!terms}
                          required
                          checked={agree}
                          onChange={e => setAgree(e.target.checked)}
                        />
                        I accept the{' '}
                        {terms ? (
                          <a href={terms} target="_blank" rel="noreferrer">
                            withdrawal terms
                          </a>
                        ) : (
                          <span>withdrawal terms</span>
                        )}
                      </label>
                    )}
                  </>
                )}
                <div className="wk-footer">
                  <button
                    type="button"
                    className={
                      page === 'Deposit' && !current?.isFiat
                        ? 'primary'
                        : undefined
                    }
                    onClick={back}
                  >
                    {page === 'Deposit' && !current?.isFiat
                      ? 'Close'
                      : 'Cancel'}
                  </button>
                  {(page !== 'Deposit' || current?.isFiat) && (
                    <button
                      className="primary"
                      disabled={
                        busy ||
                        Boolean(view.outcome) ||
                        !selected ||
                        !validAmount ||
                        (page === 'Deposit' && !bank) ||
                        (page === 'Send' &&
                          ((!contact && !email.trim()) ||
                            (fiatInput &&
                              (!equivalent || !/[1-9]/.test(equivalent))))) ||
                        (page === 'Withdraw' &&
                          (!address.trim() || !agree || !price?.withdraw)) ||
                        (page === 'Exchange' && !price?.exchange)
                      }
                    >
                      {page === 'Deposit'
                        ? 'Continue'
                        : page === 'Send'
                          ? 'Review transfer'
                          : page === 'Withdraw'
                            ? 'Review withdrawal'
                            : 'Review exchange'}
                    </button>
                  )}
                </div>
                {picker && (
                  <WalletSheet
                    title="Select currency"
                    close={() => setPicker(undefined)}
                  >
                    <Segments
                      label="Currency filter"
                      choices={['All', 'Crypto', 'Fiat', 'USDT', 'USDC']}
                      selected={pickerFilter}
                      onSelect={setPickerFilter}
                    />
                    {pickerAssets
                      .filter(
                        a =>
                          pickerFilter === 'All' ||
                          (pickerFilter === 'Fiat'
                            ? a.isFiat
                            : pickerFilter === 'Crypto'
                              ? a.isCrypto
                              : a.code.startsWith(pickerFilter))
                      )
                      .map(a => (
                        <button
                          type="button"
                          className="wk-choice wk-picker-row"
                          aria-pressed={
                            a.code === (picker === 'to' ? target : selected)
                          }
                          key={a.code}
                          onClick={() => chooseAsset(a.code)}
                        >
                          <Coin code={a.code} />
                          <span>
                            <b>{a.code}</b>
                            <small>
                              Available:{' '}
                              {display(
                                balances.find(b => b.currency === a.code)
                                  ?.balance ?? '0'
                              )}{' '}
                              {a.code}
                            </small>
                          </span>
                        </button>
                      ))}
                  </WalletSheet>
                )}
              </form>
            )}
            {review && (
              <div className="wk-form">
                <WalletReview
                  review={review}
                  action={page as WalletAction}
                  copy={copyValue}
                />
                {page === 'Exchange' && (
                  <small>The final rate is set when you confirm.</small>
                )}
                {review.withdrawal && (
                  <>
                    <button
                      onClick={() =>
                        void run(async w => {
                          await w.requestCode(review);
                          setNote('Verification code requested.');
                        }, 'code')
                      }
                    >
                      Request verification code
                    </button>
                    <WalletTextField
                      label="Verification code"
                      value={code}
                      onValueChange={setCode}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                    />
                    <WalletTextField
                      label="Additional OTP (if required)"
                      value={otp}
                      onValueChange={setOtp}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                    />
                  </>
                )}
                <div className="wk-footer">
                  <button onClick={() => setReview(undefined)}>Edit</button>{' '}
                  <button
                    className="primary"
                    disabled={
                      Boolean(view.outcome) ||
                      (review.withdrawal && !code.trim())
                    }
                    onClick={() =>
                      void run(async w => {
                        try {
                          await w.confirm(review, code, otp);
                        } finally {
                          setReview(undefined);
                        }
                      }, 'submit')
                    }
                  >
                    {review.confirm}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </fieldset>
    </section>
  );
}
export function ChatWallet({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="wallet-entry"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        Send money
      </button>
      <dialog
        aria-label="Chat wallet"
        className="wallet-dialog"
        ref={dialog}
        onClose={() => setOpen(false)}
      >
        {open && (
          <WalletPanel chatId={id} close={() => dialog.current?.close()} />
        )}
      </dialog>
    </>
  );
}
